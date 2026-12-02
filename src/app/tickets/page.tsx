import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { webTicketErrors, webTicketStatus, type WebTicketType } from "@/lib/web-tickets";
import { continueWithDiscord, linkDiscordForTickets } from "./actions";

type TicketSummary = { id: string; subject: string; status: string; typeName: string | null; createdAt: string; lastMessageAt: string | null };
const date = (value: string) => new Date(value).toLocaleString("nl-BE", { timeZone: "Europe/Brussels", dateStyle: "medium", timeStyle: "short" });

export default async function TicketsHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const error = query.fout ? <p className="error-note" role="alert">{webTicketErrors[query.fout] ?? webTicketErrors.upstream_unavailable}</p> : null;

  if (!user) {
    return <>
      <div className="portal-intro"><span>BESC SUPPORT</span><h1>Een ticket indienen</h1>
        <p>Vraag, probleem of voorstel voor het BESC-team? Dien een ticket in. Je volgt alles op deze pagina en krijgt een Discord-bericht wanneer we je antwoord nodig hebben of je ticket afsluiten.</p></div>
      {error}
      <section className="portal-panel web-ticket-login">
        <h2>Aanmelden</h2>
        <p>Je hebt een BESC-account met gekoppelde Discord nodig. Met Discord maak je dat in één stap aan.</p>
        <form action={continueWithDiscord}><button className="discord-button">Doorgaan met Discord</button></form>
        <p className="web-ticket-small">Heb je al een account met e-mail? <Link href="/login?volgende=/tickets">Log daarmee in</Link> en koppel daarna Discord.</p>
      </section>
    </>;
  }

  const [list, types] = await Promise.all([supabase.rpc("web_ticket_list"), supabase.rpc("web_ticket_types")]);
  const data = list.data as { discordLinked: boolean; tickets: TicketSummary[] } | null;
  const available = (types.data ?? []) as WebTicketType[];
  const tickets = data?.tickets ?? [];
  const open = tickets.filter(ticket => ticket.status !== "closed");
  const closed = tickets.filter(ticket => ticket.status === "closed");

  return <>
    <div className="portal-intro"><span>BESC SUPPORT</span><h1>Jouw tickets</h1>
      <p>Hier dien je een ticket in en volg je het gesprek met het BESC-team. Alle communicatie blijft op deze pagina.</p></div>
    {error}
    {(list.error || types.error) && <p className="error-note">Je tickets konden niet volledig worden geladen. Vernieuw de pagina.</p>}
    {data && !data.discordLinked && (
      <section className="portal-panel web-ticket-link">
        <h2>Koppel eerst je Discord-account</h2>
        <p>We sturen je een Discord-bericht als we je antwoord nodig hebben of als je ticket afgesloten is. Daarom is een gekoppeld Discord-account verplicht.</p>
        <form action={linkDiscordForTickets}><button className="discord-button">Discord koppelen</button></form>
      </section>
    )}
    {data?.discordLinked && (
      <section className="portal-panel">
        <h2>Nieuw ticket</h2>
        {available.length ? <div className="web-ticket-types">{available.map(type => (
          <Link className="web-ticket-type" href={`/tickets/nieuw?type=${type.revisionId}`} key={type.revisionId}>
            <strong>{type.name}</strong>{type.description && <span>{type.description}</span>}
          </Link>))}</div> : <p>Er zijn op dit moment geen tickettypes beschikbaar.</p>}
      </section>
    )}
    <section className="portal-panel">
      <h2>Open tickets ({open.length})</h2>
      {open.length ? open.map(ticket => <TicketRow ticket={ticket} key={ticket.id} />) : <p>Je hebt geen open tickets.</p>}
    </section>
    {closed.length > 0 && <details className="portal-panel web-ticket-closed"><summary>Afgesloten tickets ({closed.length})</summary>{closed.map(ticket => <TicketRow ticket={ticket} key={ticket.id} />)}</details>}
  </>;
}

function TicketRow({ ticket }: { ticket: TicketSummary }) {
  return <Link className={`web-ticket-row status-${ticket.status}`} href={`/tickets/${ticket.id}`}>
    <div><strong>{ticket.subject}</strong><span>{ticket.typeName ?? "Ticket"} · ingediend {date(ticket.createdAt)}</span></div>
    <b>{webTicketStatus[ticket.status] ?? ticket.status}</b>
  </Link>;
}
