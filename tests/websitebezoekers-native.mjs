// Gedrag van migratie 20261220140000_websitebezoekers op een geïsoleerde localhost-fixture,
// NA tests/foundation-native-replay.mjs. Nooit tegen Cloud of een bestaande database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

if (process.env.PGHOST !== "127.0.0.1" || process.env.PGDATABASE !== "besc_foundation_fixture") throw Error("Alleen op de lokale fixture");
const args = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "--host=127.0.0.1", "--username=postgres", "--dbname=besc_foundation_fixture"];
const sql = (q) => execFileSync("psql", args, { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const fails = (q) => { try { sql(q); return null; } catch (e) { return String(e.stderr ?? e); } };
const as = (uid, q) => `begin; set local role authenticated; select set_config('request.jwt.claim.sub','${uid}',true), set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims','{"is_anonymous":false}',true); ${q}; commit;`;

sql("insert into public.organizations(name,slug) select 'BESC','besc' where not exists(select 1 from public.organizations where slug='besc')");
const org = sql("select id from public.organizations where slug='besc'");
const newUser = (meta = {}) => { const id = randomUUID(); sql(`insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) values('${id}','${id}@example.org','${JSON.stringify(meta)}',now())`); return id; };
const discord = (uid, data) => sql(`insert into auth.identities(user_id,provider,provider_id,identity_data) values('${uid}','discord','1${String(Math.random()).slice(2, 19).padEnd(17, "0")}','${JSON.stringify(data).replaceAll("'", "''")}')`);
const people = (uid) => sql(`select coalesce(json_agg(json_build_object('type',person_type,'name',display_name,'handle',discord_handle,'status',status)),'[]') from public.community_people where account_user_id='${uid}' and deleted_at is null`);

// 1. Nieuwe Discord-login → precies één bezoekersfiche, plus het bestaande wachtende lidmaatschap zonder aanvraag.
const a = newUser();
discord(a, { name: "speler_een", full_name: "Speler Eén" });
assert.deepEqual(JSON.parse(people(a)), [{ type: "website_visitor", name: "Speler Eén", handle: "speler_een", status: "active" }]);
assert.equal(sql(`select status||'|'||coalesce(access_requested_at::text,'geen') from public.organization_members where user_id='${a}'`), "pending|geen");

// 2. Een tweede identiteit maakt geen tweede fiche.
discord(a, { name: "speler_een" });
assert.equal(JSON.parse(people(a)).length, 1);

// 3. Actief lid krijgt geen bezoekersfiche.
const b = newUser();
sql(`update public.organization_members set status='active' where user_id='${b}'`);
discord(b, { name: "crewlid" });
assert.equal(JSON.parse(people(b)).filter((p) => p.type === "website_visitor").length, 0, "actief lid: geen bezoekersfiche");

// 4. Andere providers maken niets aan; korte of lege namen krijgen een veilige standaardnaam.
const c = newUser();
sql(`insert into auth.identities(user_id,provider,provider_id,identity_data) values('${c}','twitch','123','{}')`);
assert.equal(JSON.parse(people(c)).length, 0);
discord(c, { name: "x" });
assert.equal(JSON.parse(people(c))[0].name, "Discordgebruiker");

// 5. Toegang aanvragen: alleen het eigen wachtende lidmaatschap; herhalen verandert het tijdstip niet.
assert.equal(sql(as(a, "select public.cc_access_request()")).split("\n").pop(), "t");
const first = sql(`select access_requested_at from public.organization_members where user_id='${a}'`);
assert.notEqual(first, "");
sql(as(a, "select public.cc_access_request()"));
assert.equal(sql(`select access_requested_at from public.organization_members where user_id='${a}'`), first);
assert.equal(sql(`select count(*) from public.organization_members where access_requested_at is not null and user_id<>'${a}' and user_id in ('${b}','${c}')`), "0");
assert.equal(sql(as(b, "select public.cc_access_request()")).split("\n").pop(), "f", "actief lid heeft niets aan te vragen");

// 6. Niet aanroepbaar zonder login; de hulpfunctie is niet publiek.
assert.match(fails("begin; set local role anon; select public.cc_access_request(); commit;") ?? "", /permission denied/);
assert.match(fails(as(a, `select private.ensure_website_visitor('${a}')`)) ?? "", /permission denied/);

// 7. Een bezoekersfiche geeft geen CC-lidmaatschap of rol.
assert.equal(sql(`select count(*) from public.organization_members where user_id='${a}' and status='active'`), "0");
assert.equal(sql(`select count(*) from public.community_people where organization_id<>'${org}' and account_user_id='${a}'`), "0");

// 8. Mijn Bucks (migratie 20261220170000): alleen het eigen account, zonder lidmaatschap, alleen lezen.
sql(`insert into public.reward_accounts(organization_id,user_id,xp,bucks,reserved) values('${org}','${a}',120,40,10),('${org}','${c}',999,999,0)`);
sql(`insert into public.reward_ledger(organization_id,user_id,actor_id,kind,xp_delta,bucks_delta,reason) values('${org}','${a}','${a}','activity',5,1,'Chatactiviteit'),('${org}','${c}','${c}','manual',0,999,'Ander account')`);
const mine = JSON.parse(sql(as(a, "select public.website_bucks_me(0)")).split("\n").filter(Boolean).pop());
assert.equal(mine.bucks, 40); assert.equal(mine.available, 30); assert.equal(mine.discord_linked, true);
assert.deepEqual(mine.ledger.map((l) => l.reason), ["Chatactiviteit"]);
assert(!JSON.stringify(mine).includes("Ander account"));
const none = JSON.parse(sql(as(b, "select public.website_bucks_me(0)")).split("\n").filter(Boolean).pop());
assert.equal(none.bucks, 0); assert.deepEqual(none.ledger, []);
assert.match(fails(as(a, "select public.website_bucks_me(-1)")) ?? "", /invalid_offset/);
assert.match(fails("begin; set local role anon; select public.website_bucks_me(0); commit;") ?? "", /permission denied/);

// 9. Publieke creatorlijst (migratie 20261220200000): soort 'creator' toegelaten; zonder toelating niets zichtbaar.
const site = sql(`insert into public.publication_sites(organization_id,host,key_sha256,created_by) select '${org}','website-dev.belgianstreamerscommunity.be',repeat('a',64),'${a}' where not exists(select 1 from public.publication_sites where host='website-dev.belgianstreamerscommunity.be'); select id from public.publication_sites where host='website-dev.belgianstreamerscommunity.be'`).split("\n").pop();
const publicKey = "TESTFIXTURE-public-channel-key-0123456789";
const channel = sql(`insert into private.public_website_channels(organization_id,site_id,origin,key_sha256,enabled,created_by) values('${org}','${site}','https://www.example.test',encode(sha256(convert_to('${publicKey}','UTF8')),'hex'),true,'${a}') returning id`);
assert.equal(sql(`select public.f6_public_read('${channel}','${publicKey}','creator')`), "[]", "geen toegelaten creators = lege lijst");
assert.match(fails(`select public.f6_public_read('${channel}','${publicKey}','person')`) ?? "", /f6_invalid_input/);
assert.match(fails(`insert into private.public_website_grants(organization_id,channel_id,kind,entry_id,revision_id,entry_epoch,granted_by,reason) values('${org}','${channel}','person',gen_random_uuid(),gen_random_uuid(),1,'${a}','TESTFIXTURE')`) ?? "", /public_website_grants_kind_check/);
// Een toelating voor een niet-bestaand of ongeldig profiel levert niets op (projectie geeft null).
sql(`insert into private.public_website_grants(organization_id,channel_id,kind,entry_id,revision_id,entry_epoch,granted_by,reason) values('${org}','${channel}','creator',gen_random_uuid(),gen_random_uuid(),1,'${a}','TESTFIXTURE')`);
assert.equal(sql(`select public.f6_public_read('${channel}','${publicKey}','creator')`), "[]");
assert.match(fails(`select public.f6_public_read('${channel}','fout-fout-fout-fout-fout-fout-fout-fout','creator')`) ?? "", /f6_not_authorized/);

console.log("Websitebezoekers: alle controles geslaagd.");
