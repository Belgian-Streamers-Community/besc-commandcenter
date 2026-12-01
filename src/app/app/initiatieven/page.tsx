import Link from "next/link";
import { Fragment } from "react";
import { CalendarDays, FolderKanban, Megaphone, Plus, Search, X } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import "./initiatives.css";
import { requireActiveMembership } from "@/lib/auth-context";
import { formatDate } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import {
  countByKind, filterInitiatives, statusDiffersFromPhase, fromCampaign, fromEvent, fromProject, groupByProject, initiativeKinds,
  initiativePhases, parseInitiativeFilters, sortInitiatives,
  type CampaignRow, type EventRow, type Initiative, type InitiativeKind, type ProjectRow,
} from "@/lib/initiatives";

// BESC heeft tientallen dossiers per type; één begrensde query per tabel volstaat.
const ROW_LIMIT = 500;

const kindIcons: Record<InitiativeKind, typeof FolderKanban> = { project: FolderKanban, event: CalendarDays, campaign: Megaphone };

function groupSummary(items: Initiative[]) {
  const children = items.filter(item => item.kind !== "project").length;
  if (items.some(item => item.kind === "project")) return children ? `${children} gekoppeld` : "nog niets gekoppeld";
  return `${items.length} ${items.length === 1 ? "dossier" : "dossiers"}`;
}

function period(item: Initiative) {
  if (!item.start && !item.end) return "Niet gepland";
  if (item.start && item.end && item.start !== item.end) return `${formatDate(item.start)} – ${formatDate(item.end)}`;
  return formatDate(item.start ?? item.end);
}

export default async function InitiativesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { supabase, membership, user } = await requireActiveMembership();
  const org = membership.organization_id;
  const filters = parseInitiativeFilters(params, user.id);
  const grouped = params.weergave === "project";

  const [projects, events, campaigns, members] = await Promise.all([
    supabase.from("projects").select("id,title,status,owner_id,start_date,due_date")
      .eq("organization_id", org).is("deleted_at", null).limit(ROW_LIMIT),
    supabase.from("events").select("id,title,status,owner_id,project_id,start_at,end_at,start_date,end_date,projects(title)")
      .eq("organization_id", org).is("deleted_at", null).limit(ROW_LIMIT),
    supabase.from("campaigns").select("id,title,status,owner_id,project_id,start_date,end_date,projects(title)")
      .eq("organization_id", org).is("deleted_at", null).limit(ROW_LIMIT),
    supabase.from("organization_members").select("user_id,profiles(display_name)")
      .eq("organization_id", org).eq("status", "active"),
  ]);
  const loadError = projects.error || events.error || campaigns.error;

  const all: Initiative[] = [
    ...((projects.data ?? []) as ProjectRow[]).map(fromProject),
    ...((events.data ?? []) as unknown as EventRow[]).map(fromEvent),
    ...((campaigns.data ?? []) as unknown as CampaignRow[]).map(fromCampaign),
  ];
  const owners = new Map<string, string>();
  for (const member of (members.data ?? []) as unknown as { user_id: string; profiles: { display_name: string | null } | { display_name: string | null }[] | null }[]) {
    const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
    if (profile?.display_name) owners.set(member.user_id, profile.display_name);
  }
  const projectOptions = all.filter(item => item.kind === "project").sort((a, b) => a.title.localeCompare(b.title, "nl-BE"));
  const visible = sortInitiatives(filterInitiatives(all, filters), filters.sort);
  const counts = countByKind(visible);
  const groups = grouped && visible.length ? groupByProject(visible) : [{ key: "alle", title: "", projectHref: null, items: visible }];
  const showGroupTitles = grouped && visible.length > 0;

  const createOptions = [
    { kind: "project" as const, allowed: hasPermission(membership, "manageProjects") },
    { kind: "event" as const, allowed: hasPermission(membership, "manageEvents") },
    { kind: "campaign" as const, allowed: hasPermission(membership, "manageOrganization") },
  ].filter(option => option.allowed);

  const hasFilters = Boolean(filters.search || filters.kind || filters.phase || filters.mineUserId || filters.project || params.sorteren || grouped);
  const viewHref = (weergave: "lijst" | "project") => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value && key !== "weergave") next.set(key, value);
    if (weergave === "project") next.set("weergave", "project");
    const query = next.toString();
    return query ? `?${query}` : "?";
  };

  return (
    <AppShell active="Initiatieven">
      <header className="topbar module-top">
        <div><p>WERKPLAN</p><h1>Initiatieven</h1></div>
        {createOptions.length > 0 && (
          <details className="initiative-create">
            <summary className="primary"><Plus size={17} />Nieuw initiatief</summary>
            <div role="menu" aria-label="Kies het soort initiatief">
              {createOptions.map(({ kind }) => (
                <Link role="menuitem" href={`${initiativeKinds[kind].path}?nieuw=1`} key={kind}>{initiativeKinds[kind].label}</Link>
              ))}
            </div>
          </details>
        )}
      </header>
      <div className="module-body">
        <p className="lead">
          Alle projecten, events en campagnes in één overzicht. Een project is de paraplu; events en campagnes zijn de uitvoering eronder.
          Klik door naar het dossier voor planning, crew, financiën en communicatie.
        </p>
        {loadError && <div className="error-note">Niet alle initiatieven konden worden geladen. Vernieuw de pagina of open de afzonderlijke lijsten.</div>}

        <form className="history-filters extended-filters" method="get">
          <label className="search">
            <Search size={16} /><span className="sr-only">Zoeken</span>
            <input name="zoek" defaultValue={filters.search} placeholder="Zoeken op titel of project..." />
          </label>
          <select name="type" defaultValue={filters.kind} aria-label="Soort">
            <option value="">Alle soorten</option>
            {(Object.keys(initiativeKinds) as InitiativeKind[]).map(kind => <option value={kind} key={kind}>{initiativeKinds[kind].plural}</option>)}
          </select>
          <select name="fase" defaultValue={filters.phase} aria-label="Fase">
            <option value="">Lopend</option>
            <option value="alle">Alle fasen</option>
            {Object.entries(initiativePhases).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
          <select name="project" defaultValue={filters.project} aria-label="Project">
            <option value="">Alle projecten</option>
            <option value="geen">Zonder project</option>
            {projectOptions.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
          </select>
          <select name="sorteren" defaultValue={filters.sort} aria-label="Sortering">
            <option value="datum">Op datum</option>
            <option value="fase">Op fase</option>
            <option value="titel">Titel A–Z</option>
          </select>
          {grouped && <input type="hidden" name="weergave" value="project" />}
          <label className={`mine-filter ${filters.mineUserId ? "active" : ""}`}>
            <input type="checkbox" name="van_mij" value="1" defaultChecked={Boolean(filters.mineUserId)} />
            Mijn items
          </label>
          <button>Filteren</button>
          {hasFilters && <Link href="/app/initiatieven" className="filter-reset"><X size={14} />Wissen</Link>}
          <span className="filter-count">
            {visible.length} {visible.length === 1 ? "resultaat" : "resultaten"} · {counts.project} projecten, {counts.event} events, {counts.campaign} campagnes
          </span>
        </form>

        <nav className="view-switch initiative-view-switch" aria-label="Weergave">
          <Link className={grouped ? "" : "active"} aria-current={grouped ? undefined : "page"} href={viewHref("lijst")}>Lijst</Link>
          <Link className={grouped ? "active" : ""} aria-current={grouped ? "page" : undefined} href={viewHref("project")}>Per project</Link>
        </nav>

        <div className={`operations-table initiatives-table${showGroupTitles ? " grouped" : ""}`}>
          <div className="operations-head">
            <span>Titel</span><span>Soort</span><span>Fase</span><span>Periode</span><span>Eigenaar</span><span />
          </div>
          {groups.map(group => (
            <Fragment key={group.key}>
              {showGroupTitles && (
                <h2 className="initiative-group-row">
                  {group.projectHref ? <Link href={group.projectHref}>{group.title}</Link> : group.title}
                  <span>{groupSummary(group.items)}</span>
                </h2>
              )}
              {group.items.map(item => {
                const Icon = kindIcons[item.kind];
                return (
                  <article key={`${item.kind}:${item.id}`} data-kind={item.kind}>
                    <div>
                      <strong>{item.title}</strong>
                      {!showGroupTitles && <p>{item.kind === "project" ? "Overkoepelend project" : item.projectTitle ? `Onder ${item.projectTitle}` : "Geen overkoepelend project"}</p>}
                    </div>
                    <span className="initiative-kind"><Icon size={14} />{initiativeKinds[item.kind].label}</span>
                    <span className="initiative-phase">
                      <b className={`badge phase-${item.phase}${item.blocked ? " blocked" : ""}`}>{initiativePhases[item.phase]}</b>
                      {statusDiffersFromPhase(item) && <small>{item.statusLabel}</small>}
                    </span>
                    <span>{period(item)}</span>
                    <span>{item.ownerId ? owners.get(item.ownerId) ?? "Teamlid" : "Niet toegewezen"}</span>
                    <Link className="row-action" href={item.href}>Openen</Link>
                  </article>
                );
              })}
            </Fragment>
          ))}
          {!visible.length && (
            <div className="empty">
              {hasFilters ? "Geen initiatieven gevonden met deze filters." : "Nog geen lopende initiatieven. Kies Alle fasen om afgeronde dossiers te zien."}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
