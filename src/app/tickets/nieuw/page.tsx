import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { webTicketErrors, type WebTicketQuestion, type WebTicketType } from "@/lib/web-tickets";
import { createWebTicket } from "../actions";

export default async function NewTicket({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/tickets");
  const [types, list] = await Promise.all([supabase.rpc("web_ticket_types"), supabase.rpc("web_ticket_list")]);
  if (!(list.data as { discordLinked?: boolean } | null)?.discordLinked) redirect("/tickets?fout=discord_required");
  // Zonder gekozen type gewoon terug naar de keuzelijst; een foutmelding alleen voor een verdwenen type.
  if (!query.type) redirect("/tickets");
  const type = ((types.data ?? []) as WebTicketType[]).find(item => item.revisionId === query.type);
  if (!type) redirect("/tickets?fout=type_unavailable");

  return <>
    <p><Link href="/tickets">← Terug naar mijn tickets</Link></p>
    <div className="portal-intro"><span>NIEUW TICKET</span><h1>{type.name}</h1>{type.description && <p>{type.description}</p>}</div>
    {query.fout && <p className="error-note" role="alert">{webTicketErrors[query.fout] ?? webTicketErrors.upstream_unavailable}</p>}
    <form action={createWebTicket} className="portal-panel web-ticket-form">
      <h2>{type.formTitle}</h2>
      <input type="hidden" name="revision" value={type.revisionId} />
      <input type="hidden" name="request" value={randomUUID()} />
      {type.questions.map(question => <Question question={question} key={question.id} />)}
      <label>Extra toelichting <small>(optioneel)</small>
        <textarea name="message" rows={5} maxLength={4000} placeholder="Alles wat ons helpt: wat je al probeerde, links, …" />
      </label>
      <p className="web-ticket-small">Bijlagen kun je (nog) niet toevoegen. Zet een link naar een screenshot in je toelichting.</p>
      <button className="primary">Ticket indienen</button>
    </form>
  </>;
}

function Question({ question }: { question: WebTicketQuestion }) {
  const name = `q_${question.id}`;
  const label = <>{question.label}{question.required ? " *" : <small> (optioneel)</small>}{question.description && <em>{question.description}</em>}</>;
  if (question.kind === "short" || question.kind === "paragraph") {
    const shared = { name, required: question.required, minLength: question.minLength || undefined, maxLength: question.maxLength, placeholder: question.placeholder || undefined };
    return <label>{label}{question.kind === "short" ? <input {...shared} /> : <textarea rows={4} {...shared} />}</label>;
  }
  if (question.kind === "single") {
    return <label>{label}<select name={name} required={question.required} defaultValue=""><option value="" disabled={question.required}>Kies…</option>
      {question.options?.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>;
  }
  return <fieldset><legend>{label}{question.maxValues ? <small> · maximaal {question.maxValues}</small> : null}</legend>
    {question.options?.map(option => <label className="web-ticket-check" key={option.value}><input type="checkbox" name={name} value={option.value} />{option.label}</label>)}
  </fieldset>;
}
