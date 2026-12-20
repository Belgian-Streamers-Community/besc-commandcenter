import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import { createClient } from "@/lib/supabase/server";
import { requestCommandCenterAccess } from "./actions";

export const dynamic = "force-dynamic";

export default async function PendingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: membership } = await supabase.from("organization_members").select("status,access_requested_at").eq("user_id", user.id).limit(1).maybeSingle();
  const requested = Boolean(membership?.access_requested_at);
  const canRequest = membership?.status === "pending" && !requested;

  return (
    <main className="pending-page">
      <Image className="pending-logo" src="/besc-logo.png" width={875} height={286} priority alt="BESC" />
      {requested ? <>
        <span className="eyebrow">TOEGANGSAANVRAAG ONTVANGEN</span>
        <h1>Je account wacht op goedkeuring.</h1>
        <p>Een beheerder van BESC moet je rol en toegang nog bevestigen. Daarna kun je het Command Center gebruiken.</p>
      </> : <>
        <span className="eyebrow">JE BESC-ACCOUNT</span>
        <h1>Je bent aangemeld.</h1>
        <p>Het Command Center is de werkplek van de BESC-crew en vrijwilligers. Help je mee bij BESC? Vraag dan hieronder toegang aan; een beheerder bekijkt je aanvraag.</p>
      </>}
      {query.melding === "aangevraagd" && <p className="success" role="status">Je aanvraag is verstuurd.</p>}
      {query.melding === "fout" && <p className="error-note" role="alert">Je aanvraag kon niet worden verstuurd. Probeer het later opnieuw of dien een ticket in.</p>}
      <p>Wil je enkel een vraag stellen of iets melden? Daarvoor heb je geen goedkeuring nodig: <Link href="/tickets">dien een ticket in</Link>.</p>
      {canRequest && <form action={requestCommandCenterAccess}><button className="primary" type="submit">Toegang tot het Command Center aanvragen</button></form>}
      <form action={signOut}>
        <button className={canRequest ? "secondary" : "primary"} type="submit">Uitloggen en terug naar inloggen</button>
      </form>
    </main>
  );
}
