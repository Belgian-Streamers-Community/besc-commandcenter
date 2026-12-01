import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const source = readFileSync("src/components/persistent-app-shell.tsx", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

type Role = "admin" | "board" | "member" | "volunteer";

async function render(pathname: string, membershipRole: Role = "admin", financeRole = "none") {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: `http://localhost${pathname}` });
  const replacements = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  const original = Object.fromEntries(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  const loaded = { exports: {} as { PersistentAppShell: React.ComponentType<{ initialData: object; children?: React.ReactNode }> } };
  runInNewContext(compiled, { module: loaded, exports: loaded.exports, require: (name: string) => {
    if (name === "next/navigation") return { usePathname: () => pathname };
    if (name === "next/link") return { default: (props: object) => React.createElement("a", props) };
    if (name === "next/image") return { default: ({ priority, ...props }: { priority?: boolean }) => { void priority; return React.createElement("img", props); } };
    if (name === "@/app/auth/actions") return { signOut: () => undefined };
    if (name === "@/components/global-search-trigger") return { GlobalSearchTrigger: () => React.createElement("button", null, "Zoeken") };
    return require(name);
  } });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const data = { membershipRole, financeRole, name: "TESTFIXTURE", role: membershipRole, theme: "dark", canManageTickets: false, canManageDiscordBot: false };
  await act(async () => root.render(React.createElement(loaded.exports.PersistentAppShell, { initialData: data }, React.createElement("p", null, "pagina"))));
  const doc = dom.window.document;
  const sidebar = doc.querySelector(".sidebar")!;
  const result = {
    activeItem: sidebar.querySelector(".navigation-groups a.active span")?.textContent ?? null,
    activeHrefs: [...sidebar.querySelectorAll<HTMLAnchorElement>(".navigation-groups a.active")].map(a => a.getAttribute("href")),
    items: [...sidebar.querySelectorAll<HTMLAnchorElement>(".navigation-groups a")].map(a => ({ label: a.querySelector("span")!.textContent!, href: a.getAttribute("href")! })),
    groups: [...sidebar.querySelectorAll(".navigation-groups summary span")].map(span => span.textContent),
    tabs: [...doc.querySelectorAll<HTMLAnchorElement>(".workspace .section-tabs a")].map(a => ({ label: a.textContent!, href: a.getAttribute("href")!, current: a.getAttribute("aria-current") === "page" })),
    quick: [...sidebar.querySelectorAll<HTMLAnchorElement>(".quick-create-menu a")].map(a => a.textContent),
  };
  await act(async () => root.unmount());
  dom.window.close();
  for (const [key, descriptor] of Object.entries(original)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as Record<string, unknown>)[key];
  }
  return result;
}

test("menu heeft zes werkstromen en maximaal 22 items", async () => {
  const view = await render("/app");
  assert.deepEqual(view.groups, ["Mijn werk", "Werkplan", "Relaties & community", "Organisatie", "Inzichten", "Beheer"]);
  assert.equal(view.items.length, 20, "admin zonder ticket- of botrechten ziet 20 items");
  assert.equal(new Set(view.items.map(item => item.href)).size, view.items.length, "geen dubbele menulinks");
  assert.ok(!view.items.some(item => item.label === "Kost indienen"), "Kost indienen is een snelle actie, geen pagina");
});

test("samengevoegde pagina's markeren het juiste menu-item en tabblad", async () => {
  const cases: [string, string, string][] = [
    ["/app/goedkeuringen", "Mijn werk", "Goedkeuringen"],
    ["/app/initiatieven", "Initiatieven", "Overzicht"],
    ["/app/events/abc", "Initiatieven", "Events"],
    ["/app/campagnes", "Initiatieven", "Campagnes"],
    ["/app/relaties", "Relaties", "Overzicht"],
    ["/app/sponsors/abc", "Relaties", "Sponsors & CRM"],
    ["/app/community", "Relaties", "Community & vrijwilligers"],
    ["/app/taken", "Mijn werk", "Taken"],
    ["/app/social", "Content & social", "Social planning"],
    ["/app/nieuwsbrieven", "E-mail & nieuwsbrieven", "Nieuwsbrieven"],
    ["/app/documenten", "Kennis & documenten", "Documenten & Drive"],
    ["/app/rapportage/sponsors/abc", "Rapportage", "Sponsors"],
    ["/app/rapportage", "Rapportage", "Overzicht & KPI"],
    ["/app/administratie/systeemstatus", "Integraties & systeemstatus", "Systeemstatus"],
    ["/app/beheer/rechten", "Gebruikers & rechten", "Rechtencontrole"],
    ["/app/beheer/import", "Instellingen & import", "CSV-import"],
    ["/app/activiteit", "Historiek & archief", "Activiteit"],
  ];
  for (const [path, item, tab] of cases) {
    const view = await render(path);
    assert.equal(view.activeItem, item, `${path} → menu-item`);
    assert.equal(view.activeHrefs.length, 1, `${path} → precies één actief menu-item`);
    assert.deepEqual(view.tabs.filter(entry => entry.current).map(entry => entry.label), [tab], `${path} → tabblad`);
  }
});

test("VZW-administratie blijft los van systeemstatus", async () => {
  const view = await render("/app/administratie");
  assert.equal(view.activeItem, "VZW-administratie");
  assert.deepEqual(view.tabs, []);
});

test("tabbladen respecteren rollen", async () => {
  const member = await render("/app/rapportage/social", "member");
  assert.deepEqual(member.tabs.map(tab => tab.label), ["Social", "Sponsors", "Streamers"]);
  assert.equal(member.items.find(item => item.label === "Rapportage")?.href, "/app/rapportage/social", "leden landen op een rapport dat ze mogen zien");
  const admin = await render("/app/rapportage/social", "admin");
  assert.equal(admin.items.find(item => item.label === "Rapportage")?.href, "/app/rapportage");
  const volunteer = await render("/app/kennisbank", "volunteer");
  assert.equal(volunteer.activeItem, "Kennis & documenten");
  assert.deepEqual(volunteer.tabs, [], "één zichtbaar tabblad geeft geen tabbalk");
  assert.ok(!volunteer.items.some(item => item.label === "Rapportage"));
});

test("knop Nieuw toont alleen toegestane snelle acties", async () => {
  const admin = await render("/app");
  assert.deepEqual(admin.quick, ["Taak", "Idee of aanvraag", "Kost indienen", "Project", "Event", "Campagne"]);
  const volunteer = await render("/app", "volunteer");
  assert.deepEqual(volunteer.quick, ["Taak", "Kost indienen"]);
});
