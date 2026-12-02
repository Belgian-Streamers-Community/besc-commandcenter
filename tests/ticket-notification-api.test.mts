import assert from "node:assert/strict";
import test from "node:test";
import { handleTicketNotificationRequest, type TicketNotificationStore } from "../src/lib/ticket-notification-api.ts";
import { hashBotKey, BotRateLimiter, type BotClient } from "../src/lib/bot-api.ts";

const org = "10000000-0000-4000-8000-000000000001", guild = "1067893182387474432";
const key = `bb_notify-fixture.${"a".repeat(43)}`;
const client: BotClient = { id: "notify-fixture", keyHash: hashBotKey(key), organizationId: org, guildId: guild,
  scopes: ["tickets:deliver"], ticketParentChannelId: "222222222222222222", expiresAt: "2099-01-01", revoked: false };
const id = "20000000-0000-4000-8000-000000000001", lease = "30000000-0000-4000-8000-000000000001";

function fixture(c: BotClient = client, result: Record<string, unknown> = { notifications: [] }) {
  const calls: unknown[][] = [];
  const store: TicketNotificationStore = { async operation(...args) { calls.push(args); return result; } };
  const run = (path: string, data: Record<string, unknown>, headers: Record<string, string> = {}, method = "POST") =>
    handleTicketNotificationRequest(new Request(`https://example.invalid/api/v1/bot/ticket-notifications/${path}`, {
      method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers }, ...(method === "GET" ? {} : { body: JSON.stringify(data) }) }),
    { clients: [c], store, limiter: new BotRateLimiter(1000) });
  return { run, calls };
}

test("ophalen gebruikt org en guild van de botclient", async () => {
  const f = fixture();
  const response = await f.run("claim", { guild_id: guild, worker_id: "worker-0001" });
  assert.equal(response.status, 200);
  assert.deepEqual(f.calls, [[org, guild, "claim", { worker_id: "worker-0001" }]]);
});

test("bevestigen en mislukken; DM-weigering is definitief", async () => {
  const f = fixture(client, { recorded: true });
  assert.equal((await f.run(`${id}/complete`, { guild_id: guild, worker_id: "worker-0001", lease_token: lease })).status, 200);
  assert.equal((await f.run(`${id}/fail`, { guild_id: guild, worker_id: "worker-0001", lease_token: lease, error_code: "dm_closed" })).status, 200);
  assert.equal((await f.run(`${id}/fail`, { guild_id: guild, worker_id: "worker-0001", lease_token: lease, error_code: "discord_unavailable" })).status, 200);
  assert.deepEqual(f.calls.map(call => (call[3] as Record<string, unknown>).permanent), [undefined, true, false]);
  assert.equal((f.calls[0][3] as Record<string, unknown>).notification_id, id);
});

for (const [name, path, data, status, headers, c] of [
  ["andere guild", "claim", { guild_id: "999999999999999999", worker_id: "worker-0001" }, 403, {}, client],
  ["onbekend veld", "claim", { guild_id: guild, worker_id: "worker-0001", org: org }, 400, {}, client],
  ["ongeldige fout", `${id}/fail`, { guild_id: guild, worker_id: "worker-0001", lease_token: lease, error_code: "x" }, 400, {}, client],
  ["ongeldig id", "abc/complete", { guild_id: guild, worker_id: "worker-0001", lease_token: lease }, 400, {}, client],
  ["geen scope", "claim", { guild_id: guild, worker_id: "worker-0001" }, 403, {}, { ...client, scopes: ["identity:read"] }],
  ["foute sleutel", "claim", { guild_id: guild, worker_id: "worker-0001" }, 401, { authorization: `Bearer bb_notify-fixture.${"b".repeat(43)}` }, client],
  ["onbekend pad", "verwijderen", { guild_id: guild, worker_id: "worker-0001" }, 404, {}, client],
] as [string, string, Record<string, unknown>, number, Record<string, string>, BotClient][]) {
  test(`geweigerd zonder effect: ${name}`, async () => {
    const f = fixture(c);
    assert.equal((await f.run(path, data, headers)).status, status);
    assert.equal(f.calls.length, 0);
  });
}
