"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { answersFromForm, webTicketErrors, type WebTicketType } from "@/lib/web-tickets";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const errorCode = (code: unknown) => typeof code === "string" && Object.hasOwn(webTicketErrors, code) ? code : "upstream_unavailable";

async function siteUrl() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host");
  const protocol = h.get("x-forwarded-proto") || (host?.startsWith("localhost") ? "http" : "https");
  return host ? `${protocol}://${host}` : "http://localhost:3000";
}

/** Inloggen of registreren met Discord in één stap; daarna terug naar de tickets. */
export async function continueWithDiscord() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: `${await siteUrl()}/auth/callback?next=/tickets` } });
  if (error || !data.url) redirect("/tickets?fout=discord");
  redirect(data.url);
}

/** Bestaand e-mailaccount: Discord koppelen (verplicht voor DM-meldingen). */
export async function linkDiscordForTickets() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/tickets");
  const { data, error } = await supabase.auth.linkIdentity({ provider: "discord", options: { redirectTo: `${await siteUrl()}/auth/callback?next=/tickets`, skipBrowserRedirect: true } });
  if (error || !data.url) redirect("/tickets?fout=discord");
  redirect(data.url);
}

export async function createWebTicket(form: FormData) {
  const supabase = await createClient();
  const revision = String(form.get("revision") ?? "");
  const request = String(form.get("request") ?? "");
  if (!uuid.test(revision) || !uuid.test(request)) redirect("/tickets?fout=type_unavailable");
  const types = await supabase.rpc("web_ticket_types");
  const type = ((types.data ?? []) as WebTicketType[]).find(item => item.revisionId === revision);
  if (types.error || !type) redirect("/tickets?fout=type_unavailable");
  const result = await supabase.rpc("web_ticket_create", {
    p_revision: revision, p_answers: answersFromForm(type, form), p_message: String(form.get("message") ?? ""), p_request: request,
  });
  const data = result.data as { ticketId?: string; error?: string } | null;
  if (result.error || !data?.ticketId) redirect(`/tickets/nieuw?type=${revision}&fout=${errorCode(data?.error)}`);
  revalidatePath("/tickets");
  redirect(`/tickets/${data.ticketId}?ingediend=1`);
}

export async function replyWebTicket(form: FormData) {
  const supabase = await createClient();
  const id = String(form.get("ticket_id") ?? "");
  const request = String(form.get("request") ?? "");
  if (!uuid.test(id) || !uuid.test(request)) redirect("/tickets?fout=ticket_unavailable");
  const result = await supabase.rpc("web_ticket_reply", { p_ticket: id, p_content: String(form.get("content") ?? ""), p_request: request });
  const data = result.data as { ticketId?: string; error?: string } | null;
  revalidatePath(`/tickets/${id}`);
  if (result.error || data?.error) redirect(`/tickets/${id}?fout=${errorCode(data?.error)}`);
  redirect(`/tickets/${id}?verstuurd=1`);
}
