import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { webTicketErrors, webTicketStatus, type WebTicketPrize } from "@/lib/web-tickets";
import { WebTicketPrizes } from "@/components/web-ticket-prizes";
import { replyWebTicket } from "../actions";

type Detail = { id: string; subject: string; status: string; createdAt: string; closedAt: string | null; typeName: string | null;
  intake: { label: string; value: string | null }[]; messages: { id: string; from: "requester" | "team"; content: string; createdAt: string }[]; error?: string };
const date = (value: string) => new Date(value).toLocaleString("nl-BE", { timeZone: "Europe/Brussels", dateStyle: "medium", timeStyle: "short" });

export default async function WebTicket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/tickets");
  const [result, prizeResult] = await Promise.all([supabase.rpc("web_ticket_get", { p_ticket: id }), supabase.rpc("web_ticket_prizes", { p_ticket: id })]);
  const prizes = (Array.isArray(prizeResult.data) ? prizeResult.data : []) as WebTicketPrize[];
  const ticket = result.data as Detail | null;
  if (result.error) throw Error("web_ticket_unavailable");
  if (!ticket || ticket.error) notFound();
  const closed = ticket.status === "closed";

  return <>
    <p><Link href="/tickets">← Terug naar mijn tickets</Link></p>
    <div className="portal-intro"><span>{ticket.typeName ?? "TICKET"}</span><h1>{ticket.subject}</h1>
      <p>Ingediend {date(ticket.createdAt)} · <b className={`web-ticket-status status-${ticket.status}`}>{webTicketStatus[ticket.status] ?? ticket.status}</b></p></div>
    {query.ingediend && <p className="success" role="status">Je ticket is ingediend. Je krijgt een Discord-bericht zodra we je antwoord nodig hebben of het ticket afsluiten.</p>}
    {query.verstuurd && <p className="success" role="status">Je antwoord is verstuurd.</p>}
    {query.fout && <p className="error-note" role="alert">{webTicketErrors[query.fout] ?? webTicketErrors.upstream_unavailable}</p>}
    {ticket.status === "waiting_requester" && <p className="web-ticket-waiting">{prizes.some(prize => prize.codeReady && !prize.openedAt) ? "Je prijs staat klaar. Kies Toon mijn code." : "Het BESC-team wacht op jouw antwoord."}</p>}
    {prizes.length > 0 && <WebTicketPrizes ticketId={ticket.id} prizes={prizes} />}
    {ticket.intake.length > 0 && <details className="portal-panel web-ticket-intake"><summary>Jouw antwoorden bij het indienen</summary>
      <dl>{ticket.intake.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value || "Niet ingevuld"}</dd></div>)}</dl></details>}
    <section className="portal-panel web-ticket-thread" aria-label="Gesprek">
      <h2>Gesprek</h2>
      {ticket.messages.length ? ticket.messages.map(message => (
        <article className={`web-ticket-message from-${message.from}`} key={message.id}>
          <strong>{message.from === "requester" ? "Jij" : "BESC-team"}</strong>
          <time dateTime={message.createdAt}>{date(message.createdAt)}</time>
          <p>{message.content}</p>
        </article>)) : <p>Nog geen berichten. Het team bekijkt je ticket zo snel mogelijk.</p>}
    </section>
    {closed ? <p className="portal-panel">Dit ticket is afgesloten op {ticket.closedAt ? date(ticket.closedAt) : "onbekende datum"}. Nog een vraag? <Link href="/tickets">Dien een nieuw ticket in.</Link></p> : (
      <form action={replyWebTicket} className="portal-panel web-ticket-form">
        <input type="hidden" name="ticket_id" value={ticket.id} />
        <input type="hidden" name="request" value={randomUUID()} />
        <label>Jouw antwoord<textarea name="content" rows={4} maxLength={4000} required /></label>
        <button className="primary">Versturen</button>
      </form>
    )}
  </>;
}
