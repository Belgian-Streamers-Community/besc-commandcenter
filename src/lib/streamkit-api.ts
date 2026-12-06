import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { BotRateLimiter } from './bot-api.ts';
import { readCampaignJson } from './campaign-ingress.ts';

// Streamkit fase 1: machine-API voor de kit-agent op de streampc.
// De agent maakt alleen uitgaande HTTPS-verbindingen. Eén sleutel per kit (prefix bsk_), alleen in het serverregister als hash.
export const streamkitScopes = ['streamkit:status:write', 'streamkit:settings:read', 'streamkit:commands:receive'] as const;
export type StreamkitScope = typeof streamkitScopes[number];
const clientSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,64}$/),
  keyHash: z.string().regex(/^[a-f0-9]{64}$/),
  organizationId: z.uuid(),
  kitId: z.uuid(),
  scopes: z.array(z.enum(streamkitScopes)).min(1).max(3),
  expiresAt: z.iso.datetime({ offset: true }),
  revoked: z.boolean(),
}).strict();
export type StreamkitClient = z.infer<typeof clientSchema>;

export function parseStreamkitClients(raw?: string) {
  const value = z.array(clientSchema).max(32).parse(JSON.parse(raw ?? '[]'));
  if (new Set(value.map(v => v.id)).size !== value.length || new Set(value.map(v => v.keyHash)).size !== value.length
    || value.some(v => new Set(v.scopes).size !== v.scopes.length)) throw Error('invalid_registry');
  return value;
}

const statusSchema = z.object({
  agent_version: z.string().max(40).optional(),
  obs_connected: z.boolean().nullable().optional(),
  streamerbot_connected: z.boolean().nullable().optional(),
  live: z.boolean().nullable().optional(),
  scene: z.string().max(100).nullable().optional(),
  settings_version: z.number().int().min(0).max(2147483647).optional(),
  details: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional(),
}).strict();
const statusBody = z.object({ status: statusSchema }).strict();
const ackBody = z.object({ command_id: z.uuid(), ok: z.boolean(), result: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional() }).strict();

export type StreamkitOperation = 'status' | 'settings' | 'ack';
export type StreamkitDeps = {
  enabled: boolean;
  clients: () => StreamkitClient[];
  call: (client: StreamkitClient, op: StreamkitOperation, data: Record<string, unknown>) => Promise<Record<string, unknown>>;
  now?: () => number;
};

const limiter = new BotRateLimiter(120);
const errorStatus: Record<string, number> = { invalid_fields: 400, invalid_query: 400, kit_unavailable: 403, command_unavailable: 409, rate_limited: 429, insufficient_scope: 403 };

export async function handleStreamkit(request: Request, path: string[], deps: StreamkitDeps) {
  const reply = (status: number, value: object) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
  const fail = (code: string) => reply(errorStatus[code] ?? 503, { error: { code: errorStatus[code] ? code : 'upstream_unavailable' } });
  if (!deps.enabled) return reply(404, { error: { code: 'not_found' } });
  const route = path.join('/');
  const op: StreamkitOperation | null = route === 'status' && request.method === 'POST' ? 'status'
    : route === 'settings' && request.method === 'GET' ? 'settings'
    : route === 'commands/ack' && request.method === 'POST' ? 'ack' : null;
  if (!op) return reply(404, { error: { code: 'not_found' } });
  try {
    if (new URL(request.url).search) return fail('invalid_query');
    const token = /^Bearer (bsk_([a-z0-9-]{3,64})\.[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '');
    const client = token && deps.clients().find(c => c.id === token[2]);
    const now = (deps.now ?? Date.now)();
    if (!token || !client || client.revoked || Date.parse(client.expiresAt) <= now
      || !timingSafeEqual(Buffer.from(client.keyHash, 'hex'), createHash('sha256').update(token[1]).digest())) return reply(401, { error: { code: 'invalid_client' } });
    if (!limiter.allow(client.id, now)) return fail('rate_limited');
    const need: StreamkitScope = op === 'status' ? 'streamkit:status:write' : op === 'settings' ? 'streamkit:settings:read' : 'streamkit:commands:receive';
    if (!client.scopes.includes(need)) return fail('insufficient_scope');
    let data: Record<string, unknown> = {};
    if (op === 'status') {
      const parsed = statusBody.safeParse(await readCampaignJson(request, 8192));
      if (!parsed.success) return fail('invalid_fields');
      data = { status: parsed.data.status, receive_commands: client.scopes.includes('streamkit:commands:receive') };
    } else if (op === 'ack') {
      const parsed = ackBody.safeParse(await readCampaignJson(request, 4096));
      if (!parsed.success) return fail('invalid_fields');
      data = parsed.data;
    }
    const result = await deps.call(client, op, data);
    if (typeof result.error === 'string') return fail(result.error);
    return reply(200, result);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'body_timeout') return reply(408, { error: { code: 'body_timeout' } });
    if (['json_required', 'body_too_large', 'invalid_body'].includes(code) || error instanceof SyntaxError) return fail('invalid_fields');
    return fail('upstream_unavailable');
  }
}
