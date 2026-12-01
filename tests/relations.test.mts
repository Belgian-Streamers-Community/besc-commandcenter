import assert from "node:assert/strict";
import test from "node:test";
import { buildRelations, filterOrganisations, filterPersons, parseRelationFilters, type ContactRow, type OrganisationRow, type PersonRow } from "../src/lib/relations.ts";

const people: PersonRow[] = [
  { id: "p1", display_name: "Linda", person_type: "crew", status: "active", email: "linda@example.test", account_user_id: "u1", community_person_roles: [{ role: "board" }, { role: "board" }, { role: "streamer" }] },
  { id: "p2", display_name: "Jay", person_type: "streamer", status: "active", email: "jay@example.test", account_user_id: null, community_person_roles: [] },
  { id: "p3", display_name: "Oud lid", person_type: "volunteer", status: "archived", email: null, account_user_id: null },
  { id: "p4", display_name: "Functioneel", person_type: "functional_account", status: "active", email: "info@example.test", account_user_id: null },
];
const organisations: OrganisationRow[] = [
  { id: "o1", name: "GameGear", partner_type: "sponsor", status: "active" },
  { id: "o2", name: "Locatie Gistel", partner_type: "venue", status: "proposal" },
  { id: "o3", name: "Oude sponsor", partner_type: "sponsor", status: "inactive" },
];
const contacts: ContactRow[] = [
  { id: "c1", partner_id: "o1", name: "Linda H.", role_title: "Ambassadeur", email: null, is_primary: true, community_person_id: "p1" },
  { id: "c2", partner_id: "o2", name: "Sam Venue", role_title: "Zaalbeheer", email: "sam@example.test", is_primary: true, community_person_id: null },
  { id: "c3", partner_id: "o1", name: "Jay", role_title: null, email: "JAY@example.test ", is_primary: false, community_person_id: null },
  { id: "c4", partner_id: "verdwenen", name: "Weg", role_title: null, email: null, is_primary: false, community_person_id: null },
];
const { persons, organisations: orgs } = buildRelations(people, organisations, contacts);
const f = (params: Record<string, string> = {}) => parseRelationFilters(params);

test("gekoppeld contact verschijnt niet dubbel; functioneel account niet als persoon", () => {
  assert.deepEqual(persons.map(p => `${p.source}:${p.name}`), ["person:Jay", "contact:Jay", "person:Linda", "person:Oud lid", "contact:Sam Venue"]);
  const linda = persons.find(p => p.id === "p1")!;
  assert.deepEqual(linda.organisations, [{ id: "o1", name: "GameGear", roleTitle: "Ambassadeur", isPrimary: true }]);
  assert.deepEqual(linda.roles, ["Bestuurslid", "Streamer"]);
  assert.equal(linda.hasAccount, true);
  assert.equal(linda.href, "/app/community/p1");
});

test("los contact dat op een persoon lijkt krijgt een signaal", () => {
  const jayContact = persons.find(p => p.id === "c3")!;
  assert.deepEqual(jayContact.possibleDuplicateOf, { id: "p2", name: "Jay" }, "e-mail zonder hoofdletters en spaties");
  assert.equal(persons.find(p => p.id === "c2")!.possibleDuplicateOf, null);
  assert.equal(jayContact.href, "/app/sponsors/o1?tab=contacten");
});

test("overzicht bevat geen contactgegevens", () => {
  const text = JSON.stringify({ persons, orgs });
  assert.doesNotMatch(text, /@example\.test/);
});

test("organisaties tonen hoofdcontact (centrale naam) en aantal contacten", () => {
  const gamegear = orgs.find(o => o.id === "o1")!;
  assert.equal(gamegear.primaryContact, "Linda");
  assert.equal(gamegear.contactCount, 2);
  assert.equal(orgs.find(o => o.id === "o2")!.typeLabel, "Locatie");
});

test("filters", () => {
  assert.deepEqual(filterPersons(persons, f()).map(p => p.id), ["p2", "c3", "p1", "c2"], "gearchiveerd standaard verborgen");
  assert.equal(filterPersons(persons, f({ alle: "1" })).length, 5);
  assert.deepEqual(filterPersons(persons, f({ soort: "contact" })).map(p => p.id), ["c3", "p1", "c2"]);
  assert.deepEqual(filterPersons(persons, f({ soort: "dubbel" })).map(p => p.id), ["c3"]);
  assert.deepEqual(filterPersons(persons, f({ soort: "streamer" })).map(p => p.id), ["p2"]);
  assert.deepEqual(filterPersons(persons, f({ zoek: "gamegear" })).map(p => p.id), ["c3", "p1"]);
  assert.deepEqual(filterOrganisations(orgs, f({ weergave: "organisaties" })).map(o => o.id), ["o1", "o2"]);
  assert.deepEqual(filterOrganisations(orgs, f({ weergave: "organisaties", soort: "venue" })).map(o => o.id), ["o2"]);
  assert.deepEqual(filterOrganisations(orgs, f({ weergave: "organisaties", alle: "1", zoek: "linda" })).map(o => o.id), ["o1"]);
});

test("ongeldige parameters vallen terug", () => {
  assert.deepEqual(f({ weergave: "x", soort: "functional_account", zoek: " a " }), { view: "personen", search: "a", kind: "", showClosed: false });
  assert.equal(f({ weergave: "organisaties", soort: "streamer" }).kind, "");
});
