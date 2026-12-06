import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { handleStreamkit, parseStreamkitClients, type StreamkitClient } from "../src/lib/streamkit-api.ts";

const org = "11111111-1111-4111-8111-111111111111", kit = "22222222-2222-4222-8222-222222222222";
const token = (id: string) => "bsk_" + id + "." + randomBytes(32).toString("base64url");
const client = (id: string, key: string, extra: Partial<StreamkitClient> = {}): StreamkitClient => ({
  id, keyHash: createHash("sha256").update(key).digest("hex"), organizationId: org, kitId: kit,
  scopes: ["streamkit:status:write", "streamkit:settings:read", "streamkit:commands:receive"], expiresAt: "2099-01-01T00:00:00Z", revoked: false, ...extra,
});
const req = (path: string, init: RequestInit & { key?: string } = {}) => new Request("https://cc.example.invalid/api/v1/streamkit/" + path, {
  ...init, headers: { ...(init.key ? { authorization: "Bearer " + init.key } : {}), ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers as Record<string, string> ?? {}) },
});

test("Streamkit-API: register, authenticatie, scopes en routes", async () => {
  const key = token("besc-kit-a"), key2 = token("besc-kit-b"), key3 = token("besc-kit-c");
  const clients = [client("besc-kit-a", key), client("besc-kit-b", key2, { scopes: ["streamkit:status:write"] }), client("besc-kit-c", key3, { revoked: true })];
  const calls: [string, string, Record<string, unknown>][] = [];
  const deps = { enabled: true, clients: () => clients, call: async (c: StreamkitClient, op: string, data: Record<string, unknown>) => {
    calls.push([c.id, op, data]);
    if (op === "status") return { recorded: true, settings_version: 0, commands: [] };
    if (op === "settings") return { version: 0, data: null };
    return data.command_id === "33333333-3333-4333-8333-333333333333" ? { error: "command_unavailable" } : { recorded: true, replay: false, state: "done" };
  } };

  // Register: strikt, uniek, geen onbekende scopes.
  assert.throws(() => parseStreamkitClients(JSON.stringify([{ ...clients[0], scopes: ["streamkit:all"] }])));
  assert.throws(() => parseStreamkitClients(JSON.stringify([clients[0], { ...clients[1], id: "besc-kit-a" }])), /invalid_registry/);
  assert.throws(() => parseStreamkitClients(JSON.stringify([{ ...clients[0], extra: 1 }])));
  assert.equal(parseStreamkitClients(JSON.stringify(clients)).length, 3);
  assert.deepEqual(parseStreamkitClients(undefined), []);

  // Uit = 404, ook met geldige sleutel; onbekende route = 404.
  assert.equal((await handleStreamkit(req("settings", { key }), ["settings"], { ...deps, enabled: false })).status, 404);
  assert.equal((await handleStreamkit(req("settings", { key, method: "POST", body: "{}" }), ["settings"], deps)).status, 404);
  assert.equal((await handleStreamkit(req("x", { key }), ["x"], deps)).status, 404);

  // Authenticatie.
  assert.equal((await handleStreamkit(req("settings"), ["settings"], deps)).status, 401);
  assert.equal((await handleStreamkit(req("settings", { key: token("besc-kit-a") }), ["settings"], deps)).status, 401, "verkeerde sleutel");
  assert.equal((await handleStreamkit(req("settings", { key: key3 }), ["settings"], deps)).status, 401, "ingetrokken");
  assert.equal((await handleStreamkit(req("settings", { key }), ["settings"], { ...deps, now: () => Date.parse("2100-01-01") })).status, 401, "verlopen");
  assert.equal((await handleStreamkit(req("settings?x=1", { key }), ["settings"], deps)).status, 400);

  // Scopes: kit B mag alleen status melden en krijgt dan geen opdrachten mee.
  assert.equal((await handleStreamkit(req("settings", { key: key2 }), ["settings"], deps)).status, 403);
  const s2 = await handleStreamkit(req("status", { key: key2, method: "POST", body: JSON.stringify({ status: {} }) }), ["status"], deps);
  assert.equal(s2.status, 200); assert.equal(calls.at(-1)![2].receive_commands, false);

  // Status: velden strikt gecontroleerd; geldige status gaat door met receive_commands.
  for (const body of [{}, { status: { scene: 3 } }, { status: { onbekend: 1 } }, { status: { details: { a: { b: 1 } } } }, { status: {}, extra: 1 }]) {
    assert.equal((await handleStreamkit(req("status", { key, method: "POST", body: JSON.stringify(body) }), ["status"], deps)).status, 400, JSON.stringify(body));
  }
  assert.equal((await handleStreamkit(req("status", { key, method: "POST", body: "geen json" }), ["status"], deps)).status, 400);
  assert.equal((await handleStreamkit(req("status", { key, method: "POST", body: JSON.stringify({ status: {} }), headers: { "content-type": "text/plain" } }), ["status"], deps)).status, 400);
  const ok = await handleStreamkit(req("status", { key, method: "POST", body: JSON.stringify({ status: { agent_version: "1.0.0", obs_connected: true, scene: "GAMESCREEN", settings_version: 0, details: { node: "24.1" } } }) }), ["status"], deps);
  assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.deepEqual(await ok.json(), { recorded: true, settings_version: 0, commands: [] });
  assert.deepEqual(calls.at(-1), ["besc-kit-a", "status", { status: { agent_version: "1.0.0", obs_connected: true, scene: "GAMESCREEN", settings_version: 0, details: { node: "24.1" } }, receive_commands: true }]);

  // Instellingen en bevestiging.
  assert.deepEqual(await (await handleStreamkit(req("settings", { key }), ["settings"], deps)).json(), { version: 0, data: null });
  assert.equal((await handleStreamkit(req("commands/ack", { key, method: "POST", body: JSON.stringify({ command_id: "x", ok: true }) }), ["commands", "ack"], deps)).status, 400);
  assert.equal((await handleStreamkit(req("commands/ack", { key, method: "POST", body: JSON.stringify({ command_id: "33333333-3333-4333-8333-333333333333", ok: true }) }), ["commands", "ack"], deps)).status, 409);
  const ack = await handleStreamkit(req("commands/ack", { key, method: "POST", body: JSON.stringify({ command_id: "44444444-4444-4444-8444-444444444444", ok: true, result: { pong: true } }) }), ["commands", "ack"], deps);
  assert.equal(ack.status, 200);

  // Databasefout of kit niet beschikbaar.
  assert.equal((await handleStreamkit(req("settings", { key }), ["settings"], { ...deps, call: async () => ({ error: "kit_unavailable" }) })).status, 403);
  const down = await handleStreamkit(req("settings", { key }), ["settings"], { ...deps, call: async () => { throw Error("boom"); } });
  assert.equal(down.status, 503); assert.deepEqual(await down.json(), { error: { code: "upstream_unavailable" } });
});
