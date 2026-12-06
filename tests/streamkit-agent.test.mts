import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvFile, loadConfig, renderDataFile, writeDataFile, StreamerbotLink, cycle, backoffFor, handleCommand } from "../integrations/streamkit-agent/besc-kit-agent.mjs";

const KEY = "bsk_besc-kit-1." + "A".repeat(43);

test("Kit-agent: configuratie, besc-data.js en Streamer.bot-status", async () => {
  assert.deepEqual(parseEnvFile("# x\nA=1\nB = 'twee'\n\nC=\"drie\"\nkapot"), { A: "1", B: "twee", C: "drie" });
  const dir = mkdtempSync(join(tmpdir(), "besc-agent-")); mkdirSync(join(dir, "assets", "data"), { recursive: true }); mkdirSync(join(dir, "agent"));
  const ok = loadConfig({ BESC_STREAMKIT_URL: "https://cc-dev.example.invalid/", BESC_STREAMKIT_KEY: KEY }, join(dir, "agent"));
  assert.deepEqual(ok.errors, []); assert.equal(ok.url, "https://cc-dev.example.invalid"); assert.equal(ok.interval, 3); assert.equal(ok.ws, "ws://127.0.0.1:8080/");
  const bad = loadConfig({ BESC_STREAMKIT_URL: "http://cc.example.invalid", BESC_STREAMKIT_KEY: "geheim", BESC_STATUS_INTERVAL: "1", BESC_STREAMERBOT_WS: "http://x" }, join(dir, "agent"));
  assert.equal(bad.errors.length, 4, bad.errors.join(" | "));
  assert.deepEqual(loadConfig({ BESC_STREAMKIT_URL: "http://127.0.0.1:8088", BESC_STREAMKIT_KEY: KEY }, join(dir, "agent")).errors, [], "http alleen lokaal");

  // besc-data.js: alleen BESC_*-variabelen, gesorteerd, geldige JavaScript; back-up van de vorige versie.
  const text = renderDataFile(4, { BESC_RAD: { aftellen: 3 }, kwaad: "alert(1)", "BESC_X;alert(1)": 1, BESC_NAMEN: ["a"] }, new Date("2026-12-06T12:00:00Z"));
  assert.match(text, /versie 4, 2026-12-06T12:00:00.000Z/); assert.doesNotMatch(text, /kwaad|alert/);
  const scope: Record<string, unknown> = {}; new Function("scope", text.replaceAll("var ", "scope.") )(scope);
  assert.deepEqual(scope, { BESC_NAMEN: ["a"], BESC_RAD: { aftellen: 3 } });
  assert.throws(() => renderDataFile(1, { niets: 1 }), /invalid_settings/); assert.throws(() => renderDataFile(1, null), /invalid_settings/);
  writeFileSync(ok.dataFile, "var BESC_RAD = {};\n");
  writeDataFile(ok, 1, { BESC_RAD: { aftellen: 7 } });
  assert.match(readFileSync(ok.dataFile, "utf8"), /"aftellen": 7/);
  assert.equal(readdirSync(ok.backupDir).length, 1);

  // Streamer.bot: antwoord van "BESC Kit Status" (data als tekst of object); oud antwoord = onbekend.
  let t = 1000; const link = new StreamerbotLink("ws://x", "BESC Kit Status", { WebSocketImpl: undefined, now: () => t });
  assert.deepEqual(link.snapshot(), { streamerbot_connected: false, obs_connected: null, live: null, scene: null });
  link.connected = true; link.receive({ event: { source: "General", type: "Custom" }, data: JSON.stringify({ besc: "kitstatus", obs: true, live: false, scene: "GAMESCREEN" }) });
  assert.deepEqual(link.snapshot(), { streamerbot_connected: true, obs_connected: true, live: false, scene: "GAMESCREEN" });
  link.receive({ event: { source: "General", type: "Custom" }, data: { besc: "stand", obs: false } });
  assert.equal(link.snapshot().obs_connected, true, "ander BESC-bericht verandert niets");
  t += 31000; assert.deepEqual(link.snapshot(), { streamerbot_connected: true, obs_connected: null, live: null, scene: null });

  // Ronde: status → opdrachten bevestigen → instellingen ophalen als er een nieuwere versie is.
  const calls: string[] = []; let written: unknown = null;
  const fake = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).split("/api/v1/streamkit/")[1]; calls.push(init.method + " " + path + " " + (init.body ?? ""));
    assert.equal((init.headers as Record<string, string>).authorization, "Bearer " + KEY);
    const body = path === "status" ? { recorded: true, settings_version: 2, commands: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ping" }] }
      : path === "settings" ? { version: 2, data: { BESC_RAD: { aftellen: 1 } } } : { recorded: true };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const state = { settings_version: 0 };
  const r = await cycle(ok, link, state, { fetchImpl: fake, onSettings: (v: number, d: unknown) => { written = [v, d]; } });
  assert.deepEqual(r.commands, ["ping"]); assert.equal(r.wrote, true); assert.deepEqual(written, [2, { BESC_RAD: { aftellen: 1 } }]); assert.equal(state.settings_version, 2);
  assert.match(calls[1], /commands\/ack .*"ok":true.*"pong":true/);
  assert.equal(calls.length, 3);
  const deny = (async () => new Response(JSON.stringify({ error: { code: "invalid_client" } }), { status: 401 })) as typeof fetch;
  await assert.rejects(cycle(ok, link, state, { fetchImpl: deny }), (e: { code: string }) => e.code === "invalid_client");
  assert.equal(backoffFor("invalid_client", 3), 60); assert.equal(backoffFor("network", 3), 6); assert.equal(backoffFor("network", 40), 60);
  assert.deepEqual(await handleCommand({ kind: "scene" }), { ok: false, result: { error: "unsupported" } });
});
