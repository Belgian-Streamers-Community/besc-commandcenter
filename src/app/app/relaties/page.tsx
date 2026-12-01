import Link from "next/link";
import { Building2, Plus, Search, TriangleAlert, UserRound, X } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import "./relations.css";
import { requireActiveMembership } from "@/lib/auth-context";
import { communityProfileTypes, functionalAccountType } from "@/lib/community-people";
import { hasPermission } from "@/lib/permissions";
import {
  buildRelations, filterOrganisations, filterPersons, organisationTypes, parseRelationFilters,
  type ContactRow, type OrganisationRow, type PersonRow,
} from "@/lib/relations";

const ROW_LIMIT = 1000;

export default async function RelationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { supabase, membership } = await requireActiveMembership();
  const org = membership.organization_id;
  const filters = parseRelationFilters(params);
  const canManage = hasPermission(membership, "manageOrganization");

  const [people, partners, contacts] = await Promise.all([
    supabase.from("community_people").select("id,display_name,person_type,status,email,account_user_id,community_person_roles(role)")
      .eq("organization_id", org).is("deleted_at", null).limit(ROW_LIMIT),
    supabase.from("partners").select("id,name,partner_type,status")
      .eq("organization_id", org).is("deleted_at", null).limit(ROW_LIMIT),
    supabase.from("partner_contacts").select("id,partner_id,name,role_title,email,is_primary,community_person_id")
      .eq("organization_id", org).limit(ROW_LIMIT),
  ]);
  const loadError = people.error || partners.error || contacts.error;
  const relations = buildRelations(
    (people.data ?? []) as unknown as PersonRow[],
    (partners.data ?? []) as OrganisationRow[],
    (contacts.data ?? []) as ContactRow[],
  );
  const persons = filterPersons(relations.persons, filters);
  const organisations = filterOrganisations(relations.organisations, filters);
  const duplicateCount = relations.persons.filter(person => person.possibleDuplicateOf).length;
  const isPersons = filters.view === "personen";

  const hrefFor = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) next.set(key, value);
    for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value); else next.delete(key);
    const query = next.toString();
    return query ? `?${query}` : "?";
  };
  const hasFilters = Boolean(filters.search || filters.kind || filters.showClosed);

  return (
    <AppShell active="Relaties">
      <header className="topbar module-top">
        <div><p>RELATIES & COMMUNITY</p><h1>Relaties</h1></div>
        {canManage && (
          <details className="relation-create">
            <summary className="primary"><Plus size={17} />Nieuwe relatie</summary>
            <div role="menu" aria-label="Kies het soort relatie">
              <Link role="menuitem" href="/app/community?nieuw=1">Persoon</Link>
              <Link role="menuitem" href="/app/sponsors?nieuw=1">Organisatie</Link>
            </div>
          </details>
        )}
      </header>
      <div className="module-body">
        <p className="lead">
          Iedereen met wie BESC samenwerkt: personen uit de community en contactpersonen bij sponsors en partners, plus de organisaties zelf.
          Iemand die zowel crew is als contact bij een sponsor staat hier één keer. Contactgegevens staan alleen in het dossier.
        </p>
        {loadError && <div className="error-note">Niet alle relaties konden worden geladen. Vernieuw de pagina of open de afzonderlijke lijsten.</div>}
        {duplicateCount > 0 && (
          <div className="relation-duplicate-note" role="status">
            <TriangleAlert size={16} />
            <span>{duplicateCount === 1 ? "1 sponsorcontact lijkt" : `${duplicateCount} sponsorcontacten lijken`} op een bestaande persoon. Koppel ze in het sponsordossier (tab Contactpersonen) aan de centrale persoon.</span>
            {filters.kind !== "dubbel" && <Link href={hrefFor({ weergave: null, soort: "dubbel", alle: "1" })}>Toon</Link>}
          </div>
        )}

        <nav className="view-switch relation-view-switch" aria-label="Soort relatie">
          <Link className={isPersons ? "active" : ""} aria-current={isPersons ? "page" : undefined} href={hrefFor({ weergave: null, soort: null })}><UserRound size={14} />Personen ({relations.persons.length})</Link>
          <Link className={isPersons ? "" : "active"} aria-current={isPersons ? undefined : "page"} href={hrefFor({ weergave: "organisaties", soort: null })}><Building2 size={14} />Organisaties ({relations.organisations.length})</Link>
        </nav>

        <form className="history-filters extended-filters" method="get">
          {!isPersons && <input type="hidden" name="weergave" value="organisaties" />}
          <label className="search">
            <Search size={16} /><span className="sr-only">Zoeken</span>
            <input name="zoek" defaultValue={filters.search} placeholder={isPersons ? "Zoeken op naam of organisatie..." : "Zoeken op organisatie of hoofdcontact..."} />
          </label>
          <select name="soort" defaultValue={filters.kind} aria-label="Soort">
            <option value="">{isPersons ? "Alle personen" : "Alle soorten"}</option>
            {isPersons ? (
              <>
                <option value="contact">Contact bij een organisatie</option>
                <option value="dubbel">Mogelijk dubbel</option>
                {Object.entries(communityProfileTypes).filter(([type]) => type !== functionalAccountType).map(([type, label]) => <option value={type} key={type}>{label}</option>)}
              </>
            ) : Object.entries(organisationTypes).map(([type, label]) => <option value={type} key={type}>{label}</option>)}
          </select>
          <label className={`mine-filter ${filters.showClosed ? "active" : ""}`}>
            <input type="checkbox" name="alle" value="1" defaultChecked={filters.showClosed} />
            Ook inactief en gearchiveerd
          </label>
          <button>Filteren</button>
          {hasFilters && <Link href={isPersons ? "/app/relaties" : "/app/relaties?weergave=organisaties"} className="filter-reset"><X size={14} />Wissen</Link>}
          <span className="filter-count">{(isPersons ? persons : organisations).length} resultaten</span>
        </form>

        {isPersons ? (
          <div className="operations-table relations-table">
            <div className="operations-head"><span>Naam</span><span>Rollen</span><span>Organisatie</span><span>Status</span><span /></div>
            {persons.map(person => (
              <article key={`${person.source}:${person.id}`} data-source={person.source}>
                <div>
                  <strong>{person.name}</strong>
                  <p>
                    {person.profileLabel}{person.hasAccount ? " · heeft een account" : ""}
                    {person.possibleDuplicateOf && <> · <span className="relation-duplicate">mogelijk dezelfde persoon als <Link href={`/app/community/${person.possibleDuplicateOf.id}`}>{person.possibleDuplicateOf.name}</Link></span></>}
                  </p>
                </div>
                <span>{person.roles.length ? person.roles.join(", ") : "—"}</span>
                <span>
                  {person.organisations.length
                    ? person.organisations.map((link, index) => <span key={link.id}>{index > 0 && ", "}<Link href={`/app/sponsors/${link.id}`}>{link.name}</Link>{link.roleTitle ? ` (${link.roleTitle})` : ""}</span>)
                    : "—"}
                </span>
                <span className="badge">{person.statusLabel}</span>
                <Link className="row-action" href={person.href}>Openen</Link>
              </article>
            ))}
            {!persons.length && <div className="empty">{hasFilters ? "Geen personen gevonden met deze filters." : "Nog geen actieve personen."}</div>}
          </div>
        ) : (
          <div className="operations-table relations-table organisations">
            <div className="operations-head"><span>Organisatie</span><span>Soort</span><span>Hoofdcontact</span><span>Status</span><span /></div>
            {organisations.map(organisation => (
              <article key={organisation.id}>
                <div>
                  <strong>{organisation.name}</strong>
                  <p>{organisation.contactCount === 1 ? "1 contactpersoon" : `${organisation.contactCount} contactpersonen`}</p>
                </div>
                <span>{organisation.typeLabel}</span>
                <span>{organisation.primaryContact ?? "Nog geen hoofdcontact"}</span>
                <span className="badge">{organisation.statusLabel}</span>
                <Link className="row-action" href={organisation.href}>Openen</Link>
              </article>
            ))}
            {!organisations.length && <div className="empty">{hasFilters ? "Geen organisaties gevonden met deze filters." : "Nog geen actieve organisaties."}</div>}
          </div>
        )}
      </div>
    </AppShell>
  );
}
