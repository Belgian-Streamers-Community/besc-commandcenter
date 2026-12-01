import { randomUUID } from "node:crypto";
import { authenticateBotClient, BotRateLimiter, type BotClient } from "./bot-api.ts";

/**
 * Botroute voor ticketmeldingen (DM aan de melder, melding in het staff-kanaal).
 * Zelfde authenticatie en scope als de ticketopdrachten (tickets:deliver); organisatie en guild
 * komen uitsluitend uit de serverconfiguratie van de botclient, nooit uit het verzoek.
 */
export interface TicketNotificationStore {
  operation(org: string, guild: string, operation: "claim" | "complete" | "fail", data: Record<string, unknown>): Promise<Record<string, unknown>>;
}
const snowflake = /^[1-9]\d{16,19}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const worker = /^[a-zA-Z0-9_-]{8,64}$/;
const failureCodes = ["discord_unavailable", "dm_closed", "recipient_unknown", "channel_unavailable", "permission_denied", "outcome_unknown"];
const permanentCodes = new Set(["dm_closed", "recipient_unknown"]);
const limiter = new BotRateLimiter(120);
const storeErrors: Record<string, number> = { notification_unavailable: 404, lease_conflict: 409 };

class Failure extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

async function jsonBody(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) throw new Failure(415, "json_required");
  const text = await request.text();
  if (text.length > 4096) throw new Failure(413, "body_too_large");
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch { throw new Failure(400, "invalid_body"); }
}

export async function handleTicketNotificationRequest(request: Request, deps: { clients: BotClient[]; store: TicketNotificationStore; limiter?: BotRateLimiter; now?: number }): Promise<Response> {
  const requestId = randomUUID();
  const reply = (status: number, data: object) => Response.json(data, { status, headers: {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Request-Id": requestId,
    ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}), ...(status === 429 ? { "Retry-After": "60" } : {}),
  } });
  try {
    const client = authenticateBotClient(request, deps.clients, deps.now);
    if (!client) throw new Failure(401, "invalid_client");
    if (!(deps.limiter ?? limiter).allow(client.id, deps.now ?? Date.now())) throw new Failure(429, "rate_limited");
    if (!client.scopes.includes("tickets:deliver")) throw new Failure(403, "insufficient_scope");
    const url = new URL(request.url);
    if (url.searchParams.size) throw new Failure(400, "invalid_query");
    const path = url.pathname.replace(/^\/api\/v1\/bot\/ticket-notifications\//, "").replace(/\/$/, "");
    let op: "claim" | "complete" | "fail"; let id: string | undefined;
    if (path === "claim") op = "claim";
    else if (/^[^/]+\/(complete|fail)$/.test(path)) { [id] = path.split("/"); op = path.endsWith("complete") ? "complete" : "fail"; }
    else throw new Failure(404, "not_found");
    if (request.method !== "POST") throw new Failure(405, "method_not_allowed");
    if (id && !uuid.test(id)) throw new Failure(400, "invalid_id");
    const data = await jsonBody(request);
    const allowed = op === "claim" ? ["guild_id", "worker_id"] : op === "complete" ? ["guild_id", "worker_id", "lease_token"] : ["guild_id", "worker_id", "lease_token", "error_code"];
    if (Object.keys(data).some(key => !allowed.includes(key))) throw new Failure(400, "invalid_fields");
    if (typeof data.guild_id !== "string" || !snowflake.test(data.guild_id)) throw new Failure(400, "invalid_guild_id");
    if (data.guild_id !== client.guildId) throw new Failure(403, "guild_not_allowed");
    if (typeof data.worker_id !== "string" || !worker.test(data.worker_id)) throw new Failure(400, "invalid_worker_id");
    const payload: Record<string, unknown> = { worker_id: data.worker_id };
    if (op !== "claim") {
      if (typeof data.lease_token !== "string" || !uuid.test(data.lease_token)) throw new Failure(400, "invalid_lease_token");
      payload.lease_token = data.lease_token;
      payload.notification_id = id;
    }
    if (op === "fail") {
      if (typeof data.error_code !== "string" || !failureCodes.includes(data.error_code)) throw new Failure(400, "invalid_failure");
      payload.error_code = data.error_code;
      payload.permanent = permanentCodes.has(data.error_code);
    }
    const result = await deps.store.operation(client.organizationId, client.guildId, op, payload);
    if (typeof result.error === "string") throw new Failure(storeErrors[result.error] ?? 503, Object.hasOwn(storeErrors, result.error) ? result.error : "upstream_unavailable");
    return reply(200, result);
  } catch (error) {
    const failure = error instanceof Failure ? error : new Failure(503, "upstream_unavailable");
    return reply(failure.status, { error: { code: failure.code, requestId } });
  }
}
