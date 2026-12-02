import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { f1Database, j, q } from "./helpers/f1-database.mts";
import { previewChanges, type AccessPreviewRow } from "../src/lib/discord-role-mappings.ts";

const guild = "333333333333333333", bestuurRole = "444444444444444441", streamerRole = "444444444444444442";
const linked = "666666666666666661", stranger = "666666666666666662", crewOnly = "666666666666666663";
const member = (id: string, roles: string[], name = "lid" + id.slice(-1)) => ({ id, username: name, display_name: null, role_ids: roles, joined_at: "2026-11-01T10:00:00Z" });

test("Discordleden: dataminimalisatie, vertrek, terugkeer met goedkeuring en voorvertoning zonder effect", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client') returning id`)).rows[0].id;
    await f.db.exec(`insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position) values
      (${q(f.ids.org)},${q(server)},${q(bestuurRole)},'BESTUUR',5),(${q(f.ids.org)},${q(server)},${q(streamerRole)},'streamer',2);
      insert into public.discord_role_mappings(organization_id,server_id,role_id,base_role,updated_by) values
      (${q(f.ids.org)},${q(server)},${q(bestuurRole)},'board',${q(f.ids.admin)}),(${q(f.ids.org)},${q(server)},${q(streamerRole)},'none',${q(f.ids.admin)});
      insert into auth.identities(user_id,provider,provider_id,identity_data) values(${q(f.ids.member)},'discord',${q(linked)},jsonb_build_object('sub',${q(linked)}));`);
    const op = async (o: string, data: object, client = "fixture-client") => {
      await f.actor(f.ids.admin, "service_role");
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_member_operation(${q(f.ids.org)},${q(client)},${q(guild)},${q(o)},${j(data)}) r`)).rows[0].r;
    };
    await f.actor(f.ids.admin);
    await assert.rejects(f.db.query(`select public.discord_member_operation(${q(f.ids.org)},'fixture-client',${q(guild)},'member','{}')`), /permission denied/);
    assert.deepEqual(await op("member", { present: true, member: member(linked, []) }, "andere"), { error: "server_unavailable" });

    // Volledige synchronisatie: gekoppeld account en Bestuur-rol worden gevolgd; streamer zonder account niet.
    const sync = randomUUID();
    assert.deepEqual(await op("sync", { sync_id: sync, page: 0, final: false, members: [member(linked, [streamerRole]), member(stranger, [streamerRole])] }), { recorded: true, tracked: 1, departed: 0 });
    assert.deepEqual(await op("sync", { sync_id: sync, page: 2, final: true, members: [] }), { error: "sync_out_of_order" });
    assert.deepEqual(await op("sync", { sync_id: sync, page: 1, final: true, members: [member(crewOnly, [bestuurRole])] }), { recorded: true, tracked: 1, departed: 0 });
    await f.owner();
    assert.deepEqual((await f.db.query<{ discord_user_id: string }>("select discord_user_id from public.discord_members order by 1")).rows.map(r => r.discord_user_id), [linked, crewOnly]);

    // Rolwijziging via gebeurtenis; daarna verlaat het gekoppelde lid de server.
    assert.deepEqual(await op("member", { present: true, member: member(linked, [bestuurRole]) }), { recorded: true, tracked: true });
    await f.actor(f.ids.admin);
    let preview = (await f.db.query<{ v: AccessPreviewRow[] }>(`select public.discord_access_preview(${q(f.ids.org)}) v`)).rows[0].v;
    const mine = () => preview.find(r => r.userId === f.ids.member)!;
    assert.equal(mine().derived, "board"); assert.equal(mine().sourceRole, "BESTUUR"); assert.equal(previewChanges(mine()), true);
    assert.equal(preview.find(r => r.userId === f.ids.admin)!.derived, "admin_manual");
    assert.equal(preview.find(r => r.userId === f.ids.chair)!.derived, "not_linked");

    // Een volgende volledige synchronisatie zonder dit lid = vertrek.
    const sync2 = randomUUID();
    assert.deepEqual(await op("sync", { sync_id: sync2, page: 0, final: true, members: [member(crewOnly, [bestuurRole])] }), { recorded: true, tracked: 1, departed: 1 });
    await f.actor(f.ids.admin);
    preview = (await f.db.query<{ v: AccessPreviewRow[] }>(`select public.discord_access_preview(${q(f.ids.org)}) v`)).rows[0].v;
    assert.equal(mine().derived, "left");

    // Terugkeer: wacht op goedkeuring door een admin.
    await op("member", { present: true, member: member(linked, [bestuurRole]) });
    await f.actor(f.ids.admin);
    preview = (await f.db.query<{ v: AccessPreviewRow[] }>(`select public.discord_access_preview(${q(f.ids.org)}) v`)).rows[0].v;
    assert.equal(mine().derived, "rejoin_pending");
    await f.actor(f.ids.chair);
    await assert.rejects(f.db.query(`select public.discord_member_rejoin_approve(${q(f.ids.org)},${q(server)},${q(linked)})`), /role_mapping_forbidden/);
    assert.equal((await f.db.query("select 1 from public.discord_members")).rows.length, 0, "niet-admins zien geen leden");
    await f.actor(f.ids.admin);
    assert.deepEqual((await f.db.query<{ r: object }>(`select public.discord_member_rejoin_approve(${q(f.ids.org)},${q(server)},${q(linked)}) r`)).rows[0].r, { saved: true });
    preview = (await f.db.query<{ v: AccessPreviewRow[] }>(`select public.discord_access_preview(${q(f.ids.org)}) v`)).rows[0].v;
    assert.equal(mine().derived, "board");

    // Vertrek via gebeurtenis; onbekende vertrekkers worden genegeerd.
    assert.deepEqual(await op("member", { present: false, member: { id: stranger } }), { recorded: true, tracked: false });
    assert.deepEqual(await op("member", { present: false, member: { id: crewOnly } }), { recorded: true, tracked: true });
    assert.deepEqual(await op("member", { present: true, member: { ...member(linked, ["abc"]) } }), { error: "invalid_config" });

    await f.owner();
    const kinds = (await f.db.query<{ kind: string }>("select kind from public.discord_member_events order by created_at")).rows.map(r => r.kind);
    for (const k of ["tracked", "roles_changed", "left", "rejoined", "rejoin_approved"]) assert.ok(kinds.includes(k), k);
    const roles = (await f.db.query<{ role: string; status: string }>(`select role::text,status::text from public.organization_members where user_id=${q(f.ids.member)} and organization_id=${q(f.ids.org)}`)).rows[0];
    assert.deepEqual(roles, { role: "member", status: "active" }, "geen effect op het lidmaatschap");
  } finally {
    await f.owner();
    await f.db.close();
  }
});
