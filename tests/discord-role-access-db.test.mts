import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { f1Database, j, q } from "./helpers/f1-database.mts";

const guild = "333333333333333333", bestuur = "444444444444444441", crew = "444444444444444442", streamer = "444444444444444443";
const dMember = "666666666666666661", dVolunteer = "666666666666666662", dNew = "666666666666666663", dAdmin = "666666666666666669";
const entry = (id: string, roles: string[]) => ({ id, username: "lid" + id.slice(-1), display_name: null, role_ids: roles, joined_at: null });

test("Discordrollen stap 4: schakelaar, afleiding, vertrek, terugkeer en bevriezen", async () => {
  const f = await f1Database();
  const fresh = randomUUID();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client') returning id`)).rows[0].id;
    await f.db.exec(`insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position) values
      (${q(f.ids.org)},${q(server)},${q(bestuur)},'BESTUUR',5),(${q(f.ids.org)},${q(server)},${q(crew)},'CREW',4),(${q(f.ids.org)},${q(server)},${q(streamer)},'streamer',1);
      insert into public.discord_role_mappings(organization_id,server_id,role_id,base_role,updated_by) values
      (${q(f.ids.org)},${q(server)},${q(bestuur)},'board',${q(f.ids.admin)}),(${q(f.ids.org)},${q(server)},${q(crew)},'member',${q(f.ids.admin)}),(${q(f.ids.org)},${q(server)},${q(streamer)},'none',${q(f.ids.admin)});
      insert into auth.users(id,email) values(${q(fresh)},'nieuw@fixture.invalid');
      insert into auth.identities(user_id,provider,provider_id,identity_data) values
      (${q(f.ids.member)},'discord',${q(dMember)},'{}'),(${q(f.ids.volunteer)},'discord',${q(dVolunteer)},'{}'),(${q(fresh)},'discord',${q(dNew)},'{}'),(${q(f.ids.admin)},'discord',${q(dAdmin)},'{}');`);
    const membership = async (u: string) => (await f.db.query<{ role: string; status: string }>(`select role::text,status::text from public.organization_members where organization_id=${q(f.ids.org)} and user_id=${q(u)}`)).rows[0];
    assert.deepEqual(await membership(fresh), { role: "volunteer", status: "pending" }, "nieuwe login wacht op goedkeuring");
    const op = async (o: string, data: object) => { await f.actor(f.ids.admin, "service_role");
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_member_operation(${q(f.ids.org)},'fixture-client',${q(guild)},${q(o)},${j(data)}) r`)).rows[0].r; };
    const set = async (user: string, enabled: boolean, confirm: string | null) => { await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_role_access_set(${q(f.ids.org)},${q(server)},${enabled},${confirm === null ? "null" : q(confirm)}) r`)).rows[0].r; };

    // Zonder volledige synchronisatie of bevestiging: niet aanzetten. Niet-admins nooit.
    assert.deepEqual(await set(f.ids.admin, true, "INSCHAKELEN"), { error: "sync_required" });
    await op("sync", { sync_id: randomUUID(), page: 0, final: true, members: [entry(dMember, [bestuur]), entry(dVolunteer, [streamer]), entry(dNew, [crew]), entry(dAdmin, [])] });
    assert.deepEqual(await membership(f.ids.member), { role: "member", status: "active" }, "schakelaar uit: geen effect");
    assert.deepEqual(await set(f.ids.admin, true, "ja"), { error: "confirmation_required" });
    await assert.rejects(set(f.ids.chair, true, "INSCHAKELEN"), /role_mapping_forbidden/);
    assert.deepEqual(await set(f.ids.admin, true, "INSCHAKELEN"), { saved: true, enabled: true, changed: 3 });
    await f.owner();
    assert.deepEqual(await membership(f.ids.member), { role: "board", status: "active" }, "BESTUUR → Bestuur");
    assert.deepEqual(await membership(f.ids.volunteer), { role: "volunteer", status: "suspended" }, "alleen 'Geen CC-toegang' → non-actief");
    assert.deepEqual(await membership(fresh), { role: "member", status: "active" }, "CREW → Crew, ook vanuit wachtend");
    assert.deepEqual(await membership(f.ids.admin), { role: "admin", status: "active" }, "admin blijft manueel");
    assert.deepEqual(await membership(f.ids.chair), { role: "board", status: "active" }, "zonder Discord-login ongewijzigd");

    // Rol kwijt → non-actief; vertrek → non-actief; terugkeer wacht op goedkeuring.
    await op("member", { present: true, member: entry(dMember, []) });
    await f.owner(); assert.deepEqual(await membership(f.ids.member), { role: "board", status: "suspended" });
    await op("member", { present: true, member: entry(dMember, [crew]) });
    await f.owner(); assert.deepEqual(await membership(f.ids.member), { role: "member", status: "active" });
    await op("member", { present: false, member: { id: dMember } });
    await f.owner(); assert.deepEqual(await membership(f.ids.member), { role: "member", status: "suspended" });
    await op("member", { present: true, member: entry(dMember, [bestuur]) });
    await f.owner(); assert.deepEqual(await membership(f.ids.member), { role: "member", status: "suspended" }, "terugkeer: eerst goedkeuring");
    await f.actor(f.ids.admin);
    await f.db.query(`select public.discord_member_rejoin_approve(${q(f.ids.org)},${q(server)},${q(dMember)})`);
    await f.owner(); assert.deepEqual(await membership(f.ids.member), { role: "board", status: "active" });

    // Gewijzigde koppeling geldt meteen voor iedereen.
    await f.actor(f.ids.admin);
    assert.equal(((await f.db.query<{ r: { saved: boolean } }>(`select public.discord_role_mapping_save(${q(f.ids.org)},${q(server)},${q(crew)},'volunteer',1) r`)).rows[0].r).saved, true);
    await f.owner(); assert.deepEqual(await membership(fresh), { role: "volunteer", status: "active" });

    // Uitzetten bevriest: verdere rolwijzigingen hebben geen effect meer.
    assert.equal((await set(f.ids.admin, false, null)).enabled, false);
    await op("member", { present: true, member: entry(dNew, []) });
    await f.owner(); assert.deepEqual(await membership(fresh), { role: "volunteer", status: "active" });

    // Eigen verversing bij login (opnieuw aan): geen rol meer → non-actief.
    await set(f.ids.admin, true, "INSCHAKELEN");
    await f.owner(); assert.deepEqual(await membership(fresh), { role: "volunteer", status: "suspended" });
    await f.actor(fresh);
    assert.deepEqual((await f.db.query<{ r: object }>("select public.discord_access_refresh_self() r")).rows[0].r, { changed: false });

    await f.owner();
    const reasons = (await f.db.query<{ reason: string }>("select reason from public.discord_access_audit")).rows.map(r => r.reason);
    for (const r of ["enabled", "disabled", "role", "no_role", "left"]) assert.ok(reasons.includes(r), r);
    const finance = (await f.db.query<{ n: number }>("select count(*)::int n from public.discord_access_audit where after ? 'finance_role'")).rows[0].n;
    assert.equal(finance, 0, "financiële rollen worden nooit aangeraakt");
    await f.actor(f.ids.chair);
    assert.equal((await f.db.query("select 1 from public.discord_access_audit")).rows.length, 0, "alleen admins lezen de audit");
  } finally {
    await f.owner();
    await f.db.close();
  }
});
