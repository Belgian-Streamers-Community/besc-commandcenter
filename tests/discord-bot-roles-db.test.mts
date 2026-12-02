import assert from "node:assert/strict";
import test from "node:test";
import { f1Database, j, q } from "./helpers/f1-database.mts";

const guild = "333333333333333333";
const role = (id: string, name: string, position: number, extra: object = {}) => ({ id, name, position, color: 16711680, managed: false, ...extra });

test("Discordrollen: catalogus via bot-API, volledige vervanging, alleen leesbaar voor botbeheerders", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client') returning id`)).rows[0].id;
    const report = async (data: object, client = "fixture-client") => {
      await f.actor(f.ids.admin, "service_role");
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_bot_role_report(${q(f.ids.org)},${q(client)},${q(guild)},${j(data)}) r`)).rows[0].r;
    };
    // Gewone gebruikers kunnen de functie niet aanroepen.
    await f.actor(f.ids.admin);
    await assert.rejects(f.db.query(`select public.discord_bot_role_report(${q(f.ids.org)},'fixture-client',${q(guild)},'{"roles":[]}')`), /permission denied/);

    assert.deepEqual(await report({ roles: [role("444444444444444441", "Bestuur", 5)] }, "andere-client"), { error: "server_unavailable" });
    assert.deepEqual(await report({ roles: [role(guild, "@everyone", 0)] }), { error: "invalid_config" }, "@everyone wordt geweigerd");
    assert.deepEqual(await report({ roles: [role("444444444444444441", "A", 1), role("444444444444444441", "B", 2)] }), { error: "invalid_config" }, "dubbele rol");
    assert.deepEqual(await report({ roles: [role("444444444444444441", "", 1)] }), { error: "invalid_config" });
    assert.deepEqual(await report({ roles: [{ ...role("444444444444444441", "A", 1), color: "rood" }] }), { error: "invalid_config" });

    assert.deepEqual(await report({ roles: [role("444444444444444441", "Bestuur", 5), role("444444444444444442", "Moderator", 4), role("444444444444444443", "MEE6", 3, { managed: true })] }), { recorded: true, roles: 3 });
    // Volgende melding: Moderator hernoemd, MEE6 verdwenen.
    assert.deepEqual(await report({ roles: [role("444444444444444441", "Bestuur", 5), role("444444444444444442", "Moderatie", 4)] }), { recorded: true, roles: 2 });

    await f.actor(f.ids.admin);
    const rows = (await f.db.query<{ role_id: string; name: string }>("select role_id,name from public.discord_bot_roles order by position desc")).rows;
    assert.deepEqual(rows.map(r => [r.role_id, r.name]), [["444444444444444441", "Bestuur"], ["444444444444444442", "Moderatie"]]);
    await assert.rejects(f.db.query(`insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position) values(${q(f.ids.org)},${q(server)},'444444444444444449','x',1)`), /permission denied/);
    await f.actor(f.ids.member);
    assert.equal((await f.db.query("select 1 from public.discord_bot_roles")).rows.length, 0, "gewone leden zien geen rollen");
    await f.db.exec("reset role; set role anon");
    await assert.rejects(f.db.query("select 1 from public.discord_bot_roles"), /permission denied/);
  } finally {
    await f.owner();
    await f.db.close();
  }
});
