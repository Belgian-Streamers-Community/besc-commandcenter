// Gedrag van migraties 20261222160000/160100 (give-aways) op een geïsoleerde localhost-fixture,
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
const q = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

sql("insert into public.organizations(name,slug) select 'BESC','besc' where not exists(select 1 from public.organizations where slug='besc')");
const org = sql("select id from public.organizations where slug='besc'");
const user = (role, status = "active") => { const id = randomUUID(); sql(`insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values('${id}','${id}@example.org','{}',now()); update public.organization_members set status='${status}',role='${role}' where user_id='${id}'`); return id; };
const admin = user("admin"), member = user("member"), outsider = user("member", "pending"), eventCrew = user("member");
const accessRole = randomUUID();
sql(`insert into public.organization_access_roles(id,organization_id,name,capabilities,created_by) values('${accessRole}','${org}','Proef eventcrew ${accessRole.slice(0, 8)}','{manageEvents}','${admin}'); update public.organization_members set access_role_id='${accessRole}' where user_id='${eventCrew}'`);
const make = (table, columns) => { const id = randomUUID(); const all = { id, organization_id: org, created_by: admin, ...columns }; sql(`insert into public.${table}(${Object.keys(all).join(",")}) values(${Object.values(all).map((v) => `'${v}'`).join(",")})`); return id; };
const sponsor = make("partners", { name: "Proefsponsor", partner_type: "sponsor", status: "active" });
const winner = make("community_people", { display_name: "Winnaar", person_type: "website_visitor", status: "active" });
const other = make("community_people", { display_name: "Andere winnaar", person_type: "website_visitor", status: "active" });
const machine = make("community_people", { display_name: "Functioneel", person_type: "functional_account", status: "active" });
const event = make("events", { title: "Proefevent" }), campaign = make("campaigns", { title: "Proefcampagne" });

const item = (values, uid = admin) => { const id = randomUUID(); const statement = as(uid, `select public.save_dossier_bundle('${org}',${q({ kind: "giveaway", root: { id, new: true, base: null, values }, parts: [] })})`); return { id, statement }; };
const create = (values) => { const made = item(values); sql(made.statement); return made.id; };
const award = (kind, root, values, uid = admin) => {
  const table = { giveaway: "giveaway_items", event: "events", campaign: "campaigns" }[kind], id = randomUUID();
  const base = JSON.parse(sql(`select to_jsonb(t) from public.${table} t where id='${root}'`));
  return { id, statement: as(uid, `select public.save_dossier_bundle('${org}',${q({ kind, root: { id: root, new: false, base, values: {} }, parts: [{ collection: "giveaway_awards", id, new: true, base: null, values }] })})`) };
};
const stock = (id) => last(as(member, `select allocated||'|'||delivered||'|'||codes_total||'|'||codes_free from public.giveaway_stock('${org}') where item_id='${id}'`));
const codes = (uid, operation, id, list) => as(uid, `select public.giveaway_code_operation('${org}','${operation}','${id}'${list ? `,array[${list.map((c) => `'${c}'`).join(",")}]` : ""})`);

// 1. Herkomst: sponsor verplicht; velden van de andere herkomst worden leeggemaakt.
assert.match(fails(item({ name: "Zonder sponsor", source: "sponsor" }).statement), /giveaway_sponsor_required/);
const bought = create({ name: "Muismat", source: "purchased", quantity: 5, unit_cost: 12.5, sponsor_partner_id: sponsor });
assert.equal(sql(`select coalesce(sponsor_partner_id::text,'geen') from public.giveaway_items where id='${bought}'`), "geen");
assert.match(fails(item({ name: "Fout", source: "sponsor", sponsor_partner_id: sponsor, holder_person_id: machine }).statement), /functional_account_not_a_person/);

// 2. Rechten: een gewoon lid leest maar beheert niets; een niet-actief account ziet niets.
assert.match(fails(item({ name: "Lid", source: "purchased" }, member).statement), /dossier_no_access/);
assert.match(fails(as(member, `insert into public.giveaway_items(organization_id,name,source,created_by) values('${org}','Direct','purchased','${member}')`)), /row-level security/);
assert.equal(last(as(member, `select count(*) from public.giveaway_items where id='${bought}'`)), "1");
assert.equal(last(as(outsider, "select count(*) from public.giveaway_items")), "0");
assert.match(fails(as(outsider, `select * from public.giveaway_stock('${org}')`)), /giveaway_no_access/);
assert.match(fails(`begin; set local role anon; select * from public.giveaway_stock('${org}'); commit;`), /permission denied/);

// 3. Voorraad en uitreikingen via item, event en campagne.
const keys = create({ name: "Steam-key", item_type: "game_key", platform: "Steam", source: "sponsor", sponsor_partner_id: sponsor, quantity: 3, unit_cost: 29.99 });
const viaEvent = award("event", event, { item_id: keys, quantity: 1 }, eventCrew); sql(viaEvent.statement);
assert.equal(sql(`select event_id from public.giveaway_awards where id='${viaEvent.id}'`), event);
assert.match(fails(award("campaign", campaign, { item_id: keys, quantity: 1 }, eventCrew).statement), /dossier_no_access|dossier_unavailable/, "eventcrew beheert geen campagne");
assert.match(fails(award("giveaway", keys, { quantity: 1 }, eventCrew).statement), /dossier_no_access|dossier_unavailable/, "eventcrew beheert de voorraad niet");
const viaCampaign = award("campaign", campaign, { item_id: keys, quantity: 1 }); sql(viaCampaign.statement);
assert.match(fails(award("giveaway", keys, { quantity: 2 }).statement), /giveaway_out_of_stock/);
assert.match(fails(award("giveaway", keys, { quantity: 1, event_id: event, campaign_id: campaign }).statement), /giveaway_awards_one_activity/);
assert.match(fails(award("giveaway", keys, { quantity: 1, status: "handed_over" }).statement), /giveaway_winner_required/);
assert.equal(stock(keys), "2|0|0|0");
assert.match(fails(as(admin, `update public.giveaway_items set quantity=1 where id='${keys}'`)), /giveaway_quantity_below_awards/);

// 4. Verwacht: wel reserveren, nog niet uitreiken. Uitdelen zonder winnaar kan en vult de datum in.
const expected = create({ name: "Hoodies onderweg", source: "purchased", status: "expected", quantity: 10 });
sql(award("giveaway", expected, { quantity: 2 }).statement);
assert.match(fails(award("giveaway", expected, { quantity: 1, status: "distributed" }).statement), /giveaway_not_received/);
const loose = award("giveaway", bought, { quantity: 4, status: "distributed", event_id: event }); sql(loose.statement);
assert.equal(sql(`select awarded_on=(now() at time zone 'Europe/Brussels')::date from public.giveaway_awards where id='${loose.id}'`), "t");
assert.match(fails(as(admin, `update public.giveaway_items set status='archived' where id='${expected}'`)), /giveaway_open_awards/);
assert.match(fails(as(admin, `update public.giveaway_items set deleted_at=now() where id='${bought}'`)), /giveaway_item_in_use/);

// 5. Codes: rechtstreeks voor niemand leesbaar; alleen bestuur/admin via de functie.
for (const uid of [admin, member, eventCrew]) assert.match(fails(as(uid, "select code from private.giveaway_codes")), /permission denied/);
assert.match(fails("begin; set local role service_role; select code from private.giveaway_codes; commit;"), /permission denied/);
for (const uid of [member, eventCrew, outsider]) for (const op of ["list", "add", "reveal"]) assert.match(fails(codes(uid, op, keys, ["AAAA-BBBB-CCCC"])), /giveaway_no_access/);
assert.match(fails(codes(admin, "add", bought, ["AAAA-BBBB-CCCC"])), /giveaway_type_without_codes/);
sql(codes(admin, "add", keys, ["AAAA-BBBB-0001", " AAAA-BBBB-0002 ", "", "AAAA-BBBB-0002"]));
assert.equal(stock(keys), "2|0|2|2", "spaties, lege regels en dubbels genegeerd");
assert.match(fails(codes(admin, "add", keys, ["AAAA-BBBB-0001"])), /giveaway_codes_duplicate/);
assert.match(fails(codes(admin, "add", keys, ["KEY-3", "KEY-4"])), /giveaway_codes_exceed_quantity/);
const listed = last(codes(admin, "list", keys));
assert.doesNotMatch(listed, /AAAA/); assert.match(listed, /0001/);

// 6. Tonen kan pas met een winnaar; elke keer dezelfde code; daarna ligt de uitreiking vast.
assert.match(fails(codes(admin, "reveal", viaEvent.id)), /giveaway_winner_required/);
sql(as(eventCrew, `update public.giveaway_awards set status='winner_known',winner_person_id='${winner}' where id='${viaEvent.id}'`));
const shown = JSON.parse(last(codes(admin, "reveal", viaEvent.id)));
assert.deepEqual(shown.codes, ["AAAA-BBBB-0001"]);
assert.deepEqual(JSON.parse(last(codes(admin, "reveal", viaEvent.id))).codes, shown.codes);
assert.equal(stock(keys), "2|0|2|1");
for (const change of [`winner_person_id='${other}'`, "status='cancelled'", "status='reserved'"]) assert.match(fails(as(admin, `update public.giveaway_awards set ${change} where id='${viaEvent.id}'`)), /giveaway_codes_assigned/);
assert.match(fails(as(admin, `delete from public.giveaway_awards where id='${viaEvent.id}'`)), /giveaway_codes_assigned/);
sql(as(admin, `update public.giveaway_awards set status='shipped' where id='${viaEvent.id}'`));
assert.equal(stock(keys), "2|1|2|1");
sql(codes(admin, "release", viaEvent.id));
sql(as(admin, `update public.giveaway_awards set winner_person_id='${other}' where id='${viaEvent.id}'`));
sql(as(admin, `update public.giveaway_awards set status='winner_known',winner_person_id='${winner}',quantity=2 where id='${viaCampaign.id}'`));
sql(codes(admin, "reveal", viaEvent.id));
assert.match(fails(codes(admin, "reveal", viaCampaign.id)), /giveaway_codes_insufficient/, "geen gedeeltelijke toewijzing");
assert.equal(stock(keys), "3|1|2|1");

// 7. Historiek bevat de handeling, nooit de code.
const history = sql(`select coalesce(string_agg(metadata::text||coalesce(entity_label,''),' '),'') from public.audit_log where entity_id='${keys}'`);
assert.match(history, /codes\.reveal/); assert.match(history, /codes\.add/); assert.doesNotMatch(history, /AAAA|0001|0002/);

// 8. Twee gelijktijdige reservaties kunnen samen de voorraad niet overschrijden.
const scarce = create({ name: "Laatste stuk", source: "purchased", quantity: 1 });
const run = (statement) => new Promise((resolve) => { const child = spawn("psql", args); let error = ""; child.stderr.on("data", (d) => error += d); child.on("close", (code) => resolve({ code, error })); child.stdin.end(statement); });
const slow = () => as(admin, `insert into public.giveaway_awards(organization_id,item_id,created_by) values('${org}','${scarce}','${admin}'); select pg_sleep(0.6)`);
const results = await Promise.all([run(slow()), run(slow())]);
assert.deepEqual(results.map((r) => r.code === 0).sort(), [false, true]);
assert.match(results.find((r) => r.code !== 0).error, /giveaway_out_of_stock/);
assert.equal(stock(scarce), "1|0|0|0");
console.log("Give-aways: alle controles geslaagd.");
