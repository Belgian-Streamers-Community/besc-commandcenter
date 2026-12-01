/**
 * Relaties: één overzicht over personen (community) en organisaties (sponsors & partners).
 * Een sponsorcontact is een koppeling tussen een organisatie en een persoon. Als die
 * koppeling naar een centrale persoon verwijst, verschijnt de persoon één keer, met de
 * organisatie erbij. Losse contacten verschijnen apart, met een signaal als ze op een
 * bestaande persoon lijken. Contactgegevens (e-mail, telefoon) komen niet op het overzicht.
 */
import { communityProfileTypes, communityRoleLabels, functionalAccountType } from "./community-people.ts";

export const personStatuses: Record<string, string> = {
  candidate: "Kandidaat", onboarding: "Onboarding", tryout: "Try-out", active: "Actief", paused: "Pauze",
  inactive: "Inactief", rejected: "Afgewezen", archived: "Gearchiveerd",
};
export const organisationTypes: Record<string, string> = {
  sponsor: "Sponsor", partner: "Partner", supplier: "Leverancier", event_partner: "Eventpartner",
  media: "Media", community: "Community", studio: "Game / studio", venue: "Locatie",
};
export const organisationStatuses: Record<string, string> = {
  prospect: "Prospect", contact: "Contact opnemen", waiting: "Wachten", conversation: "Gesprek loopt",
  proposal: "Voorstel verstuurd", active: "Actief", inactive: "Inactief", rejected: "Afgewezen", archived: "Gearchiveerd",
};
const roleLabels: Record<string, string> = { ...communityRoleLabels, streamer: "Streamer" };

/** Statussen die standaard verborgen zijn (niet meer actief). */
const closedStatuses = new Set(["inactive", "rejected", "archived"]);

export type PersonRow = {
  id: string; display_name: string; person_type: string; status: string; email: string | null;
  account_user_id: string | null; community_person_roles?: { role: string }[] | null;
};
export type OrganisationRow = { id: string; name: string; partner_type: string; status: string };
export type ContactRow = {
  id: string; partner_id: string; name: string; role_title: string | null; email: string | null;
  is_primary: boolean; community_person_id: string | null;
};

export type OrganisationLink = { id: string; name: string; roleTitle: string | null; isPrimary: boolean };
export type PersonEntry = {
  source: "person" | "contact";
  id: string;
  name: string;
  profileType: string;
  profileLabel: string;
  roles: string[];
  status: string;
  statusLabel: string;
  closed: boolean;
  hasAccount: boolean;
  organisations: OrganisationLink[];
  href: string;
  possibleDuplicateOf: { id: string; name: string } | null;
};
export type OrganisationEntry = {
  id: string; name: string; typeLabel: string; type: string; status: string; statusLabel: string; closed: boolean;
  contactCount: number; primaryContact: string | null; href: string;
};

const normalise = (value: string | null | undefined) => (value ?? "").trim().toLocaleLowerCase("nl-BE");

export function buildRelations(people: PersonRow[], organisations: OrganisationRow[], contacts: ContactRow[]) {
  const orgById = new Map(organisations.map(org => [org.id, org]));
  const naturalPeople = people.filter(person => person.person_type !== functionalAccountType);
  const personById = new Map(naturalPeople.map(person => [person.id, person]));
  const linksByPerson = new Map<string, OrganisationLink[]>();
  const looseContacts: ContactRow[] = [];

  for (const contact of contacts) {
    const org = orgById.get(contact.partner_id);
    if (!org) continue; // organisatie verwijderd of niet zichtbaar
    if (contact.community_person_id && personById.has(contact.community_person_id)) {
      const list = linksByPerson.get(contact.community_person_id) ?? [];
      list.push({ id: org.id, name: org.name, roleTitle: contact.role_title, isPrimary: contact.is_primary });
      linksByPerson.set(contact.community_person_id, list);
    } else {
      looseContacts.push(contact);
    }
  }

  const persons: PersonEntry[] = naturalPeople.map(person => {
    const roles = (person.community_person_roles ?? []).map(entry => roleLabels[entry.role] ?? entry.role);
    return {
      source: "person", id: person.id, name: person.display_name, profileType: person.person_type,
      profileLabel: communityProfileTypes[person.person_type as keyof typeof communityProfileTypes] ?? person.person_type,
      roles: [...new Set(roles)], status: person.status, statusLabel: personStatuses[person.status] ?? person.status,
      closed: closedStatuses.has(person.status), hasAccount: Boolean(person.account_user_id),
      organisations: (linksByPerson.get(person.id) ?? []).sort((a, b) => a.name.localeCompare(b.name, "nl-BE")),
      href: `/app/community/${person.id}`, possibleDuplicateOf: null,
    };
  });

  const byEmail = new Map(naturalPeople.filter(person => person.email).map(person => [normalise(person.email), person]));
  const byName = new Map(naturalPeople.map(person => [normalise(person.display_name), person]));
  for (const contact of looseContacts) {
    const org = orgById.get(contact.partner_id)!;
    const match = (contact.email && byEmail.get(normalise(contact.email))) || byName.get(normalise(contact.name)) || null;
    persons.push({
      source: "contact", id: contact.id, name: contact.name, profileType: "sponsor_contact", profileLabel: "Sponsorcontact",
      roles: ["Contactpersoon"], status: org.status, statusLabel: organisationStatuses[org.status] ?? org.status,
      closed: closedStatuses.has(org.status), hasAccount: false,
      organisations: [{ id: org.id, name: org.name, roleTitle: contact.role_title, isPrimary: contact.is_primary }],
      href: `/app/sponsors/${org.id}?tab=contacten`,
      possibleDuplicateOf: match ? { id: match.id, name: match.display_name } : null,
    });
  }

  const contactsByOrg = new Map<string, ContactRow[]>();
  for (const contact of contacts) contactsByOrg.set(contact.partner_id, [...(contactsByOrg.get(contact.partner_id) ?? []), contact]);
  const organisationEntries: OrganisationEntry[] = organisations.map(org => {
    const list = contactsByOrg.get(org.id) ?? [];
    const primary = list.find(contact => contact.is_primary) ?? null;
    const primaryName = primary ? (primary.community_person_id && personById.get(primary.community_person_id)?.display_name) || primary.name : null;
    return {
      id: org.id, name: org.name, type: org.partner_type, typeLabel: organisationTypes[org.partner_type] ?? org.partner_type,
      status: org.status, statusLabel: organisationStatuses[org.status] ?? org.status, closed: closedStatuses.has(org.status),
      contactCount: list.length, primaryContact: primaryName, href: `/app/sponsors/${org.id}`,
    };
  });

  const byName_ = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "nl-BE");
  return { persons: persons.sort(byName_), organisations: organisationEntries.sort(byName_) };
}

export type RelationFilters = {
  view: "personen" | "organisaties";
  search: string;
  /** Personen: profieltype, "contact" (gekoppeld aan een organisatie) of "dubbel". Organisaties: soort. */
  kind: string;
  showClosed: boolean;
};

export function parseRelationFilters(params: Record<string, string | undefined>): RelationFilters {
  const view = params.weergave === "organisaties" ? "organisaties" : "personen";
  const allowed = view === "personen"
    ? [...Object.keys(communityProfileTypes).filter(type => type !== functionalAccountType), "contact", "dubbel"]
    : Object.keys(organisationTypes);
  return {
    view,
    search: (params.zoek ?? "").trim().slice(0, 100),
    kind: allowed.includes(params.soort ?? "") ? params.soort! : "",
    showClosed: params.alle === "1",
  };
}

export function filterPersons(persons: PersonEntry[], filters: RelationFilters) {
  const needle = normalise(filters.search);
  return persons.filter(person => {
    if (!filters.showClosed && person.closed) return false;
    if (filters.kind === "contact" && !person.organisations.length) return false;
    if (filters.kind === "dubbel" && !person.possibleDuplicateOf) return false;
    if (filters.kind && !["contact", "dubbel"].includes(filters.kind) && person.profileType !== filters.kind) return false;
    if (needle && !normalise(`${person.name} ${person.organisations.map(org => org.name).join(" ")}`).includes(needle)) return false;
    return true;
  });
}

export function filterOrganisations(organisations: OrganisationEntry[], filters: RelationFilters) {
  const needle = normalise(filters.search);
  return organisations.filter(org => {
    if (!filters.showClosed && org.closed) return false;
    if (filters.kind && org.type !== filters.kind) return false;
    if (needle && !normalise(`${org.name} ${org.primaryContact ?? ""}`).includes(needle)) return false;
    return true;
  });
}
