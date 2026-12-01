import assert from "node:assert/strict";
import test from "node:test";
import {
  brusselsDay, countByKind, filterInitiatives, fromCampaign, fromEvent, fromProject, groupByProject,
  parseInitiativeFilters, phaseFor, sortInitiatives, statusDiffersFromPhase, statusesForKind, type Initiative,
} from "../src/lib/initiatives.ts";

const P = "11111111-1111-4111-8111-111111111111";
const project = fromProject({ id: P, title: "Streamathons 2026", status: "active", owner_id: "u1", start_date: "2026-01-01", due_date: "2026-12-31" });
const event = fromEvent({ id: "e1", title: "BESC x GameGear @ Coastlan", status: "aftercare", owner_id: "u2", project_id: null, start_at: "2026-10-29T23:30:00Z", end_at: null, start_date: null, end_date: "2026-11-01", projects: null });
const linkedEvent = fromEvent({ id: "e2", title: "Streamathon voorjaar", status: "planning", owner_id: "u1", project_id: P, start_at: null, end_at: null, start_date: "2026-03-14", end_date: null, projects: { title: "Streamathons 2026" } });
const campaign = fromCampaign({ id: "c1", title: "Giveaway winter", status: "reporting", owner_id: null, project_id: P, start_date: null, end_date: null, projects: [{ title: "Streamathons 2026" }] });
const done = fromCampaign({ id: "c2", title: "Afgeronde campagne", status: "completed", owner_id: "u1", project_id: null, start_date: "2025-05-01", end_date: null });
const all: Initiative[] = [done, campaign, linkedEvent, event, project];
const filters = (params: Record<string, string> = {}) => parseInitiativeFilters(params, "u1");

test("elke bestaande status heeft een fase", () => {
  const expected = {
    project: ["idea", "planned", "active", "blocked", "done", "archived"],
    event: ["idea", "planning", "confirmed", "production", "live", "aftercare", "completed", "cancelled", "archived"],
    campaign: ["idea", "review", "approved", "production", "scheduled", "live", "reporting", "completed", "cancelled", "archived"],
  } as const;
  for (const [kind, statuses] of Object.entries(expected)) {
    assert.deepEqual(Object.keys(statusesForKind(kind as keyof typeof expected)), statuses);
  }
  assert.equal(phaseFor("event", "aftercare").phase, "nazorg");
  assert.equal(phaseFor("campaign", "reporting").phase, "nazorg");
  assert.equal(phaseFor("project", "blocked").phase, "uitvoering");
  assert.deepEqual(phaseFor("event", "onbekend"), { phase: "idee", label: "onbekend" });
});

test("eventtijdstip wordt een Brusselse kalenderdag", () => {
  assert.equal(brusselsDay("2026-10-29T23:30:00Z"), "2026-10-30");
  assert.equal(brusselsDay("2026-03-14"), "2026-03-14");
  assert.equal(brusselsDay("geen datum"), null);
  assert.equal(event.start, "2026-10-30");
  assert.equal(event.end, "2026-11-01");
  assert.equal(campaign.projectTitle, "Streamathons 2026", "projecttitel uit array-relatie");
  assert.equal(project.projectId, P, "project is zijn eigen groep");
  assert.equal(project.blocked, false);
});

test("standaard alleen lopende initiatieven", () => {
  const result = filterInitiatives(all, filters());
  assert.ok(!result.includes(done));
  assert.equal(result.length, 4);
  assert.equal(filterInitiatives(all, filters({ fase: "alle" })).length, 5);
  assert.deepEqual(filterInitiatives(all, filters({ fase: "nazorg" })).map(item => item.id), ["c1", "e1"]);
});

test("filters op type, eigenaar, project en zoekterm", () => {
  assert.deepEqual(filterInitiatives(all, filters({ type: "event" })).map(item => item.id), ["e2", "e1"]);
  assert.deepEqual(filterInitiatives(all, filters({ van_mij: "1" })).map(item => item.id), ["e2", P]);
  assert.deepEqual(filterInitiatives(all, filters({ project: P })).map(item => item.id), ["c1", "e2", P]);
  assert.deepEqual(filterInitiatives(all, filters({ project: "geen" })).map(item => item.id), ["e1"]);
  assert.deepEqual(filterInitiatives(all, filters({ zoek: "COASTLAN" })).map(item => item.id), ["e1"]);
  assert.deepEqual(filterInitiatives(all, filters({ zoek: "streamathons" })).map(item => item.id).sort(), ["c1", "e2", P].sort(), "zoekt ook in projecttitel");
});

test("ongeldige parameters vallen terug op veilige standaarden", () => {
  const parsed = parseInitiativeFilters({ type: "sponsor", fase: "x", sorteren: "drop", project: "'; drop", van_mij: "1", zoek: "a".repeat(300) }, null);
  assert.deepEqual({ ...parsed, search: parsed.search.length }, { search: 100, kind: "", phase: "", sort: "datum", project: "", mineUserId: null });
});

test("sorteren op datum zet items zonder datum achteraan", () => {
  assert.deepEqual(sortInitiatives(all, "datum").map(item => item.id), ["c2", P, "e2", "e1", "c1"]);
  assert.deepEqual(sortInitiatives(all, "titel").map(item => item.title)[0], "Afgeronde campagne");
  assert.deepEqual(sortInitiatives(all, "fase").map(item => item.phase), ["voorbereiding", "uitvoering", "nazorg", "nazorg", "afgerond"]);
});

test("groeperen per project: project eerst, zonder project achteraan", () => {
  const groups = groupByProject(sortInitiatives(filterInitiatives(all, filters()), "datum"));
  assert.deepEqual(groups.map(group => group.title), ["Streamathons 2026", "Zonder project"]);
  assert.deepEqual(groups[0].items.map(item => item.id), [P, "e2", "c1"]);
  assert.equal(groups[0].projectHref, `/app/projecten/${P}`);
  assert.equal(groups[1].projectHref, null);
  assert.deepEqual(countByKind(all), { project: 1, event: 2, campaign: 2 });
});

test("status onder de fase alleen als ze iets toevoegt", () => {
  assert.equal(statusDiffersFromPhase(event), false, "Nazorg = Nazorg");
  assert.equal(statusDiffersFromPhase(project), true, "Actief onder Uitvoering");
  assert.equal(statusDiffersFromPhase(done), false);
  assert.equal(statusDiffersFromPhase(campaign), true, "Rapportage onder Nazorg");
});
