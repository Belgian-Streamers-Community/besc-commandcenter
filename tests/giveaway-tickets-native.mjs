// Gedrag van migratie 20261222180000 (winnaar meldt zich via een ticket) op een geïsoleerde localhost-fixture,
// NA tests/foundation-native-replay.mjs. Nooit tegen Cloud of een bestaande database.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

if (process.env.PGHOST !== "127.0.0.1" || process.env.PGDATABASE !== "besc_foundation_fixture") throw Error("Alleen op de lokale fixture");
const args = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "--host=127.0.0.1", "--username=postgres", "--dbname=besc_foundation_fixture"];
const sql = (q) => execFileSync("psql", args, { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const last = (q) => sql(q).split("\n").pop();
const fails = (q) => { try { sql(q); return ""; } catch (e) { return String(e.stderr ?? e); } };
const as = (uid, q) => `begin; set local role authenticated; select set_config('request.jwt.claim.sub','${uid}',true), set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims','{"is_anonymous":false}',true); ${q}; commit;`;
const digits = () => `1${String(Math.random()).slice(2, 19).padEnd(17, "0")}`;

sql("insert into public.organizations(name,slug) select 'BESC','besc' where not exists(select 1 from public.organizations where slug='besc')");
const org = sql("select id from public.organizations where slug='besc'");
const newUser = (name) => { const id = randomUUID(); sql(`insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values('${id}','${id}@example.org','{}',now())`); if (name) sql(`insert into auth.identities(user_id,provider,provider_id,identity_data) values('${id}','discord','${digits()}','{"full_name":"${name}","name":"${name.toLowerCase()}"}')`); return id; };
const staff = (role, capabilities) => { const id = newUser(); let access = "null"; if (capabilities) { const r = randomUUID(); sql(`insert into public.organization_access_roles(id,organization_id,name,capabilities,created_by) values('${r}','${org}','Proef ${r.slice(0, 8)}','{${capabilities}}','${id}')`); access = `'${r}'`; } sql(`update public.organization_members set status='active',role='${role}',access_role_id=${access} where user_id='${id}'`); return id; };
const admin = staff("admin"), helper = staff("volunteer", "manageTickets"), eventHelper = staff("volunteer", "manageTickets,manageEvents"), member = staff("member");
const winner = newUser("Winnaar"), stranger = newUser("Vreemde");
const personOf = (uid) => sql(`select id from public.community_people where account_user_id='${uid}' and deleted_at is null`);
const guild = digits(), server = sql(`insert into public.discord_bot_servers(organization_id,guild_id,name,client_id) values('${org}','${guild}','Proefserver ${guild.slice(-4)}','fixture-${guild}') returning id`);
const ticket = (uid) => sql(`insert into public.support_tickets(organization_id,client_id,guild_id,requester_discord_id,subject,link_status,channel,requester_user_id,server_id) select '${org}','fixture','${guild}',provider_id,'Ik heb gewonnen','none','web','${uid}','${server}' from auth.identities where user_id='${uid}' returning id`);
const event = randomUUID(); sql(`insert into public.events(id,organization_id,title,created_by) values('${event}','${org}','Proefevent tickets','${admin}')`);
const item = (type, quantity, codes = []) => { const id = randomUUID(); sql(as(admin, `insert into public.giveaway_items(id,organization_id,name,item_type,source,quantity,created_by) values('${id}','${org}','Prijs ${type}','${type}','purchased',${quantity},'${admin}')`)); if (codes.length) sql(as(admin, `select public.giveaway_code_operation('${org}','add','${id}',array[${codes.map((c) => `'${c}'`)}])`)); return id; };
const award = (itemId, extra = {}) => { const id = randomUUID(), all = { id, organization_id: org, item_id: itemId, created_by: admin, ...extra }; sql(as(admin, `insert into public.giveaway_awards(${Object.keys(all)}) values(${Object.values(all).map((v) => `'${v}'`)})`)); return id; };
const op = (uid, operation, t, a, confirm = false) => as(uid, `select public.giveaway_ticket_operation('${org}','${operation}','${t}','${a}',${confirm})`);
const open = (uid, t, a) => JSON.parse(last(as(uid, `select public.web_ticket_prize_open('${t}','${a}')`)));
const prizes = (uid, t) => JSON.parse(last(as(uid, `select public.web_ticket_prizes('${t}')`)));

const keys = item("game_key", 3, ["GEHEIM-0000-0001", "GEHEIM-0000-0002"]), mug = item("physical", 5);
const mine = ticket(winner), theirs = ticket(stranger), a1 = award(keys, { event_id: event }), a2 = award(mug);

// 1. Koppelen: ticketrechten én rechten op de uitreiking; de winnaar komt uit het account.
assert.match(fails(op(member, "link", mine, a1)), /giveaway_no_access/, "geen ticketrechten");
assert.match(fails(op(helper, "link", mine, a1)), /giveaway_no_access/, "geen rechten op de uitreiking");
assert.match(fails(op(winner, "link", mine, a1)), /giveaway_no_access/, "de melder kan zichzelf niet koppelen");
assert.match(fails(op(eventHelper, "link", mine, a2)), /giveaway_no_access/, "eventcrew: alleen eventprijzen");
sql(op(eventHelper, "link", mine, a1)); sql(op(admin, "link", mine, a2));
assert.equal(sql(`select status||'|'||winner_person_id from public.giveaway_awards where id='${a1}'`), `winner_known|${personOf(winner)}`);
assert.match(fails(op(admin, "link", theirs, a1)), /giveaway_ticket_linked/, "één ticket per uitreiking");

// 2. Koppeling niet rechtstreeks te wijzigen; winnaar ligt vast.
assert.match(fails(as(admin, `insert into public.giveaway_award_tickets(award_id,organization_id,ticket_id) values('${a2}','${org}','${theirs}')`)), /permission denied/);
assert.match(fails(as(admin, `update public.giveaway_award_tickets set released_at=now()`)), /permission denied/);
assert.match(fails(as(admin, `update public.giveaway_awards set winner_person_id='${personOf(stranger)}' where id='${a1}'`)), /giveaway_ticket_linked/);
assert.match(fails(as(admin, `update public.giveaway_awards set status='cancelled' where id='${a1}'`)), /giveaway_ticket_linked/);
assert.equal(last(as(member, "select count(*) from public.giveaway_award_tickets")), "0", "gewoon lid ziet geen ticketkoppelingen");
assert.equal(last(as(winner, "select count(*) from public.giveaway_award_tickets")), "0");

// 3. Vóór vrijgave ziet de winnaar zijn prijs, maar geen code. Een ander ziet niets.
assert.deepEqual(prizes(winner, mine).map((p) => [p.awardId, p.codeReady]).sort(), [[a1, false], [a2, false]].sort());
assert.deepEqual(open(winner, mine, a1), { error: "prize_unavailable" });
assert.deepEqual(prizes(stranger, mine), []); assert.deepEqual(prizes(admin, mine), []);

// 4. Vrijgeven: alleen bestuur/admin, niet voor fysieke prijzen; bericht zonder code en één DM.
assert.match(fails(op(eventHelper, "release", mine, a1)), /giveaway_no_access/);
assert.match(fails(op(admin, "release", mine, a2)), /giveaway_type_without_codes/);
assert.match(fails(op(admin, "release", theirs, a1)), /giveaway_ticket_not_linked/);
sql(op(admin, "release", mine, a1));
assert.match(fails(op(admin, "release", mine, a1)), /giveaway_code_released/);
assert.equal(sql(`select status from public.support_tickets where id='${mine}'`), "waiting_requester");
assert.equal(sql(`select string_agg(kind||':'||reason,',') from public.support_ticket_notifications where ticket_id='${mine}'`), "requester_dm:awaiting_requester");
assert.doesNotMatch(sql(`select string_agg(content,' ') from public.support_ticket_messages where ticket_id='${mine}'`), /GEHEIM/);
assert.match(fails(op(admin, "unlink", mine, a1)), /giveaway_code_released/);
assert.match(fails(as(admin, `select public.giveaway_code_operation('${org}','release','${a1}')`)), /giveaway_code_released/, "code mag niet terug in de voorraad");

// 5. Alleen de gekoppelde winnaar opent de code, ook niet via een eigen ander ticket.
for (const [uid, t] of [[stranger, mine], [stranger, theirs], [admin, mine], [helper, mine], [member, mine], [winner, theirs]]) assert.deepEqual(open(uid, t, a1), { error: "prize_unavailable" });
assert.match(fails(`begin; set local role anon; select public.web_ticket_prize_open('${mine}','${a1}'); commit;`), /permission denied/);
sql(op(admin, "withdraw", mine, a1)); assert.deepEqual(open(winner, mine, a1), { error: "prize_unavailable" }, "ingetrokken vrijgave");
sql(op(admin, "release", mine, a1));
assert.deepEqual(open(winner, mine, a1), { codes: ["GEHEIM-0000-0001"] });
const openedAt = sql(`select opened_at from public.giveaway_award_tickets where award_id='${a1}'`);
assert.deepEqual(open(winner, mine, a1), { codes: ["GEHEIM-0000-0001"] });
assert.equal(sql(`select opened_at from public.giveaway_award_tickets where award_id='${a1}'`), openedAt);
assert.equal(sql(`select status||'|'||(awarded_on is not null) from public.giveaway_awards where id='${a1}'`), "handed_over|true");
assert.equal(sql(`select status from public.support_tickets where id='${mine}'`), "in_progress");
assert.match(fails(op(admin, "withdraw", mine, a1)), /giveaway_code_opened/);
const history = sql(`select string_agg(metadata::text,' ') from public.audit_log where entity_id='${keys}'`);
assert.match(history, /ticket\.opened/); assert.equal(history.match(/ticket\.opened/g).length, 1); assert.doesNotMatch(history, /GEHEIM/);

// 6. Andere winnaar ingevuld: eerst bevestigen. Ontkoppelen laat de winnaar staan en maakt de uitreiking weer vrij.
const a3 = award(mug, { status: "winner_known", winner_person_id: personOf(stranger) });
assert.match(fails(op(admin, "link", mine, a3)), /giveaway_winner_differs/); sql(op(admin, "link", mine, a3, true));
assert.equal(sql(`select winner_person_id from public.giveaway_awards where id='${a3}'`), personOf(winner));
sql(op(admin, "unlink", mine, a3)); sql(as(admin, `update public.giveaway_awards set status='reserved',winner_person_id=null where id='${a3}'`));

// 7. Zonder genoeg codes geen vrijgave en geen halve toewijzing.
const a4 = award(keys, { quantity: 2 }); sql(op(admin, "link", theirs, a4));
assert.match(fails(op(admin, "release", theirs, a4)), /giveaway_codes_insufficient/);
assert.equal(sql(`select count(*) from private.giveaway_codes where award_id='${a4}'`), "0");
assert.equal(sql(`select released_at is null from public.giveaway_award_tickets where award_id='${a4}'`), "t");

// 8. Gesloten ticket: niet meer koppelen, wel nog je eigen code bekijken. Verwijderd ticket: koppeling weg, uitreiking blijft.
sql(`update public.support_tickets set status='closed',closed_at=now() where id='${mine}'`);
assert.match(fails(op(admin, "link", mine, a3)), /giveaway_ticket_closed/);
assert.deepEqual(open(winner, mine, a1), { codes: ["GEHEIM-0000-0001"] });
sql(`delete from public.support_tickets where id='${mine}'`);
assert.equal(sql(`select count(*) from public.giveaway_award_tickets where award_id='${a1}'`), "0");
assert.equal(sql(`select status from public.giveaway_awards where id='${a1}'`), "handed_over");
assert.deepEqual(open(winner, mine, a1), { error: "prize_unavailable" });

// 9. Twee medewerkers koppelen tegelijk: precies één lukt.
const race = award(mug), r1 = ticket(winner), r2 = ticket(stranger);
const run = (statement) => new Promise((resolve) => { const child = spawn("psql", args); let error = ""; child.stderr.on("data", (d) => error += d); child.on("close", (code) => resolve({ code, error })); child.stdin.end(statement); });
const results = await Promise.all([run(op(admin, "link", r1, race, true)), run(op(admin, "link", r2, race, true))]);
assert.deepEqual(results.map((r) => r.code === 0).sort(), [false, true]); assert.match(results.find((r) => r.code !== 0).error, /giveaway_ticket_linked/);

// 10. Een persoonsfiche definitief verwijderen blijft mogelijk, ook met een toegewezen code of een gekoppeld ticket.
sql(op(admin, "link", r1, award(mug)));
sql(`delete from public.community_people where id='${personOf(winner)}'`);
assert.equal(sql(`select status||'|'||coalesce(winner_person_id::text,'geen') from public.giveaway_awards where id='${a1}'`), "handed_over|geen");
console.log("Give-aways via tickets: alle controles geslaagd.");
