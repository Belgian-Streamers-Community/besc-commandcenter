"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Alleen het eigen wachtende lidmaatschap wordt als aanvraag gemarkeerd (databasefunctie cc_access_request).
export async function requestCommandCenterAccess() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data, error } = await supabase.rpc("cc_access_request");
  redirect(error || data !== true ? "/wachten-op-goedkeuring?melding=fout" : "/wachten-op-goedkeuring?melding=aangevraagd");
}
