import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { f1Database, j, q } from "./helpers/f1-database.mts";

const guild = "333333333333333333", app = "444444444444444444", channel = "555555555555555555", requester = "666666666666666666";

test("Tickets zonder oude Discordwerking: tabellen weg, webtickets werken, oude Discordtickets alleen lezen", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    for (const table of ["support_ticket_deliveries", "support_ticket_idempotency", "support_ticket_rate_limits", "discord_ticket_panels", "discord_ticket_panel_revisions", "discord_ticket_intents", "discord_bot_config_deliveries"])
      assert.equal((await f.db.query<{ r: string | null }>(`select to_regclass('public.${table}')::text r`)).rows[0].r, null, table);
    for (const fn of ["public.ticket_bot_operation", "public.ticket_retry_cleanup", "public.purge_support_tickets_v1"])
      assert.equal((await f.db.query<{ r: string | null }>(`select to_regproc('${fn}')::text r`)).rows[0].r, null, fn);

    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,application_id,name,legacy_parent_channel_id)
      values(${q(f.ids.org)},${q(guild)},${q(app)},'TESTFIXTURE server',${q(channel)}) returning id`)).rows[0].id;
    // Runtimemelding: alleen nog 'report' (installatie + kanaalcatalogus).
    await f.actor(f.ids.admin, "service_role");
    const op = async (o: string, data: object) => (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_bot_operation(${q(f.ids.org)},'fixture-client',${q(guild)},${q(o)},${j(data)}) r`)).rows[0].r;
    assert.deepEqual(await op("report", { application_id: app, installed: true, runtime_version: "2.1.0", features: [], channels: [{ id: channel, name: "maak-een-ticket", type: 0 }] }), { recorded: true });
    for (const old of ["config", "intent", "intake", "claim", "revision"]) assert.deepEqual(await op(old, {}), { error: "invalid_config" }, old);
    await f.owner();
    assert.equal((await f.db.query("select 1 from public.discord_bot_channels")).rows.length, 1);

    // Botbeheer: servers en types blijven, oude paneel- en intakeacties niet.
    const staff = async (o: string, data: object) => { await f.actor(f.ids.admin);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_bot_staff_action(${q(f.ids.org)},${q(server)},${q(o)},${j(data)}) r`)).rows[0].r; };
    for (const old of ["activate", "pause", "verify", "check_channel", "panel_save", "publish", "disable", "recover"]) assert.deepEqual(await staff(old, { version: 1 }), { error: "invalid_config" }, old);
    const draft = { name: "Algemene vraag", description: "", active: true, eligibility: "everyone", parentChannelId: channel, formTitle: "Vraag", subjectQuestionId: "onderwerp", sortOrder: 0,
      embed: { title: "Vraag", description: "Vraag", color: "#fe0100", footer: "" }, questions: [{ id: "onderwerp", label: "Onderwerp", description: "", placeholder: "", kind: "short", required: true, minLength: 1, maxLength: 160 }] };
    const saved = await staff("type_save", { version: 0, draft });
    assert.equal(saved.saved, true);
    assert.equal((await staff("type_publish_web", { id: saved.id, version: 1 })).saved, true);

    // Webticket behandelen: DM bij wacht op melder en sluiten.
    await f.owner();
    const ticket = (await f.db.query<{ id: string }>(`insert into public.support_tickets(organization_id,guild_id,requester_discord_id,subject,link_status,channel,requester_user_id,server_id,web_request_id)
      values(${q(f.ids.org)},${q(guild)},${q(requester)},'TESTFIXTURE web','none','web',${q(f.ids.member)},${q(server)},${q(randomUUID())}) returning id`)).rows[0].id;
    const act = async (user: string, t: string, version: number, action: string, data: object) => { await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.ticket_staff_action(${q(f.ids.org)},${q(t)},${version},${q(action)},${j(data)}) r`)).rows[0].r; };
    await assert.rejects(act(f.ids.member, ticket, 1, "internal", { content: "x" }), /ticket_forbidden/, "crew zonder ticketrechten");
    assert.equal((await act(f.ids.chair, ticket, 1, "reply", { content: "Kan je meer info geven?", await_requester: "true" })).version, 2);
    assert.deepEqual(await act(f.ids.chair, ticket, 2, "recover", {}), { error: "invalid_action" });
    assert.equal((await act(f.ids.chair, ticket, 2, "status", { status: "closed" })).version, 3);
    assert.deepEqual(await act(f.ids.chair, ticket, 3, "reply", { content: "nog iets" }), { error: "ticket_closed" });
    await f.owner();
    assert.deepEqual((await f.db.query<{ reason: string }>(`select reason from public.support_ticket_notifications where ticket_id=${q(ticket)} and kind='requester_dm' order by sequence`)).rows.map(r => r.reason), ["awaiting_requester", "closed"]);
    // Het team leest de meldingen (RLS); een crewlid zonder ticketrechten niet.
    await f.actor(f.ids.chair);
    assert.equal((await f.db.query(`select 1 from public.support_ticket_notifications where ticket_id=${q(ticket)} and kind='requester_dm'`)).rows.length, 2);
    await f.actor(f.ids.member);
    assert.equal((await f.db.query(`select 1 from public.support_ticket_notifications where ticket_id=${q(ticket)}`)).rows.length, 0);
    await f.owner();

    // Oud Discordticket: alleen lezen.
    const legacy = (await f.db.query<{ id: string }>(`insert into public.support_tickets(organization_id,client_id,guild_id,requester_discord_id,subject,parent_channel_id,link_status,channel)
      values(${q(f.ids.org)},'fixture-client',${q(guild)},${q(requester)},'TESTFIXTURE oud','${channel}','linked','discord') returning id`)).rows[0].id;
    assert.deepEqual(await act(f.ids.chair, legacy, 1, "reply", { content: "x" }), { error: "legacy_read_only" });

    // Bewaartermijn: gesloten tickets na purge_at verdwijnen met berichten en meldingen.
    await f.owner();
    await f.db.exec(`update public.support_tickets set closed_at=now()-interval '181 days' where id=${q(ticket)}`);
    assert.equal((await f.db.query<{ n: number }>("select public.purge_support_tickets() n")).rows[0].n, 1);
    assert.equal((await f.db.query(`select 1 from public.support_ticket_messages where ticket_id=${q(ticket)}`)).rows.length, 0);
    assert.equal((await f.db.query(`select 1 from public.support_tickets where id=${q(legacy)}`)).rows.length, 1, "open oud ticket blijft");
  } finally {
    await f.owner();
    await f.db.close();
  }
});
