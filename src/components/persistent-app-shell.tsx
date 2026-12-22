"use client";

import Image from "next/image";
import Link from "next/link";
import {
  Archive, BarChart3, Bell, BookOpen, Bot, Boxes, Gift, CalendarDays, CheckCircle2,
  ChevronDown, CircleDollarSign, CircleUserRound, Clapperboard, CloudCog,
  FolderKanban, Handshake, Inbox, ListChecks, Landmark, LayoutDashboard, LogOut,
  Coins, Mail, Menu, CircleHelp, Plus, Radio, ShieldCheck, ShoppingBag, Sparkles, Ticket, UserRoundSearch, Users,
} from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { AppShellData } from "@/lib/app-shell-context";
import { signOut } from "@/app/auth/actions";
import { GlobalSearchTrigger } from "@/components/global-search-trigger";
import {
  type Capability,
  type FinanceRole,
  type OrganizationRole,
} from "@/lib/permissions";

type NavigationItem = {
  label: string;
  href: string;
  icon: ComponentType<{ size?: number }>;
  roles?: OrganizationRole[];
  financeRoles?: FinanceRole[];
  /** Ook zichtbaar voor wie dit recht heeft via een toegangsprofiel. */
  capabilities?: Capability[];
  counter?: "inbox" | "approvals" | "tickets";
  tickets?: boolean;
  discordbot?: boolean;
  streamkit?: boolean;
  /** Page `active` labels that highlight this item (merged pages). */
  aliases?: string[];
  /** Extra URL prefixes that belong to this item. */
  paths?: string[];
  /** Landing page for members who cannot open `href`. */
  memberHref?: string;
};
type NavigationGroup = {
  label: string;
  icon: ComponentType<{ size?: number }>;
  items: NavigationItem[];
};

type SectionTab = {
  label: string;
  href: string;
  /** Labels that pages pass as `active` and that belong to this tab. */
  matches: string[];
  roles?: OrganizationRole[];
  capabilities?: Capability[];
};

const navigationGroups: NavigationGroup[] = [
  {
    label: "Mijn werk",
    icon: LayoutDashboard,
    items: [
      { label: "Mijn werk", href: "/app/taken", icon: CheckCircle2, counter: "approvals", aliases: ["Goedkeuringen"], paths: ["/app/goedkeuringen"] },
      { label: "Inbox", href: "/app/inbox", icon: Inbox, roles: ["admin", "board", "member"], counter: "inbox" },
      { label: "Kalender", href: "/app/kalender", icon: CalendarDays },
    ],
  },
  {
    label: "Werkplan",
    icon: FolderKanban,
    items: [
      { label: "Initiatieven", href: "/app/initiatieven", icon: FolderKanban, roles: ["admin", "board", "member"], capabilities: ["manageProjects", "manageEvents"], aliases: ["Projecten", "Events", "Campagnes"], paths: ["/app/projecten", "/app/events", "/app/campagnes"] },
      { label: "Content & social", href: "/app/content", icon: Clapperboard, roles: ["admin", "board", "member"], capabilities: ["manageContent"], aliases: ["Content", "Social planning"], paths: ["/app/social"] },
      { label: "Shop & merchandise", href: "/app/shop", icon: ShoppingBag, roles: ["admin", "board", "member"] },
    ],
  },
  {
    label: "Relaties & community",
    icon: Handshake,
    items: [
      { label: "Relaties", href: "/app/relaties", icon: UserRoundSearch, roles: ["admin", "board", "member"], aliases: ["Community & vrijwilligers", "Sponsors & CRM"], paths: ["/app/community", "/app/sponsors"] },
      { label: "E-mail & nieuwsbrieven", href: "/app/communicatie", icon: Mail, roles: ["admin", "board", "member"], aliases: ["Communicatie", "Nieuwsbrieven"], paths: ["/app/nieuwsbrieven"] },
      { label: "Tickets", href: "/app/tickets", icon: Ticket, tickets: true, counter: "tickets", aliases: ["Discordtickets"] },
      { label: "BESC Bucks en XP", href: "/app/bucks", icon: Coins },
    ],
  },
  {
    label: "Organisatie",
    icon: Landmark,
    items: [
      { label: "Vergaderingen & besluiten", href: "/app/vergaderingen", icon: Landmark, roles: ["admin", "board", "member"] },
      { label: "VZW-administratie", href: "/app/administratie", icon: Landmark, roles: ["admin", "board"] },
      { label: "Financiën", href: "/app/financien", icon: CircleDollarSign, roles: ["admin", "board"], financeRoles: ["submitter", "approver", "treasurer", "approver_treasurer"] },
      { label: "Materialen & resources", href: "/app/materialen", icon: Boxes, roles: ["admin", "board", "member"], capabilities: ["manageEvents"] },
      { label: "Give-aways", href: "/app/giveaways", icon: Gift, roles: ["admin", "board", "member"], capabilities: ["manageEvents"] },
      { label: "Kennis & documenten", href: "/app/kennisbank", icon: BookOpen, aliases: ["Kennisbank", "Documenten & Drive"], paths: ["/app/documenten"] },
    ],
  },
  {
    label: "Inzichten",
    icon: BarChart3,
    items: [
      { label: "Rapportage", href: "/app/rapportage", memberHref: "/app/rapportage/social", icon: BarChart3, roles: ["admin", "board", "member"], aliases: ["Rapportage & KPI", "Social inzichten", "Management overzicht", "Sponsorrapportage", "Streamerrapportage"] },
      { label: "AI-opdrachten", href: "/app/ai-hub/agents", icon: Bot, roles: ["admin", "board"] },
    ],
  },
  {
    label: "Beheer",
    icon: ShieldCheck,
    items: [
      { label: "Discordbot", href: "/app/beheer/discordbot", icon: Bot, discordbot: true },
      { label: "Streamkit", href: "/app/beheer/streamkit", icon: Radio, streamkit: true },
      { label: "Integraties & systeemstatus", href: "/app/integraties", icon: CloudCog, roles: ["admin"], aliases: ["Integraties", "Systeemstatus"], paths: ["/app/administratie/systeemstatus"] },
      { label: "Gebruikers & rechten", href: "/app/beheer/gebruikers", icon: Users, roles: ["admin"], aliases: ["Gebruikers & toegang", "Rechtencontrole"], paths: ["/app/beheer/rechten"] },
      { label: "Instellingen & import", href: "/app/beheer/keuzevelden", icon: ListChecks, roles: ["admin"], aliases: ["Keuzevelden", "CSV-import"], paths: ["/app/beheer/import"] },
      { label: "Historiek & archief", href: "/app/archief", memberHref: "/app/historiek", icon: Archive, roles: ["admin", "board", "member"], aliases: ["Archief", "Historiek", "Activiteit"], paths: ["/app/historiek", "/app/activiteit"] },
    ],
  },
];

/**
 * Merged menu items show their former pages as tabs. The URLs stay the same,
 * so existing links in Discord, Drive and e-mail keep working.
 */
const sectionTabSets: { label: string; tabs: SectionTab[] }[] = [
  { label: "Initiatieven", tabs: [
    { label: "Overzicht", href: "/app/initiatieven", matches: ["Initiatieven"], roles: ["admin", "board", "member"], capabilities: ["manageProjects", "manageEvents"] },
    { label: "Projecten", href: "/app/projecten", matches: ["Projecten"], roles: ["admin", "board", "member"], capabilities: ["manageProjects"] },
    { label: "Events", href: "/app/events", matches: ["Events"], roles: ["admin", "board", "member"], capabilities: ["manageEvents"] },
    { label: "Campagnes", href: "/app/campagnes", matches: ["Campagnes"], roles: ["admin", "board", "member"], capabilities: ["manageProjects"] },
  ] },
  { label: "Mijn werk", tabs: [
    { label: "Taken", href: "/app/taken", matches: ["Mijn werk"] },
    { label: "Goedkeuringen", href: "/app/goedkeuringen", matches: ["Goedkeuringen"], roles: ["admin", "board", "member"] },
    { label: "Meldingen", href: "/app/meldingen", matches: ["Meldingen"] },
  ] },
  { label: "Relaties", tabs: [
    { label: "Overzicht", href: "/app/relaties", matches: ["Relaties"], roles: ["admin", "board", "member"] },
    { label: "Community & vrijwilligers", href: "/app/community", matches: ["Community & vrijwilligers"], roles: ["admin", "board", "member"] },
    { label: "Sponsors & CRM", href: "/app/sponsors", matches: ["Sponsors & CRM"], roles: ["admin", "board", "member"] },
  ] },
  { label: "Content & social", tabs: [
    { label: "Content", href: "/app/content", matches: ["Content"] },
    { label: "Social planning", href: "/app/social", matches: ["Social planning"] },
  ] },
  { label: "E-mail & nieuwsbrieven", tabs: [
    { label: "E-mailcommunicatie", href: "/app/communicatie", matches: ["Communicatie"] },
    { label: "Nieuwsbrieven", href: "/app/nieuwsbrieven", matches: ["Nieuwsbrieven"] },
  ] },
  { label: "Kennis & documenten", tabs: [
    { label: "Kennisbank", href: "/app/kennisbank", matches: ["Kennisbank"] },
    { label: "Documenten & Drive", href: "/app/documenten", matches: ["Documenten & Drive"], roles: ["admin", "board", "member"] },
  ] },
  { label: "Rapportage", tabs: [
    { label: "Overzicht & KPI", href: "/app/rapportage", matches: ["Rapportage & KPI"], roles: ["admin", "board"] },
    { label: "Social", href: "/app/rapportage/social", matches: ["Social inzichten"], roles: ["admin", "board", "member"] },
    { label: "Management", href: "/app/rapportage/management", matches: ["Management overzicht"], roles: ["admin", "board"] },
    { label: "Sponsors", href: "/app/rapportage/sponsors", matches: ["Sponsorrapportage"], roles: ["admin", "board", "member"] },
    { label: "Streamers", href: "/app/rapportage/creators", matches: ["Streamerrapportage"], roles: ["admin", "board", "member"] },
  ] },
  { label: "Integraties & systeemstatus", tabs: [
    { label: "Integraties", href: "/app/integraties", matches: ["Integraties"], roles: ["admin"] },
    { label: "Systeemstatus", href: "/app/administratie/systeemstatus", matches: ["Systeemstatus"], roles: ["admin"] },
  ] },
  { label: "Gebruikers & rechten", tabs: [
    { label: "Gebruikers & toegang", href: "/app/beheer/gebruikers", matches: ["Gebruikers & toegang"], roles: ["admin"] },
    { label: "Rechtencontrole", href: "/app/beheer/rechten", matches: ["Rechtencontrole"], roles: ["admin"] },
  ] },
  { label: "Instellingen & import", tabs: [
    { label: "Keuzevelden", href: "/app/beheer/keuzevelden", matches: ["Keuzevelden"], roles: ["admin"] },
    { label: "CSV-import", href: "/app/beheer/import", matches: ["CSV-import"], roles: ["admin"] },
  ] },
  { label: "Historiek & archief", tabs: [
    { label: "Archief", href: "/app/archief", matches: ["Archief"], roles: ["admin", "board"], capabilities: ["manageOrganization"] },
    { label: "Historiek", href: "/app/historiek", matches: ["Historiek"], roles: ["admin", "board", "member"] },
    { label: "Activiteit", href: "/app/activiteit", matches: ["Activiteit"], roles: ["admin", "board", "member"] },
  ] },
];

type QuickAction = { label: string; href: string; roles?: OrganizationRole[]; financeRoles?: FinanceRole[]; capabilities?: Capability[] };
const quickActions: QuickAction[] = [
  { label: "Taak", href: "/app/taken?nieuw=1" },
  { label: "Idee of aanvraag", href: "/app/inbox?nieuw=1", roles: ["admin", "board", "member"] },
  { label: "Kost indienen", href: "/app/financien?nieuw=kost" },
  { label: "Project", href: "/app/projecten?nieuw=1", roles: ["admin", "board", "member"], capabilities: ["manageProjects"] },
  { label: "Event", href: "/app/events?nieuw=1", roles: ["admin", "board", "member"], capabilities: ["manageEvents"] },
  { label: "Campagne", href: "/app/campagnes?nieuw=1", roles: ["admin", "board", "member"], capabilities: ["manageProjects"] },
];

const helpSearchByActive: Record<string, string> = {
  Home: "Start hier",
  Meldingen: "Meldingen",
  "Mijn werk": "Taken",
  Inbox: "Inbox",
  Kalender: "Calendar",
  Goedkeuringen: "Goedkeuringen",
  Initiatieven: "Projecten",
  Projecten: "Projecten",
  Events: "Events",
  Campagnes: "Campagnes",
  "Social planning": "Social planning",
  Relaties: "Community",
  "Community & vrijwilligers": "Community",
  "Sponsors & CRM": "Sponsors",
  Communicatie: "E-mail",
  Content: "Content",
  "Shop & merchandise": "Shop",
  Nieuwsbrieven: "Nieuwsbrieven",
  "AI-opdrachten": "AI-opdrachten AI Hub agents",
  "Vergaderingen & besluiten": "Vergaderingen",
  "VZW-administratie": "VZW-administratie",
  "Financiën": "Financien",
  "Materialen & resources": "Materialen resources inventaris",
  "Give-aways": "Give-aways",
  Kennisbank: "Start hier",
  "Rapportage & KPI": "Rapportage",
  "Documenten & Drive": "Drive",
  Integraties: "Integraties",
  Systeemstatus: "Systeemstatus",
  Rechtencontrole: "Rollen rechten",
  Archief: "Archiveren",
  Historiek: "Historiek",
  Activiteit: "Activiteit",
  "Gebruikers & toegang": "Rollen rechten",
  Account: "Account",
};

function helpHref(active: string) {
  if (["Rechtencontrole", "Gebruikers & toegang"].includes(active)) return "https://github.com/Belgian-Streamers-Community/besc-commandcenter/blob/main/docs/wiki/Rollen-en-profielen.md";
  const query = helpSearchByActive[active] || active || "Start hier";
  return `/app/kennisbank?zoeken=${encodeURIComponent(query)}`;
}

function canSeeItem(item: NavigationItem, role: OrganizationRole, financeRole: FinanceRole, canManageTickets: boolean, canManageDiscordBot: boolean, canSeeStreamkit = false, capabilities: readonly Capability[] = []) {
  if (item.discordbot) return canManageDiscordBot;
  if (item.streamkit) return canSeeStreamkit;
  if (item.tickets) return canManageTickets;
  if (!item.roles && !item.financeRoles) return true;
  return Boolean(item.roles?.includes(role) || item.financeRoles?.includes(financeRole) || item.capabilities?.some((capability) => capabilities.includes(capability)));
}


function canSeeRoles(roles: OrganizationRole[] | undefined, role: OrganizationRole, financeRoles?: FinanceRole[], financeRole?: FinanceRole, required?: Capability[], capabilities: readonly Capability[] = []) {
  if (!roles && !financeRoles) return true;
  return Boolean(roles?.includes(role) || (financeRole && financeRoles?.includes(financeRole)) || required?.some((capability) => capabilities.includes(capability)));
}

function isItemActive(item: NavigationItem, active: string) {
  return item.label === active || Boolean(item.aliases?.includes(active));
}

function itemHref(item: NavigationItem, role: OrganizationRole) {
  return item.memberHref && (role === "member" || role === "volunteer") ? item.memberHref : item.href;
}

export function sectionTabsFor(active: string, role: OrganizationRole, capabilities: readonly Capability[] = []) {
  const set = sectionTabSets.find(entry => entry.tabs.some(tab => tab.matches.includes(active)));
  if (!set) return null;
  const tabs = set.tabs.filter(tab => canSeeRoles(tab.roles, role, undefined, undefined, tab.capabilities, capabilities));
  return tabs.length > 1 ? { label: set.label, tabs } : null;
}

function SectionTabs({ active, role, capabilities = [] }: { active: string; role: OrganizationRole; capabilities?: readonly Capability[] }) {
  const section = sectionTabsFor(active, role, capabilities);
  if (!section) return null;
  return (
    <nav className="finance-section-nav section-tabs" aria-label={`${section.label}: onderdelen`}>
      {section.tabs.map(tab => {
        const current = tab.matches.includes(active);
        return <Link className={current ? "active" : ""} aria-current={current ? "page" : undefined} href={tab.href} key={tab.href}>{tab.label}</Link>;
      })}
    </nav>
  );
}

function QuickCreate({ role, financeRole, capabilities = [] }: { role: OrganizationRole; financeRole: FinanceRole; capabilities?: readonly Capability[] }) {
  const actions = quickActions.filter(action => canSeeRoles(action.roles, role, action.financeRoles, financeRole, action.capabilities, capabilities));
  if (!actions.length) return null;
  return (
    <details className="quick-create-menu">
      <summary><Plus size={17}/><span>Nieuw</span></summary>
      <div className="quick-create-menu-items" role="menu" aria-label="Snel iets nieuws aanmaken">
        {actions.map(action => <Link role="menuitem" href={action.href} key={action.href}>{action.label}</Link>)}
      </div>
    </details>
  );
}

function Navigation({
  active,
  role,
  financeRole,
  inboxCount,
  approvalCount,
  ticketCount,
  canManageTickets,
  canManageDiscordBot,
  canSeeStreamkit = false,
  capabilities = [],
}: {
  active: string;
  role: OrganizationRole;
  financeRole: FinanceRole;
  inboxCount: number;
  approvalCount: number;
  ticketCount: number;
  canManageTickets: boolean;
  canManageDiscordBot: boolean;
  canSeeStreamkit?: boolean;
  capabilities?: readonly Capability[];
}) {
  return (
    <nav className="navigation-groups" aria-label="Hoofdnavigatie">
      {navigationGroups.map((group, index) => {
        const items = group.items.filter((item) => canSeeItem(item, role, financeRole, canManageTickets, canManageDiscordBot, canSeeStreamkit, capabilities));
        const containsActive = items.some((item) => isItemActive(item, active));
        if (!items.length) return null;
        const GroupIcon = group.icon;
        return (
          <NavigationGroupDisclosure initiallyOpen={index === 0} containsActive={containsActive} label={group.label} key={group.label}>
            <summary>
              <span><GroupIcon size={16}/>{group.label}</span>
              <ChevronDown className="group-chevron" size={15}/>
            </summary>
            <div className="navigation-items">
              {items.map((item) => {
                const Icon = item.icon;
                const count = item.counter === "inbox" ? inboxCount : item.counter === "approvals" ? approvalCount : item.counter === "tickets" ? ticketCount : 0;
                return (
                  <Link className={isItemActive(item, active) ? "active" : ""} href={itemHref(item, role)} aria-current={isItemActive(item, active) ? "page" : undefined} key={`${group.label}:${item.label}:${item.href}`}>
                    <Icon size={17}/>
                    <span>{item.label}</span>
                    {count > 0 && <b title={item.counter === "tickets" ? `${count} open tickets` : undefined}>{count > 99 ? "99+" : count}</b>}
                  </Link>
                );
              })}
            </div>
          </NavigationGroupDisclosure>
        );
      })}
    </nav>
  );
}

function PrimaryNavigation({
  active,
  notificationCount,
}: {
  active: string;
  notificationCount: number;
}) {
  return (
    <nav className="sidebar-primary" aria-label="Snelle navigatie">
      <Link className={active === "Meldingen" ? "active" : ""} href="/app/meldingen">
        <Bell size={17}/><span>Meldingen</span>
        {notificationCount > 0 && <b>{notificationCount > 99 ? "99+" : notificationCount}</b>}
      </Link>
      <span className="sidebar-divider" aria-hidden="true"/>
      <Link className={active === "Home" ? "active" : ""} href="/app">
        <Sparkles size={17}/><span>Home</span>
      </Link>
    </nav>
  );
}


function NavigationGroupDisclosure({ children, initiallyOpen, containsActive, label }: {
  children: ReactNode; initiallyOpen: boolean; containsActive: boolean; label: string;
}) {
  const [initialOpen] = useState(initiallyOpen || containsActive);
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (containsActive && disclosure.current) disclosure.current.open = true; }, [containsActive]);
  return <details className="navigation-group" aria-label={label} ref={disclosure} open={initialOpen}>{children}</details>;
}

const PageContext = createContext<((data: AppShellData, active: string, pathname: string) => void) | null>(null);

export function AppShellPageContext({ data, active }: { data: AppShellData; active: string }) {
  const update = useContext(PageContext);
  const pathname = usePathname();
  useLayoutEffect(() => { update?.(data, active, pathname); }, [update, data, active, pathname]);
  return null;
}

function activeForPath(pathname: string) {
  if (pathname === "/app") return "Home";
  if (pathname.startsWith("/app/account")) return "Account";
  if (pathname.startsWith("/app/meldingen")) return "Meldingen";
    if (pathname.startsWith("/app/zoeken")) return "Zoeken";
  const matches = (prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/");
  // Tabs first: they name the exact former page (e.g. "Goedkeuringen" inside "Mijn werk").
  const candidates = [
    ...sectionTabSets.flatMap(set => set.tabs).map(tab => ({ label: tab.matches[0], prefix: tab.href })),
    ...navigationGroups.flatMap(group => group.items).flatMap(item => [item.href, ...(item.paths || [])].map(prefix => ({ label: item.label, prefix }))),
  ];
  return candidates
    .filter(candidate => !candidate.prefix.includes("?") && matches(candidate.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0]?.label || "Home";
}

export function PersistentAppShell({ children, initialData }: { children: ReactNode; initialData: AppShellData }) {
  const pathname = usePathname();
  const [page, setPage] = useState<{ data: AppShellData; active: string; pathname: string } | null>(null);
  const update = useState(() => (data: AppShellData, active: string, pathname: string) => setPage({ data, active, pathname }))[0];
  const data = page?.data || initialData;
  const active = page?.pathname === pathname ? page.active : activeForPath(pathname);
  const { membershipRole, financeRole, name, role, inboxCount, notificationCount, approvalCount, ticketCount } = data;
  const mobileNavigation = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (mobileNavigation.current) mobileNavigation.current.open = false; }, [pathname]);
  return (
    <PageContext.Provider value={update}>
    <main className="app-shell" data-role={membershipRole} data-active={active} data-theme={data.theme}>
      <aside className="sidebar">
        <Link className="brand" href="/app" aria-label="BESC Command Center home">
          <Image src="/besc-logo.png" width={875} height={286} priority alt="BESC"/>
          <span>Command Center</span>
        </Link>
        <PrimaryNavigation active={active} notificationCount={notificationCount ?? 0}/>
        <Navigation capabilities={data.capabilities ?? []} canManageTickets={data.canManageTickets} canManageDiscordBot={data.canManageDiscordBot} canSeeStreamkit={data.canSeeStreamkit} active={active} role={membershipRole} financeRole={financeRole} inboxCount={inboxCount ?? 0} approvalCount={approvalCount ?? 0} ticketCount={ticketCount ?? 0}/>
        <div className="sidebar-utility">
          <QuickCreate role={membershipRole} financeRole={financeRole} capabilities={data.capabilities ?? []}/>
          <Link className="context-help-link" href={helpHref(active)}>
            <CircleHelp size={17}/><span>Help bij deze pagina</span>
          </Link>
          <Link className="context-help-link" href="/tickets">
            <Ticket size={17}/><span>Ticket indienen</span>
          </Link>
          <GlobalSearchTrigger active={active === "Zoeken"}/>
        </div>
        <div className="user">
          <Link className={`user-profile-link ${active === "Account" ? "active" : ""}`} href="/app/account" aria-label="Mijn account openen">
            <div className="avatar">{name.slice(0, 2).toUpperCase()}</div>
            <div><strong>{name}</strong><span>{role}</span></div>
            <CircleUserRound size={17}/>
          </Link>
          <form action={signOut}>
            <button className="logout-button" title="Uitloggen" aria-label="Uitloggen"><LogOut size={16}/></button>
          </form>
        </div>
      </aside>
      <details className="mobile-navigation" ref={mobileNavigation} onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}>
        <summary><Menu size={18}/><span>Menu</span></summary>
        <div className="mobile-navigation-panel">
          <div className="mobile-navigation-brand">
            <Image src="/besc-logo.png" width={875} height={286} alt="BESC"/>
            <span>{name} · {role}</span>
          </div>
          <PrimaryNavigation active={active} notificationCount={notificationCount ?? 0}/>
          <Navigation capabilities={data.capabilities ?? []} canManageTickets={data.canManageTickets} canManageDiscordBot={data.canManageDiscordBot} canSeeStreamkit={data.canSeeStreamkit} active={active} role={membershipRole} financeRole={financeRole} inboxCount={inboxCount ?? 0} approvalCount={approvalCount ?? 0} ticketCount={ticketCount ?? 0}/>
          <div className="mobile-navigation-search">
            <QuickCreate role={membershipRole} financeRole={financeRole} capabilities={data.capabilities ?? []}/>
            <Link className="context-help-link" href={helpHref(active)}>
              <CircleHelp size={17}/>Help bij deze pagina
            </Link>
            <Link className="context-help-link" href="/tickets">
              <Ticket size={17}/>Ticket indienen
            </Link>
            <GlobalSearchTrigger active={active === "Zoeken"}/>
          </div>
          <Link className={active === "Account" ? "active" : ""} href="/app/account">
            <CircleUserRound size={17}/>Mijn account
          </Link>
          <form action={signOut}><button><LogOut size={16}/>Uitloggen</button></form>
        </div>
      </details>
      <section className="workspace"><SectionTabs active={active} role={membershipRole} capabilities={data.capabilities ?? []}/>{children}</section>
    </main>
    </PageContext.Provider>
  );
}
