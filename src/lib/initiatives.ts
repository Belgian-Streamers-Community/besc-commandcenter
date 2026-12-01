/**
 * Initiatieven: één overzicht over projecten, events en campagnes.
 * De drie tabellen blijven apart; dit bestand zet hun statussen om naar
 * een gemeenschappelijke fase en filtert/sorteert de samengevoegde lijst.
 */

export type InitiativeKind = "project" | "event" | "campaign";
export type InitiativePhase = "idee" | "voorbereiding" | "uitvoering" | "nazorg" | "afgerond" | "gestopt";

export const initiativeKinds: Record<InitiativeKind, { label: string; plural: string; path: string }> = {
  project: { label: "Project", plural: "Projecten", path: "/app/projecten" },
  event: { label: "Event", plural: "Events", path: "/app/events" },
  campaign: { label: "Campagne", plural: "Campagnes", path: "/app/campagnes" },
};

export const initiativePhases: Record<InitiativePhase, string> = {
  idee: "Idee",
  voorbereiding: "Voorbereiding",
  uitvoering: "Uitvoering",
  nazorg: "Nazorg",
  afgerond: "Afgerond",
  gestopt: "Geannuleerd of gearchiveerd",
};

/** Fasen die "lopend" zijn: de standaardweergave. */
export const openPhases: InitiativePhase[] = ["idee", "voorbereiding", "uitvoering", "nazorg"];

const statusMap: Record<InitiativeKind, Record<string, { phase: InitiativePhase; label: string }>> = {
  project: {
    idea: { phase: "idee", label: "Idee" },
    planned: { phase: "voorbereiding", label: "Gepland" },
    active: { phase: "uitvoering", label: "Actief" },
    blocked: { phase: "uitvoering", label: "Geblokkeerd" },
    done: { phase: "afgerond", label: "Afgerond" },
    archived: { phase: "gestopt", label: "Gearchiveerd" },
  },
  event: {
    idea: { phase: "idee", label: "Idee" },
    planning: { phase: "voorbereiding", label: "Planning" },
    confirmed: { phase: "voorbereiding", label: "Bevestigd" },
    production: { phase: "uitvoering", label: "Productie" },
    live: { phase: "uitvoering", label: "Live" },
    aftercare: { phase: "nazorg", label: "Nazorg" },
    completed: { phase: "afgerond", label: "Afgerond" },
    cancelled: { phase: "gestopt", label: "Geannuleerd" },
    archived: { phase: "gestopt", label: "Gearchiveerd" },
  },
  campaign: {
    idea: { phase: "idee", label: "Idee" },
    review: { phase: "voorbereiding", label: "Review" },
    approved: { phase: "voorbereiding", label: "Goedgekeurd" },
    production: { phase: "uitvoering", label: "Productie" },
    scheduled: { phase: "uitvoering", label: "Gepland" },
    live: { phase: "uitvoering", label: "Live" },
    reporting: { phase: "nazorg", label: "Rapportage" },
    completed: { phase: "afgerond", label: "Afgerond" },
    cancelled: { phase: "gestopt", label: "Geannuleerd" },
    archived: { phase: "gestopt", label: "Gearchiveerd" },
  },
};

export function phaseFor(kind: InitiativeKind, status: string): { phase: InitiativePhase; label: string } {
  // Onbekende status: toon de ruwe waarde en reken ze bij "idee", zodat niets verdwijnt.
  return statusMap[kind][status] ?? { phase: "idee", label: status || "Onbekend" };
}

/** Toon de oorspronkelijke status alleen als ze iets toevoegt aan de fase. */
export function statusDiffersFromPhase(item: Pick<Initiative, "statusLabel" | "phase">) {
  return item.statusLabel.toLocaleLowerCase("nl-BE") !== initiativePhases[item.phase].toLocaleLowerCase("nl-BE");
}

export function statusesForKind(kind: InitiativeKind) {
  return statusMap[kind];
}

export type Initiative = {
  kind: InitiativeKind;
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  phase: InitiativePhase;
  blocked: boolean;
  start: string | null;
  end: string | null;
  ownerId: string | null;
  projectId: string | null;
  projectTitle: string | null;
  href: string;
};

type Related = { title: string | null } | { title: string | null }[] | null | undefined;
export type ProjectRow = { id: string; title: string; status: string; owner_id: string | null; start_date: string | null; due_date: string | null };
export type EventRow = { id: string; title: string; status: string; owner_id: string | null; project_id: string | null; start_at: string | null; end_at: string | null; start_date: string | null; end_date: string | null; projects?: Related };
export type CampaignRow = { id: string; title: string; status: string; owner_id: string | null; project_id: string | null; start_date: string | null; end_date: string | null; projects?: Related };

/** Kalenderdag in Brussel voor een tijdstip; een losse datum blijft ongewijzigd. */
export function brusselsDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function relatedTitle(value: Related) {
  const row = Array.isArray(value) ? value[0] : value;
  return row?.title ?? null;
}

export function fromProject(row: ProjectRow): Initiative {
  const { phase, label } = phaseFor("project", row.status);
  return {
    kind: "project", id: row.id, title: row.title, status: row.status, statusLabel: label, phase,
    blocked: row.status === "blocked", start: brusselsDay(row.start_date), end: brusselsDay(row.due_date),
    ownerId: row.owner_id, projectId: row.id, projectTitle: row.title, href: `/app/projecten/${row.id}`,
  };
}

export function fromEvent(row: EventRow): Initiative {
  const { phase, label } = phaseFor("event", row.status);
  return {
    kind: "event", id: row.id, title: row.title, status: row.status, statusLabel: label, phase, blocked: false,
    start: row.start_date ?? brusselsDay(row.start_at), end: row.end_date ?? brusselsDay(row.end_at),
    ownerId: row.owner_id, projectId: row.project_id, projectTitle: relatedTitle(row.projects), href: `/app/events/${row.id}`,
  };
}

export function fromCampaign(row: CampaignRow): Initiative {
  const { phase, label } = phaseFor("campaign", row.status);
  return {
    kind: "campaign", id: row.id, title: row.title, status: row.status, statusLabel: label, phase, blocked: false,
    start: brusselsDay(row.start_date), end: brusselsDay(row.end_date),
    ownerId: row.owner_id, projectId: row.project_id, projectTitle: relatedTitle(row.projects), href: `/app/campagnes/${row.id}`,
  };
}

export type InitiativeFilters = {
  search: string;
  kind: InitiativeKind | "";
  /** "" = lopend (standaard), "alle" = alles, anders één fase. */
  phase: InitiativePhase | "alle" | "";
  mineUserId: string | null;
  /** "" = alle, "geen" = zonder project, anders een project-id. */
  project: string;
  sort: "datum" | "titel" | "fase";
};

const phaseOrder = Object.keys(initiativePhases) as InitiativePhase[];
const kindOrder: InitiativeKind[] = ["project", "event", "campaign"];

export function parseInitiativeFilters(params: Record<string, string | undefined>, userId: string | null): InitiativeFilters {
  const kind = (["project", "event", "campaign"] as const).find(value => value === params.type) ?? "";
  const phase = params.fase === "alle" ? "alle" : (phaseOrder.find(value => value === params.fase) ?? "");
  const sort = params.sorteren === "titel" || params.sorteren === "fase" ? params.sorteren : "datum";
  const project = params.project === "geen" || /^[0-9a-f-]{36}$/i.test(params.project ?? "") ? params.project! : "";
  return {
    search: (params.zoek ?? "").trim().slice(0, 100),
    kind, phase, sort, project,
    mineUserId: params.van_mij === "1" ? userId : null,
  };
}

export function filterInitiatives(items: Initiative[], filters: InitiativeFilters): Initiative[] {
  const needle = filters.search.toLocaleLowerCase("nl-BE");
  return items.filter(item => {
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.phase === "" && !openPhases.includes(item.phase)) return false;
    if (filters.phase && filters.phase !== "alle" && item.phase !== filters.phase) return false;
    if (filters.mineUserId && item.ownerId !== filters.mineUserId) return false;
    if (filters.project === "geen" && item.projectId) return false;
    if (filters.project && filters.project !== "geen" && item.projectId !== filters.project) return false;
    if (needle && !`${item.title} ${item.projectTitle ?? ""}`.toLocaleLowerCase("nl-BE").includes(needle)) return false;
    return true;
  });
}

export function sortInitiatives(items: Initiative[], sort: InitiativeFilters["sort"]): Initiative[] {
  const byTitle = (a: Initiative, b: Initiative) => a.title.localeCompare(b.title, "nl-BE");
  const byDate = (a: Initiative, b: Initiative) => {
    // Geplande items eerst op startdatum; zonder datum achteraan.
    const left = a.start ?? a.end; const right = b.start ?? b.end;
    if (left && right && left !== right) return left < right ? -1 : 1;
    if (left && !right) return -1;
    if (!left && right) return 1;
    return byTitle(a, b);
  };
  const byPhase = (a: Initiative, b: Initiative) => phaseOrder.indexOf(a.phase) - phaseOrder.indexOf(b.phase) || byDate(a, b);
  return [...items].sort(sort === "titel" ? byTitle : sort === "fase" ? byPhase : byDate);
}

export type InitiativeGroup = { key: string; title: string; projectHref: string | null; items: Initiative[] };

/**
 * Groepeert per overkoepelend project. Een project staat bovenaan zijn eigen groep;
 * events en campagnes zonder project komen in "Zonder project".
 */
export function groupByProject(items: Initiative[]): InitiativeGroup[] {
  const groups = new Map<string, InitiativeGroup>();
  for (const item of items) {
    const key = item.projectId ?? "zonder-project";
    const group = groups.get(key) ?? {
      key,
      title: item.projectId ? (item.projectTitle ?? "Project") : "Zonder project",
      projectHref: item.projectId ? `/app/projecten/${item.projectId}` : null,
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.items.sort((a, b) => Number(b.kind === "project") - Number(a.kind === "project"));
  }
  return [...groups.values()].sort((a, b) =>
    Number(a.key === "zonder-project") - Number(b.key === "zonder-project") || a.title.localeCompare(b.title, "nl-BE"));
}

export function countByKind(items: Initiative[]) {
  return Object.fromEntries(kindOrder.map(kind => [kind, items.filter(item => item.kind === kind).length])) as Record<InitiativeKind, number>;
}
