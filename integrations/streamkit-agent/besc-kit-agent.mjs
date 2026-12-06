#!/usr/bin/env node
// BESC Kit-agent — Streamkit fase 1.
// Draait op de streampc naast OBS en Streamer.bot. Maakt alleen UITGAANDE verbindingen:
//   * HTTPS naar het Command Center (status melden, opdrachten ophalen/bevestigen, instellingen ophalen);
//   * lokaal naar de Streamer.bot WebSocket-server (127.0.0.1) om de status van OBS te lezen.
// Geen luisterpoort, geen afhankelijkheden, geen geheimen in logs. Node.js 22 of nieuwer.
//
//   node besc-kit-agent.mjs --check   alleen de configuratie controleren (geen netwerk)
//   node besc-kit-agent.mjs --once    één ronde: status melden + opdrachten verwerken
//   node besc-kit-agent.mjs --run     blijven draaien (Ctrl+C om te stoppen)
//   --env <bestand>                    ander configuratiebestand (standaard agent.private.env naast dit script)
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync, unlinkSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

export const VERSION = '1.0.0';
const HERE = dirname(fileURLToPath(import.meta.url));
const KEY_PATTERN = /^bsk_[a-z0-9-]{3,64}\.[A-Za-z0-9_-]{43}$/;
const VAR_PATTERN = /^BESC_[A-Z0-9_]{1,40}$/;

export function log(...parts) { console.log(new Date().toLocaleTimeString('nl-BE'), '·', ...parts); }

export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('='); if (i < 1) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export function loadConfig(env, base = HERE) {
  const errors = [];
  const url = String(env.BESC_STREAMKIT_URL ?? '').replace(/\/+$/, '');
  let parsed = null; try { parsed = new URL(url); } catch { errors.push('BESC_STREAMKIT_URL ontbreekt of is geen geldig adres'); }
  if (parsed && parsed.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(parsed.hostname)) errors.push('BESC_STREAMKIT_URL moet met https:// beginnen');
  const key = String(env.BESC_STREAMKIT_KEY ?? '');
  if (!KEY_PATTERN.test(key)) errors.push('BESC_STREAMKIT_KEY ontbreekt of heeft niet de vorm bsk_<naam>.<sleutel>');
  const ws = String(env.BESC_STREAMERBOT_WS || 'ws://127.0.0.1:8080/');
  try { const w = new URL(ws); if (!['ws:', 'wss:'].includes(w.protocol)) throw 0; } catch { errors.push('BESC_STREAMERBOT_WS is geen ws://-adres'); }
  const abs = p => isAbsolute(p) ? p : resolve(base, p);
  const dataFile = abs(String(env.BESC_DATA_FILE || '../assets/data/besc-data.js'));
  if (!existsSync(dirname(dataFile))) errors.push('De map van BESC_DATA_FILE bestaat niet: ' + dirname(dataFile));
  const interval = Number(env.BESC_STATUS_INTERVAL || 3);
  if (!Number.isFinite(interval) || interval < 2 || interval > 60) errors.push('BESC_STATUS_INTERVAL moet tussen 2 en 60 seconden liggen');
  return { errors, url, key, ws, dataFile, interval: Math.round(interval) || 3,
    stateFile: abs(String(env.BESC_AGENT_STATE || './agent-state.json')), backupDir: abs(String(env.BESC_AGENT_BACKUPS || './backups')),
    statusAction: String(env.BESC_STATUS_ACTION || 'BESC Kit Status') };
}

export function readState(file) { try { const s = JSON.parse(readFileSync(file, 'utf8')); return { settings_version: Number.isInteger(s.settings_version) && s.settings_version >= 0 ? s.settings_version : 0 }; } catch { return { settings_version: 0 }; } }
function writeJsonAtomic(file, value) { const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n'); renameSync(tmp, file); }

// besc-data.js opbouwen uit gepubliceerde instellingen: alleen BESC_*-variabelen, waarden als JSON.
export function renderDataFile(version, data, when = new Date()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('invalid_settings');
  const names = Object.keys(data).filter(k => VAR_PATTERN.test(k)).sort();
  if (!names.length) throw Error('invalid_settings');
  const head = `/* BESC streamkit — gegevens gepubliceerd vanuit het Command Center (versie ${version}, ${when.toISOString()}).\n   Wijzig in het Command Center; een lokale wijziging in Instellingen.html wordt bij de volgende publicatie overschreven. */\n`;
  return head + names.map(n => `var ${n} = ${JSON.stringify(data[n], null, 2)};`).join('\n\n') + '\n';
}

export function writeDataFile(cfg, version, data) {
  const text = renderDataFile(version, data);
  mkdirSync(cfg.backupDir, { recursive: true });
  if (existsSync(cfg.dataFile)) {
    copyFileSync(cfg.dataFile, join(cfg.backupDir, `besc-data-${new Date().toISOString().replace(/[:.]/g, '-')}.js`));
    const old = readdirSync(cfg.backupDir).filter(f => /^besc-data-.*\.js$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - 10))) try { unlinkSync(join(cfg.backupDir, f)); } catch { /* volgende keer */ }
  }
  const tmp = cfg.dataFile + '.tmp'; writeFileSync(tmp, text, 'utf8'); renameSync(tmp, cfg.dataFile);
}

// ---------- Streamer.bot: verbinding + OBS-status via de actie "BESC Kit Status" ----------
export class StreamerbotLink {
  constructor(url, actionName, { WebSocketImpl = globalThis.WebSocket, now = Date.now } = {}) {
    this.url = url; this.actionName = actionName; this.WS = WebSocketImpl; this.now = now;
    this.ws = null; this.connected = false; this.obs = null; this.live = null; this.scene = null; this.statusAt = 0; this.retry = null; this.stopped = false;
  }
  start() { this.stopped = false; this.open(); }
  stop() { this.stopped = true; clearTimeout(this.retry); try { this.ws?.close(); } catch { /* al dicht */ } }
  open() {
    if (this.stopped || !this.WS) return;
    let ws; try { ws = new this.WS(this.url); } catch { this.later(); return; }
    this.ws = ws;
    ws.onopen = () => { this.connected = true; this.send({ request: 'Subscribe', id: 'besc-kit-sub', events: { General: ['Custom'] } }); this.ask(); };
    ws.onmessage = m => { try { this.receive(JSON.parse(String(m.data))); } catch { /* geen JSON */ } };
    ws.onclose = () => { this.connected = false; this.later(); };
    ws.onerror = () => { try { ws.close(); } catch { /* al dicht */ } };
  }
  later() { if (!this.stopped) { clearTimeout(this.retry); this.retry = setTimeout(() => this.open(), 5000); } }
  send(o) { try { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); } catch { /* volgende ronde */ } }
  ask() { this.send({ request: 'DoAction', id: 'besc-kit-status', action: { name: this.actionName }, args: {} }); }
  receive(d) {
    if (!d?.event || d.event.source !== 'General' || d.event.type !== 'Custom') return;
    let x = d.data; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return; } }
    if (x?.data && typeof x.data === 'object' && !x.besc) x = x.data;
    if (x?.besc !== 'kitstatus') return;
    this.obs = typeof x.obs === 'boolean' ? x.obs : null; this.live = typeof x.live === 'boolean' ? x.live : null;
    this.scene = typeof x.scene === 'string' ? x.scene.slice(0, 100) : null; this.statusAt = this.now();
  }
  // Zonder recent antwoord van "BESC Kit Status" is de OBS-status onbekend (null), niet "niet verbonden".
  snapshot() { const fresh = this.connected && this.now() - this.statusAt < 30000; return { streamerbot_connected: this.connected, obs_connected: fresh ? this.obs : null, live: fresh ? this.live : null, scene: fresh ? this.scene : null }; }
}

// ---------- Command Center ----------
export class AgentError extends Error { constructor(code, status = 0) { super(code); this.code = code; this.status = status; } }
export async function api(cfg, method, path, body, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(cfg.url + '/api/v1/streamkit/' + path, { method, headers: { authorization: 'Bearer ' + cfg.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  } catch { throw new AgentError('network'); }
  let json = null; try { json = await res.json(); } catch { /* geen JSON */ }
  if (!res.ok) throw new AgentError(json?.error?.code || 'http_' + res.status, res.status);
  return json;
}

const MESSAGES = { invalid_client: 'Sleutel geweigerd (onbekend, ingetrokken of verlopen). Controleer BESC_STREAMKIT_KEY en het register op de server.', not_found: 'Streamkit-API staat uit op de server (BESC_STREAMKIT_ENABLED) of het adres klopt niet.', kit_unavailable: 'Deze kit is gearchiveerd of bestaat niet meer in het Command Center.', insufficient_scope: 'De sleutel mist een recht (scope) voor deze stap.', rate_limited: 'Te veel aanvragen; even wachten.', network: 'Geen verbinding met het Command Center (internet of adres).' };
export const explain = code => MESSAGES[code] ?? 'Command Center antwoordt met: ' + code;
export function backoffFor(code, previous) {
  if (['invalid_client', 'not_found', 'kit_unavailable', 'insufficient_scope'].includes(code)) return 60;
  if (code === 'rate_limited') return 15;
  return Math.min(60, Math.max(2, previous * 2));
}

export async function handleCommand(command) {
  if (command.kind === 'ping') return { ok: true, result: { pong: true, agent: VERSION } };
  return { ok: false, result: { error: 'unsupported' } };
}

/** @param {{ fetchImpl?: typeof fetch, onSettings?: (version: number, data: object) => void }} [options] */
export async function cycle(cfg, link, state, options = {}) {
  const { fetchImpl = fetch, onSettings } = options;
  const status = { agent_version: VERSION, ...link.snapshot(), settings_version: state.settings_version, details: { node: process.versions.node, os: os.platform() } };
  const reply = await api(cfg, 'POST', 'status', { status }, fetchImpl);
  const done = [];
  for (const c of Array.isArray(reply?.commands) ? reply.commands : []) {
    const outcome = await handleCommand(c);
    try { await api(cfg, 'POST', 'commands/ack', { command_id: c.id, ...outcome }, fetchImpl); done.push(c.kind); log('Opdracht', c.kind, outcome.ok ? 'uitgevoerd' : 'niet ondersteund'); }
    catch (e) { log('Bevestiging mislukt voor', c.kind + ':', explain(e.code)); }
  }
  let wrote = false;
  if (Number.isInteger(reply?.settings_version) && reply.settings_version > state.settings_version) {
    const s = await api(cfg, 'GET', 'settings', null, fetchImpl);
    if (Number.isInteger(s?.version) && s.version > state.settings_version && s.data) {
      (onSettings ?? ((v, d) => writeDataFile(cfg, v, d)))(s.version, s.data);
      state.settings_version = s.version; writeJsonAtomic(cfg.stateFile, state); wrote = true;
      log('Instellingen versie', s.version, 'weggeschreven naar', cfg.dataFile);
    }
  }
  return { commands: done, wrote, status };
}

async function main(argv) {
  const mode = argv.includes('--check') ? 'check' : argv.includes('--once') ? 'once' : argv.includes('--run') ? 'run' : null;
  if (!mode) { console.log('Gebruik: node besc-kit-agent.mjs --check | --once | --run [--env <bestand>]'); return 2; }
  if (Number(process.versions.node.split('.')[0]) < 22 || typeof globalThis.WebSocket !== 'function') { console.error('Node.js 22 of nieuwer is nodig (gevonden: ' + process.versions.node + ').'); return 1; }
  const i = argv.indexOf('--env'), envFile = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : join(HERE, 'agent.private.env');
  let env; try { env = parseEnvFile(readFileSync(envFile, 'utf8')); } catch { console.error('Configuratiebestand niet gevonden: ' + envFile + '\nKopieer agent.example.env naar agent.private.env en vul het in.'); return 1; }
  const cfg = loadConfig(env, dirname(envFile));
  if (cfg.errors.length) { console.error('Configuratie niet in orde:\n - ' + cfg.errors.join('\n - ')); return 1; }
  const state = readState(cfg.stateFile);
  log(`BESC Kit-agent ${VERSION} · ${cfg.url} · sleutel ${cfg.key.slice(0, cfg.key.indexOf('.'))}.••• · Streamer.bot ${cfg.ws} · instellingen v${state.settings_version}`);
  if (mode === 'check') { log('Configuratie in orde. Er is niets verstuurd.'); return 0; }
  const link = new StreamerbotLink(cfg.ws, cfg.statusAction); link.start();
  if (mode === 'once') {
    await new Promise(r => setTimeout(r, 2500));
    try { const r = await cycle(cfg, link, state); log('Status gemeld.', r.commands.length ? r.commands.length + ' opdracht(en) verwerkt.' : 'Geen opdrachten.', `OBS: ${r.status.obs_connected ?? 'onbekend'} · Streamer.bot: ${r.status.streamerbot_connected}`); return 0; }
    catch (e) { console.error(explain(e.code)); return 1; } finally { link.stop(); }
  }
  let wait = cfg.interval, lastError = '', stop = false;
  const end = () => { stop = true; link.stop(); log('Agent gestopt.'); process.exit(0); };
  process.on('SIGINT', end); process.on('SIGTERM', end);
  const ask = setInterval(() => link.ask(), 10000);
  await new Promise(r => setTimeout(r, 2500)); // eerst Streamer.bot laten verbinden
  while (!stop) {
    try { await cycle(cfg, link, state); if (lastError) log('Verbinding met het Command Center hersteld.'); lastError = ''; wait = cfg.interval; }
    catch (e) { const code = e.code || 'error'; if (code !== lastError) log(explain(code)); lastError = code; wait = backoffFor(code, wait); }
    await new Promise(r => setTimeout(r, wait * 1000));
  }
  clearInterval(ask); return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then(code => { if (code) process.exitCode = code; });
