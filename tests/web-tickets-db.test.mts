import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { f1Database, j, q } from "./helpers/f1-database.mts";

const guild = "333333333333333333", notice = "444444444444444444", parent = "555555555555555555";
const requesterDiscord = "666666666666666666", spoofedDiscord = "777777777777777777";

test("webtickets: indienen met Discord, eigen tickets, staff-antwoord en DM-meldingen", async () => {
  const f = await f1Database();
  const requester = randomUUID(), stranger = randomUUID();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id,intake_active)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client',true) returning id`)).rows[0].id;
    await f.db.exec(`insert into public.discord_bot_channels(organization_id,server_id,channel_id,name,channel_type,permissions_ok) values(${q(f.ids.org)},${q(server)},${q(notice)},'ticketmeldingen',0,true)`);
    const payload = { name: "Algemene vraag", description: "Stel je vraag", active: true, eligibility: "everyone", parentChannelId: parent, formTitle: "Vraag",
      subjectQuestionId: "onderwerp", sortOrder: 0, embed: {}, questions: [
        { id: "onderwerp", label: "Onderwerp", description: "", placeholder: "", kind: "short", required: true, minLength: 1, maxLength: 160 },
        { id: "soort", label: "Soort", description: "", placeholder: "", kind: "single", required: false, options: [{ value: "stream", label: "Stream" }, { value: "event", label: "Event" }], maxValues: 1 }] };
    const type = (await f.db.query<{ id: string }>(`insert into public.discord_ticket_types(organization_id,server_id,draft,version,active) values(${q(f.ids.org)},${q(server)},${j(payload)},1,true) returning id`)).rows[0].id;
    const revision = (await f.db.query<{ id: string }>(`insert into public.discord_ticket_type_revisions(organization_id,server_id,type_id,version,payload) values(${q(f.ids.org)},${q(server)},${q(type)},1,${j(payload)}) returning id`)).rows[0].id;
    // Twee gebruikers zonder lidmaatschap; de melder heeft een echte Discord-login, de vreemde niet.
    await f.db.exec(`insert into auth.users(id,email) values(${q(requester)},'melder@fixture.invalid'),(${q(stranger)},'vreemd@fixture.invalid');
      insert into auth.identities(user_id,provider,provider_id,identity_data) values(${q(requester)},'discord',${q(requesterDiscord)},jsonb_build_object('sub',${q(requesterDiscord)}));
      update public.profiles set discord_user_id=${q(spoofedDiscord)} where id=${q(stranger)};`);

    const rpc = async <T,>(sql: string) => (await f.db.query<{ v: T }>(`select ${sql} v`)).rows[0].v;
    // Niet aangemeld: geen toegang.
    await f.db.exec("set role anon");
    await assert.rejects(f.db.query("select public.web_ticket_types()"), /permission denied/);
    await f.owner();

    // Zonder echte Discord-login (zelf ingevuld profielveld telt niet): geweigerd.
    await f.actor(stranger);
    assert.equal((await rpc<{ discordLinked: boolean }>("public.web_ticket_list()")).discordLinked, false);
    assert.deepEqual(await rpc(`public.web_ticket_create(${q(revision)},${j({ onderwerp: "Hallo" })},null,${q(randomUUID())})`), { error: "discord_required" });

    await f.actor(requester);
    const types = await rpc<{ revisionId: string; name: string }[]>("public.web_ticket_types()");
    assert.deepEqual(types.map(t => [t.revisionId, t.name]), [[revision, "Algemene vraag"]]);
    assert.deepEqual(await rpc(`public.web_ticket_create(${q(revision)},${j({ onderwerp: "" })},null,${q(randomUUID())})`), { error: "invalid_answers" });
    const request = randomUUID();
    const created = await rpc<{ ticketId: string }>(`public.web_ticket_create(${q(revision)},${j({ onderwerp: "Mijn stream crasht", soort: ["stream"] })},'OBS valt uit na 10 minuten.',${q(request)})`);
    assert.ok(created.ticketId);
    assert.deepEqual(await rpc(`public.web_ticket_create(${q(revision)},${j({ onderwerp: "Mijn stream crasht" })},null,${q(request)})`), { ticketId: created.ticketId }, "zelfde verzoek = zelfde ticket");
    // Een lid kan het ticket van de melder niet lezen via de webfuncties.
    await f.actor(f.ids.member);
    assert.deepEqual(await rpc(`public.web_ticket_get(${q(created.ticketId)})`), { error: "ticket_unavailable" });
    assert.deepEqual(await rpc(`public.web_ticket_reply(${q(created.ticketId)},'hack',${q(randomUUID())})`), { error: "ticket_unavailable" });

    await f.owner();
    const ticket = (await f.db.query<{ channel: string; link_status: string; requester_discord_id: string; subject: string; version: number; guild_id: string }>(`select * from public.support_tickets where id=${q(created.ticketId)}`)).rows[0];
    assert.deepEqual([ticket.channel, ticket.link_status, ticket.requester_discord_id, ticket.subject, ticket.guild_id], ["web", "none", requesterDiscord, "Mijn stream crasht", guild]);
    assert.equal((await f.db.query("select 1 from public.support_ticket_deliveries")).rows.length, 0, "geen Discord-thread of -bericht");
    assert.equal((await f.db.query("select 1 from public.support_ticket_notifications")).rows.length, 0, "zonder staff-kanaal geen melding");

    // Staff-kanaal instellen door een beheerder; volgende melderbericht geeft een staff-melding.
    await f.actor(f.ids.admin);
    assert.deepEqual(await rpc(`public.set_ticket_notice_channel(${q(f.ids.org)},${q(server)},'888888888888888888')`), { error: "channel_unknown" });
    assert.deepEqual(await rpc(`public.set_ticket_notice_channel(${q(f.ids.org)},${q(server)},${q(notice)})`), { ok: true });

    // Medewerker antwoordt en vraagt reactie: status wacht op melder + DM naar de echte Discord-ID.
    const reply = await rpc<{ version: number }>(`public.ticket_staff_action(${q(f.ids.org)},${q(created.ticketId)},${ticket.version},'reply',${j({ content: "Welke OBS-versie gebruik je?", await_requester: "true" })})`);
    await rpc(`public.ticket_staff_action(${q(f.ids.org)},${q(created.ticketId)},${reply.version},'internal',${j({ content: "Vermoedelijk plugin" })})`);
    await f.owner();
    let notes = (await f.db.query<{ kind: string; reason: string; recipient_discord_id: string | null; channel_id: string | null }>("select kind,reason,recipient_discord_id,channel_id from public.support_ticket_notifications order by sequence")).rows;
    assert.deepEqual(notes, [{ kind: "requester_dm", reason: "awaiting_requester", recipient_discord_id: requesterDiscord, channel_id: null }]);

    // Melder ziet het antwoord, niet de interne notitie en niet wie antwoordde.
    await f.actor(requester);
    const detail = await rpc<{ status: string; messages: { from: string; content: string }[]; intake: { label: string; value: string }[] }>(`public.web_ticket_get(${q(created.ticketId)})`);
    assert.equal(detail.status, "waiting_requester");
    assert.deepEqual(detail.messages.map(m => [m.from, m.content]), [["requester", "OBS valt uit na 10 minuten."], ["team", "Welke OBS-versie gebruik je?"]]);
    assert.deepEqual(detail.intake, [{ label: "Onderwerp", value: "Mijn stream crasht" }, { label: "Soort", value: "Stream" }]);
    assert.doesNotMatch(JSON.stringify(detail), /Vermoedelijk plugin|fixture\.invalid/);
    const answered = await rpc<{ messageId: string }>(`public.web_ticket_reply(${q(created.ticketId)},'Versie 31.0',${q(randomUUID())})`);
    assert.ok(answered.messageId);
    assert.equal((await rpc<{ tickets: { status: string }[] }>("public.web_ticket_list()")).tickets[0].status, "in_progress");

    // Afsluiten: DM "afgesloten"; daarna kan de melder niet meer antwoorden.
    await f.owner();
    const version = (await f.db.query<{ version: number }>(`select version from public.support_tickets where id=${q(created.ticketId)}`)).rows[0].version;
    await f.actor(f.ids.admin);
    await rpc(`public.ticket_staff_action(${q(f.ids.org)},${q(created.ticketId)},${version},'status',${j({ status: "closed" })})`);
    await f.actor(requester);
    assert.deepEqual(await rpc(`public.web_ticket_reply(${q(created.ticketId)},'nog iets',${q(randomUUID())})`), { error: "ticket_closed" });
    await f.owner();
    notes = (await f.db.query<{ kind: string; reason: string; recipient_discord_id: string | null; channel_id: string | null }>("select kind,reason,recipient_discord_id,channel_id from public.support_ticket_notifications order by sequence")).rows;
    assert.deepEqual(notes.map(n => `${n.kind}:${n.reason}`), ["requester_dm:awaiting_requester", "staff_notice:requester_reply", "requester_dm:closed"]);
    assert.equal(notes[1].channel_id, notice);
    assert.equal((await f.db.query(`select 1 from public.support_tickets where id=${q(created.ticketId)} and purge_at is not null`)).rows.length, 1, "bewaartermijn gezet");

    // Bot: ophalen, bevestigen, definitieve DM-weigering; alleen service_role.
    await f.actor(f.ids.admin);
    await assert.rejects(f.db.query(`select public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'claim','{}')`), /permission denied/);
    await f.actor(f.ids.admin, "service_role");
    assert.deepEqual(await rpc(`public.ticket_notification_operation(${q(f.ids.org)},'999999999999999999','claim',${j({ worker_id: "worker-0001" })})`), { notifications: [] }, "andere guild ziet niets");
    const claimed = await rpc<{ notifications: { id: string; leaseToken: string; kind: string }[] }>(`public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'claim',${j({ worker_id: "worker-0001" })})`);
    assert.equal(claimed.notifications.length, 3);
    const [first, second, third] = claimed.notifications;
    assert.deepEqual(await rpc(`public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'complete',${j({ worker_id: "worker-0002", lease_token: first.leaseToken, notification_id: first.id })})`), { error: "lease_conflict" });
    await rpc(`public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'complete',${j({ worker_id: "worker-0001", lease_token: first.leaseToken, notification_id: first.id })})`);
    await rpc(`public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'fail',${j({ worker_id: "worker-0001", lease_token: second.leaseToken, notification_id: second.id, error_code: "discord_unavailable", permanent: false })})`);
    await rpc(`public.ticket_notification_operation(${q(f.ids.org)},${q(guild)},'fail',${j({ worker_id: "worker-0001", lease_token: third.leaseToken, notification_id: third.id, error_code: "dm_closed", permanent: true })})`);
    await f.owner();
    assert.deepEqual((await f.db.query<{ state: string }>("select state from public.support_ticket_notifications order by sequence")).rows.map(r => r.state), ["delivered", "pending", "failed"]);
  } finally {
    await f.db.close();
  }
});

test("webtickets: tickettype publiceren op webformulier zonder Discordpaneel", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const server = (await f.db.query<{ id: string }>(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id)
      values(${q(f.ids.org)},${q(guild)},'TESTFIXTURE server','fixture-client') returning id`)).rows[0].id;
    const draft = { name: "Melding of probleem", description: "Meld gedrag of een technisch probleem", active: true, eligibility: "everyone", parentChannelId: parent,
      formTitle: "Melding", subjectQuestionId: "onderwerp", sortOrder: 3, embed: { color: "#fe0100", title: "Melding", footer: "", description: "Melding" }, questions: [
        { id: "onderwerp", label: "Onderwerp", description: "", placeholder: "", kind: "short", required: true, minLength: 1, maxLength: 160 }] };
    const staff = async (user: string, op: string, data: object) => {
      await f.actor(user);
      return (await f.db.query<{ r: Record<string, unknown> }>(`select public.discord_bot_staff_action(${q(f.ids.org)},${q(server)},${q(op)},${j(data)}) r`)).rows[0].r;
    };
    const saved = await staff(f.ids.admin, "type_save", { version: 0, draft });
    assert.equal(saved.saved, true);
    const type = String(saved.id);
    await f.actor(f.ids.member);
    assert.deepEqual(await f.db.query("select public.web_ticket_types() v").then(r => r.rows[0]), { v: [] }, "concept is nog niet zichtbaar");
    // Gewone leden mogen niet publiceren.
    await assert.rejects(staff(f.ids.member, "type_publish_web", { id: type, version: 1 }), /discord_bot_forbidden/);
    assert.deepEqual(await staff(f.ids.admin, "type_publish_web", { id: type, version: 9 }), { error: "version_conflict" });
    const published = await staff(f.ids.admin, "type_publish_web", { id: type, version: 1 });
    assert.equal(published.saved, true);
    // Nogmaals publiceren van dezelfde versie maakt geen tweede revisie.
    assert.equal((await staff(f.ids.admin, "type_publish_web", { id: type, version: 1 })).revisionId, published.revisionId);
    await f.actor(f.ids.member);
    const types = (await f.db.query<{ v: { revisionId: string; name: string }[] }>("select public.web_ticket_types() v")).rows[0].v;
    assert.deepEqual(types.map(t => [t.revisionId, t.name]), [[published.revisionId, "Melding of probleem"]]);
    await f.owner();
    assert.equal((await f.db.query("select 1 from public.discord_bot_config_deliveries")).rows.length, 0, "geen Discordlevering");
    assert.equal((await f.db.query("select 1 from public.discord_bot_config_audit where action='type_publish_web'")).rows.length, 2);
    // Uitgeschakelde en gearchiveerde types kunnen niet gepubliceerd worden.
    const off = await staff(f.ids.admin, "type_save", { id: type, version: 1, draft: { ...draft, active: false } });
    assert.equal(off.saved, true);
    assert.deepEqual(await staff(f.ids.admin, "type_publish_web", { id: type, version: 2 }), { error: "invalid_config" });
    await f.actor(f.ids.member);
    assert.deepEqual((await f.db.query("select public.web_ticket_types() v")).rows[0], { v: [] }, "uitgeschakeld type verdwijnt van het webformulier");
  } finally {
    await f.owner();
    await f.db.close();
  }
});
