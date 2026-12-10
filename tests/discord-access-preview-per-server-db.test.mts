import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { f1Database, q } from "./helpers/f1-database.mts";
import type { AccessPreviewRow } from "../src/lib/discord-role-mappings.ts";

const oldGuild = "333333333333333331", realGuild = "333333333333333332", crewRole = "444444444444444451", linked = "666666666666666671";

test("Voorvertoning per Discordserver: testserver en echte server los van elkaar", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const ids = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id,created_at) values
      (${q(f.ids.org)},${q(oldGuild)},'TESTFIXTURE testserver','oud','2026-10-01'),(${q(f.ids.org)},${q(realGuild)},'TESTFIXTURE echte server','nieuw','2026-12-10') returning id`)).rows.map(r => r.id);
    const [testServer, realServer] = ids;
    await f.db.exec(`insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position) values (${q(f.ids.org)},${q(realServer)},${q(crewRole)},'CREW',5);
      insert into public.discord_role_mappings(organization_id,server_id,role_id,base_role,updated_by) values (${q(f.ids.org)},${q(realServer)},${q(crewRole)},'member',${q(f.ids.admin)});
      insert into auth.identities(user_id,provider,provider_id,identity_data) values(${q(f.ids.volunteer)},'discord',${q(linked)},jsonb_build_object('sub',${q(linked)}));
      insert into public.discord_members(organization_id,server_id,discord_user_id,username,role_ids) values(${q(f.ids.org)},${q(realServer)},${q(linked)},'lid',array[${q(crewRole)}]);`);
    await f.actor(f.ids.admin);
    const preview = async (server?: string | null) => (await f.db.query<{ v: AccessPreviewRow[] }>(
      `select public.discord_access_preview(${q(f.ids.org)}${server === undefined ? "" : server === null ? ",null" : "," + q(server)}) v`)).rows[0].v;
    const of = (rows: AccessPreviewRow[]) => rows.find(r => r.userId === f.ids.volunteer)!;
    // Zonder server: oudste server (ongewijzigd gedrag) → het lid is daar niet gezien.
    assert.equal(of(await preview()).derived, "not_seen");
    assert.equal(of(await preview(null)).derived, "not_seen");
    assert.equal(of(await preview(testServer)).derived, "not_seen");
    // Met de echte server: koppeling CREW → Crew.
    const real = of(await preview(realServer));
    assert.equal(real.derived, "member"); assert.equal(real.sourceRole, "CREW");
    // Onbekende of andermans server: lege lijst, geen fout.
    assert.deepEqual(await preview(randomUUID()), []);
    // Alleen admins.
    await f.actor(f.ids.chair);
    await assert.rejects(f.db.query(`select public.discord_access_preview(${q(f.ids.org)},${q(realServer)})`), /role_mapping_forbidden/);
  } finally { await f.db.close(); }
});
