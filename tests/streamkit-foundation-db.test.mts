import assert from "node:assert/strict";
import test from "node:test";
import { f1Database, j, q } from "./helpers/f1-database.mts";

test("Streamkit fase 1: kits, status, ping-opdracht en rechten", async () => {
  const f = await f1Database();
  try {
    const save = async (user: string, kit: string | null, name: string, archived: boolean | null = null) => {
      await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.streamkit_kit_save(${q(f.ids.org)},${kit ? q(kit) : "null"},${q(name)},${archived === null ? "null" : archived}) r`)).rows[0].r;
    };
    const request = async (user: string, kit: string, kind = "ping") => {
      await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.streamkit_command_request(${q(f.ids.org)},${q(kit)},${q(kind)}) r`)).rows[0].r;
    };
    const agent = async (kit: string, op: string, data: object, client = "besc-kit-test") => {
      await f.actor(f.ids.admin, "service_role");
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.streamkit_agent_operation(${q(f.ids.org)},${q(kit)},${q(client)},${q(op)},${j(data)}) r`)).rows[0].r;
    };

    // Alleen admins beheren kits; Bestuur, Crew en Vrijwilliger niet.
    for (const user of [f.ids.chair, f.ids.member, f.ids.volunteer]) await assert.rejects(save(user, null, "Kit"), /streamkit_forbidden/);
    assert.deepEqual(await save(f.ids.admin, null, "   "), { error: "invalid_name" });
    const created = await save(f.ids.admin, null, "  Mobiele kit  ");
    assert.equal(created.saved, true); assert.equal(created.created, true);
    const kit = String(created.id);
    await f.owner();
    assert.equal((await f.db.query<{ name: string }>(`select name from public.streamkit_kits where id=${q(kit)}`)).rows[0].name, "Mobiele kit");

    // Lezen via RLS: admin ziet de kit, Crew niet, en een admin van een andere organisatie ook niet.
    const visible = async (user: string) => { await f.actor(user); return (await f.db.query<{ n: number }>(`select count(*)::int n from public.streamkit_kits`)).rows[0].n; };
    assert.equal(await visible(f.ids.admin), 1);
    assert.equal(await visible(f.ids.member), 0);
    assert.equal(await visible(f.ids.other), 0);
    await f.actor(f.ids.member);
    await assert.rejects(f.db.query(`insert into public.streamkit_kits(organization_id,name) values(${q(f.ids.org)},'x')`));
    await assert.rejects(f.db.query(`select public.streamkit_agent_operation(${q(f.ids.org)},${q(kit)},'besc-kit-test','status','{}'::jsonb)`), /permission denied/);

    // Status melden: velden worden gecontroleerd; zonder instellingen is de versie 0.
    assert.deepEqual(await agent(kit, "status", { status: { scene: 5 } }), { error: "invalid_fields" });
    assert.deepEqual(await agent(kit, "status", { status: { details: "x" } }), { error: "invalid_fields" });
    assert.deepEqual(await agent(kit, "status", { status: { agent_version: "1.0.0", obs_connected: true, streamerbot_connected: true, live: false, scene: "GAMESCREEN", settings_version: 0, details: { node: "24" } }, receive_commands: true }),
      { recorded: true, settings_version: 0, commands: [] });
    await f.owner();
    const st = (await f.db.query<Record<string, unknown>>(`select client_id,agent_version,obs_connected,streamerbot_connected,live,scene from public.streamkit_status where kit_id=${q(kit)}`)).rows[0];
    assert.deepEqual(st, { client_id: "besc-kit-test", agent_version: "1.0.0", obs_connected: true, streamerbot_connected: true, live: false, scene: "GAMESCREEN" });
    assert.deepEqual(await agent(kit, "settings", {}), { version: 0, data: null });

    // Ping: alleen admins, alleen 'ping'; agent ontvangt hem één keer en bevestigt.
    await assert.rejects(request(f.ids.member, kit), /streamkit_forbidden/);
    assert.deepEqual(await request(f.ids.admin, kit, "scene"), { error: "unsupported_command" });
    const ping = String((await request(f.ids.admin, kit)).id);
    const statusWithout = await agent(kit, "status", { status: {} });
    assert.deepEqual(statusWithout.commands, [], "zonder receive_commands geen opdrachten");
    const delivered = await agent(kit, "status", { status: {}, receive_commands: true }) as { commands: { id: string; kind: string }[] };
    assert.deepEqual(delivered.commands.map(c => [c.id, c.kind]), [[ping, "ping"]]);
    assert.deepEqual((await agent(kit, "status", { status: {}, receive_commands: true })).commands, [], "niet opnieuw geleverd");
    assert.deepEqual(await agent(kit, "ack", { command_id: ping, ok: "ja" }), { error: "invalid_fields" });
    assert.deepEqual(await agent(kit, "ack", { command_id: ping, ok: true, result: { pong: true } }), { recorded: true, replay: false, state: "done" });
    assert.deepEqual(await agent(kit, "ack", { command_id: ping, ok: false }), { recorded: true, replay: true, state: "done" }, "herhaling verandert niets");
    assert.deepEqual(await agent(kit, "ack", { command_id: "00000000-0000-4000-8000-000000000999", ok: true }), { error: "command_unavailable" });

    // Verlopen opdrachten worden niet meer geleverd; maximaal 10 open opdrachten per kit.
    const old = String((await request(f.ids.admin, kit)).id);
    await f.owner(); await f.db.exec(`update public.streamkit_commands set expires_at=now()-interval '1 second' where id=${q(old)}`);
    assert.deepEqual((await agent(kit, "status", { status: {}, receive_commands: true })).commands, []);
    await f.owner(); assert.equal((await f.db.query<{ state: string }>(`select state from public.streamkit_commands where id=${q(old)}`)).rows[0].state, "expired");
    for (let i = 0; i < 10; i++) assert.equal((await request(f.ids.admin, kit)).queued, true);
    assert.deepEqual(await request(f.ids.admin, kit), { error: "too_many_open_commands" });

    // Gepubliceerde instellingen (fase 2 schrijft ze; hier rechtstreeks als fixture).
    await f.owner(); await f.db.exec(`insert into public.streamkit_settings(organization_id,kit_id,version,data) values(${q(f.ids.org)},${q(kit)},1,${j({ BESC_RAD: { aftellen: 3 } })})`);
    assert.equal((await agent(kit, "status", { status: {} })).settings_version, 1);
    assert.deepEqual((await agent(kit, "settings", {})).data, { BESC_RAD: { aftellen: 3 } });

    // Archiveren: open opdrachten vervallen en de kit wordt geweigerd.
    assert.equal((await save(f.ids.admin, kit, "Mobiele kit", true)).saved, true);
    await f.owner(); assert.equal((await f.db.query<{ n: number }>(`select count(*)::int n from public.streamkit_commands where kit_id=${q(kit)} and state in ('pending','delivered')`)).rows[0].n, 0);
    assert.deepEqual(await agent(kit, "status", { status: {} }), { error: "kit_unavailable" });
    assert.deepEqual(await request(f.ids.admin, kit), { error: "kit_unavailable" });
    assert.deepEqual(await agent("00000000-0000-4000-8000-000000000123", "status", { status: {} }), { error: "kit_unavailable" });
    assert.deepEqual(await agent(kit, "status", { status: {} }, "Ongeldig!"), { error: "invalid_fields" });
  } finally { await f.db.close(); }
});
