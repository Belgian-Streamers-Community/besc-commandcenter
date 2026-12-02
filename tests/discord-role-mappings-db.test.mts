import assert from "node:assert/strict";
import test from "node:test";
import { f1Database, q } from "./helpers/f1-database.mts";
import { mappableProfile, mappingTarget } from "../src/lib/discord-role-mappings.ts";

const guild = "333333333333333333", bestuur = "444444444444444441", mee6 = "444444444444444443";

test("Discordrolkoppeling: alleen admins, geen Admin- of financiële profielen, audit en versies", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client') returning id`)).rows[0].id;
    await f.db.exec(`insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position,managed) values
      (${q(f.ids.org)},${q(server)},${q(bestuur)},'Bestuur',5,false),(${q(f.ids.org)},${q(server)},${q(mee6)},'MEE6',1,true)`);
    const profile = async (name: string, base: string, finance = "none", caps: string[] = []) => (await f.db.query<{ id: string }>(`insert into public.organization_access_roles(organization_id,name,base_role,finance_role,capabilities)
      values(${q(f.ids.org)},${q(name)},${q(base)},${q(finance)},array[${caps.map(q).join(",")}]::text[]) returning id`)).rows[0].id;
    const moderator = await profile("Moderatie", "volunteer", "none", ["manageTickets"]);
    const admin = await profile("Beheerder", "admin");
    const treasurer = await profile("Penning", "board", "treasurer");
    const save = async (user: string, role: string, target: string | null, version: number) => {
      await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_role_mapping_save(${q(f.ids.org)},${q(server)},${q(role)},${target === null ? "null" : q(target)},${version}) r`)).rows[0].r;
    };
    await assert.rejects(save(f.ids.chair, bestuur, "board", 0), /role_mapping_forbidden/, "bestuur is geen admin");
    await assert.rejects(save(f.ids.member, bestuur, "board", 0), /role_mapping_forbidden/);
    assert.deepEqual(await save(f.ids.admin, bestuur, "admin", 0), { error: "invalid_mapping" }, "Admin nooit via Discord");
    assert.deepEqual(await save(f.ids.admin, bestuur, "profile:" + admin, 0), { error: "profile_not_allowed" });
    assert.deepEqual(await save(f.ids.admin, bestuur, "profile:" + treasurer, 0), { error: "profile_not_allowed" });
    assert.deepEqual(await save(f.ids.admin, mee6, "member", 0), { error: "role_managed" });
    assert.deepEqual(await save(f.ids.admin, "444444444444444449", "member", 0), { error: "role_unknown" });
    assert.deepEqual(await save(f.ids.admin, bestuur, "board", 0), { saved: true, version: 1 });
    assert.deepEqual(await save(f.ids.admin, bestuur, "member", 0), { error: "version_conflict" });
    assert.deepEqual(await save(f.ids.admin, bestuur, "profile:" + moderator, 1), { saved: true, version: 2 });
    await f.actor(f.ids.admin);
    const row = (await f.db.query<{ base_role: string | null; access_role_id: string | null }>("select base_role,access_role_id from public.discord_role_mappings")).rows[0];
    assert.deepEqual(row, { base_role: null, access_role_id: moderator });
    await assert.rejects(f.db.query(`update public.discord_role_mappings set base_role='board'`), /permission denied/);
    await f.actor(f.ids.chair);
    assert.equal((await f.db.query("select 1 from public.discord_role_mappings")).rows.length, 0, "niet-admins zien de koppelingen niet");
    assert.deepEqual(await save(f.ids.admin, bestuur, null, 2), { saved: true, version: 0 });
    await f.actor(f.ids.admin);
    assert.deepEqual((await f.db.query<{ action: string }>("select action from public.discord_role_mapping_audit order by created_at,action")).rows.map(r => r.action).sort(), ["clear", "save", "save"]);
    // Geen effect op lidmaatschappen.
    await f.owner();
    assert.equal((await f.db.query("select 1 from public.organization_members where access_role_id is not null")).rows.length, 0);
  } finally {
    await f.owner();
    await f.db.close();
  }
});

test("Discordrolkoppeling: profielfilter en doelwaarde in het scherm", () => {
  assert.equal(mappableProfile({ id: "a", name: "x", base_role: "volunteer", finance_role: "none", capabilities: ["manageTickets"] }), true);
  assert.equal(mappableProfile({ id: "a", name: "x", base_role: "admin", finance_role: "none", capabilities: [] }), false);
  assert.equal(mappableProfile({ id: "a", name: "x", base_role: "board", finance_role: "approver", capabilities: [] }), false);
  assert.equal(mappableProfile({ id: "a", name: "x", base_role: "board", finance_role: "none", capabilities: ["manageIntegrations"] }), false);
  assert.equal(mappingTarget(undefined), "");
  assert.equal(mappingTarget({ role_id: "1", base_role: "none", access_role_id: null, version: 1, updated_at: "" }), "none");
  assert.equal(mappingTarget({ role_id: "1", base_role: null, access_role_id: "p", version: 1, updated_at: "" }), "profile:p");
});
