import {hasPermission} from "@/lib/permissions";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requirePermission } from "@/lib/auth-context";
import { ticketStatuses, ticketLinkLabels, ticketDeliveryLabels, ticketErrors } from "@/lib/tickets";
import { retryTicketCleanup, setTicketNoticeChannel } from "./actions";
import { WorkspaceArchiveForm } from "@/components/workspace-archive-form";
import { workspaceArchiveMessages } from "@/lib/workspace-archive";

export default async function Tickets({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase, membership } = await requirePermission("manageTickets");
  const params = await searchParams;
  const status = Object.hasOwn(ticketStatuses, params.status ?? "") ? params.status : undefined;
  const page = Math.min(1000, Math.max(1, Number.parseInt(params.pagina ?? "1", 10) || 1));
  const archived = params.archief === "1";
  const archiveQuery = archived ? "&archief=1" : "";
  let query = supabase.from("support_tickets_workspace").select("id,subject,status,link_status,created_at,archive_version,channel", { count: "exact" })
    .eq("organization_id", membership.organization_id).order("created_at", { ascending: false }).order("id").range((page-1)*25,page*25-1);
  query = archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  if (status) query = query.eq("status", status);
  const canConfigure = hasPermission(membership,"manageDiscordBot");
  const [tickets, cleanup, servers, channels] = await Promise.all([query, supabase.from("support_ticket_deliveries").select("id,state,last_error")
    .eq("organization_id",membership.organization_id).is("ticket_id",null).eq("kind","delete_thread").neq("state","delivered").order("created_at").limit(50),
    canConfigure ? supabase.from("discord_bot_servers").select("id,name,ticket_notice_channel_id").eq("organization_id",membership.organization_id).order("name") : Promise.resolve({ data: [] as {id:string;name:string;ticket_notice_channel_id:string|null}[], error: null }),
    canConfigure ? supabase.from("discord_bot_channels").select("server_id,channel_id,name,permissions_ok").eq("organization_id",membership.organization_id).order("name") : Promise.resolve({ data: [] as {server_id:string;channel_id:string;name:string;permissions_ok:boolean}[], error: null })]);
  return <AppShell active="Discordtickets">
    <header className="topbar module-top"><div><p>RELATIES & COMMUNITY</p><h1>Tickets</h1></div>{hasPermission(membership,"manageDiscordBot")&&<Link className="secondary" href="/app/beheer/discordbot">Botinstellingen</Link>}</header>
    <div className="module-body ticket-overview">
      <p className="lead">Nieuwe tickets komen binnen via de ticketpagina (<Link href="/tickets">/tickets</Link>); het hele gesprek blijft hier. De melder krijgt een Discord-DM als je op zijn antwoord wacht en wanneer je het ticket afsluit. Lopende Discordtickets werken af zoals voorheen. Gesloten tickets en gesprekken worden 180 dagen na sluiten verwijderd.</p>
      <p className="muted">Archiveren verplaatst alleen het ticket uit dit overzicht. Het sluit het gesprek niet en verandert de bewaartermijn niet. Een nieuw bericht van de aanvrager zet het ticket terug bij Actief.</p>
      <nav className="ticket-toolbar" aria-label="Ticketweergave"><Link className="secondary" href="/app/tickets" aria-current={!archived ? "page" : undefined}>Actief</Link><Link className="secondary" href="/app/tickets?archief=1" aria-current={archived ? "page" : undefined}>Archief</Link></nav>
      {params.archief_melding && workspaceArchiveMessages[params.archief_melding] && <p role="status" className={["archived", "restored"].includes(params.archief_melding) ? "success" : "error-note"}>{workspaceArchiveMessages[params.archief_melding]}</p>}
      {(tickets.error || cleanup.error) && <p className="error-note">Tickets konden niet worden geladen. Controleer de inrichting van de ticketmodule.</p>}
      {params.fout && <p className="error-note">{ticketErrors[params.fout] ?? ticketErrors.upstream_unavailable}</p>}
      <form className="panel ticket-toolbar">{archived && <input type="hidden" name="archief" value="1"/>}<label>Status<select name="status" defaultValue={status ?? ""}><option value="">Alle statussen</option>{Object.entries(ticketStatuses).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><button className="secondary">Filteren</button>{status && <Link className="ticket-reset" href={archived ? "/app/tickets?archief=1" : "/app/tickets"}>Filter wissen</Link>}</form>
      <section className="panel ticket-list-panel"><div className="ticket-section-heading"><div><span className="eyebrow">OVERZICHT</span><h2>{archived ? "Tickets · Archief" : "Tickets"}</h2></div><span className="ticket-count">{tickets.count ?? 0} tickets</span></div><div className="table-wrap"><table className="ticket-table"><thead><tr><th>Onderwerp</th><th>Status</th><th>Kanaal</th><th>Aangemaakt</th><th>Actie</th></tr></thead><tbody>
        {(tickets.data ?? []).map(t=><tr key={t.id}><td><Link href={`/app/tickets/${t.id}`}>{t.subject}</Link></td><td><span className={"ticket-status ticket-status-"+t.status}>{ticketStatuses[t.status as keyof typeof ticketStatuses]}</span></td><td><span className="ticket-link-state">{t.channel==="web"?"Web":`Discord · ${ticketLinkLabels[t.link_status]}`}</span></td><td>{new Date(t.created_at).toLocaleString("nl-BE",{timeZone:"Europe/Brussels"})}</td><td><WorkspaceArchiveForm entity="ticket" id={t.id} version={t.archive_version} archived={archived}/></td></tr>)}
      </tbody></table></div>{!tickets.error && !tickets.data?.length && <div className="ticket-empty"><strong>Geen tickets gevonden</strong><p>{status ? "Kies een andere status of wis het filter." : "Nieuwe tickets verschijnen hier zodra iemand er een indient via /tickets."}</p></div>}
      <nav aria-label="Ticketpagina’s" className="ticket-toolbar ticket-pagination">{page>1 && <Link className="secondary" href={`?pagina=${page-1}&status=${status??""}${archiveQuery}`}>Vorige</Link>}{page*25<(tickets.count??0) && <Link className="secondary" href={`?pagina=${page+1}&status=${status??""}${archiveQuery}`}>Volgende</Link>}</nav></section>
      {canConfigure && <section className="panel ticket-notice-settings"><details><summary>Meldingskanaal voor het ticketteam</summary><p>Bij een nieuw ticket of een antwoord van een melder plaatst de bot een kort bericht met link in dit vaste kanaal. Er worden geen kanalen per ticket meer aangemaakt.</p>{params.kanaal && <p role="status" className={params.kanaal==="ok"?"success":"error-note"}>{params.kanaal==="ok"?"Meldingskanaal opgeslagen.":"Het kanaal kon niet worden opgeslagen. Laat de bot eerst de kanalen controleren."}</p>}{(servers.data??[]).map(server=><form action={setTicketNoticeChannel} className="ticket-toolbar" key={server.id}><input type="hidden" name="server_id" value={server.id}/><label>{server.name}<select name="channel_id" defaultValue={server.ticket_notice_channel_id??""}><option value="">Geen teammeldingen op Discord</option>{(channels.data??[]).filter(c=>c.server_id===server.id).map(c=><option key={c.channel_id} value={c.channel_id}>#{c.name}{c.permissions_ok?"":" (rechten ontbreken)"}</option>)}</select></label><button className="secondary">Opslaan</button></form>)}{!servers.data?.length && <p>Nog geen Discordserver gekoppeld.</p>}</details></section>}
      {!!cleanup.data?.length && <section className="panel ticket-cleanup"><h2>Discordverwijdering</h2><p>De ticketinhoud is verwijderd. Deze opdrachten bevatten uitsluitend technische IDs.</p>{cleanup.data.map(d=><form action={retryTicketCleanup} className="ticket-toolbar" key={d.id}><input type="hidden" name="delivery_id" value={d.id}/><span>{ticketDeliveryLabels[d.state]} {d.last_error && `(${d.last_error})`}</span>{["failed","uncertain"].includes(d.state) && <button className="secondary">Herstel controleren</button>}</form>)}</section>}
    </div>
  </AppShell>;
}
