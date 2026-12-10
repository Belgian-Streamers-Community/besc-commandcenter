"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requirePermission } from "@/lib/auth-context";
import { capabilities } from "@/lib/permissions";

export async function updateMemberAccess(formData: FormData) {
  const parsed=z.object({user_id:z.string().uuid(),role:z.enum(["admin","board","member","volunteer"]),status:z.enum(["pending","active","suspended"]),finance_role:z.enum(["none","submitter","approver","treasurer","approver_treasurer"]),access_role_id:z.string().uuid().optional().or(z.literal(""))}).safeParse(Object.fromEntries(formData));
  if(!parsed.success) redirect("/app/beheer/gebruikers?fout=velden");
  const {supabase,user,membership}=await requirePermission("manageUsers");
  if(parsed.data.user_id===user.id && (parsed.data.status!=="active"||parsed.data.role!=="admin")) redirect("/app/beheer/gebruikers?fout=eigen-account");
  const {error}=await supabase.from("organization_members").update({role:parsed.data.role,status:parsed.data.status,finance_role:parsed.data.finance_role,access_role_id:parsed.data.access_role_id||null}).eq("organization_id",membership.organization_id).eq("user_id",parsed.data.user_id);
  if(error) redirect("/app/beheer/gebruikers?fout=opslaan");
  revalidatePath("/app/community"); revalidatePath("/app/beheer/gebruikers"); redirect("/app/beheer/gebruikers?succes=bijgewerkt");
}

const accessRoleSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  name: z.string().trim().min(1),
  description: z.string().trim().optional(),
  base_role: z.enum(["admin","board","member","volunteer"]),
  finance_role: z.enum(["none","submitter","approver","treasurer","approver_treasurer"]),
});

export async function saveAccessRole(formData: FormData) {
  const parsed = accessRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/app/beheer/rechten?fout=velden");
  const { supabase, user, membership } = await requirePermission("manageUsers", "/app/beheer/rechten?fout=geen-toegang");
  const selectedCapabilities = capabilities.filter((capability) => !["manageUsers", "manageIntegrations", "manageFinance"].includes(capability) && formData.getAll("capabilities").includes(capability));
  const values = {
    name: parsed.data.name,
    description: parsed.data.description || null,
    base_role: parsed.data.base_role,
    finance_role: parsed.data.finance_role,
    capabilities: selectedCapabilities,
    updated_at: new Date().toISOString(),
  };
  const result = parsed.data.id
    ? await supabase.from("organization_access_roles").update(values).eq("organization_id", membership.organization_id).eq("id", parsed.data.id).eq("is_system", false)
    : await supabase.from("organization_access_roles").insert({ ...values, organization_id: membership.organization_id, created_by: user.id });
  if (result.error) redirect(`/app/beheer/rechten?${parsed.data.id ? `bewerken=${parsed.data.id}&` : "nieuw=rol&"}fout=opslaan`);
  revalidatePath("/app/beheer/rechten");
  redirect("/app/beheer/rechten?succes=rol");
}

export async function deleteAccessRole(formData: FormData) {
  const parsed = z.object({ id: z.string().uuid(), confirm: z.literal("VERWIJDER") }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/app/beheer/rechten?fout=bevestiging");
  const { supabase, membership } = await requirePermission("manageUsers", "/app/beheer/rechten?fout=geen-toegang");
  const { error: detachError } = await supabase.from("organization_members").update({ access_role_id: null }).eq("organization_id", membership.organization_id).eq("access_role_id", parsed.data.id);
  if (detachError) redirect(`/app/beheer/rechten?bewerken=${parsed.data.id}&fout=ontkoppelen`);
  const { error } = await supabase.from("organization_access_roles").update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("organization_id", membership.organization_id).eq("id", parsed.data.id).eq("is_system", false);
  if (error) redirect(`/app/beheer/rechten?bewerken=${parsed.data.id}&fout=verwijderen`);
  revalidatePath("/app/beheer/rechten");
  revalidatePath("/app/beheer/gebruikers");
  redirect("/app/beheer/rechten?succes=verwijderd");
}

export async function savePortalAccess(formData: FormData) {
  const parsed=z.object({user_id:z.string().uuid(),access_type:z.enum(["sponsor","streamer"]),target_id:z.string().uuid()}).safeParse(Object.fromEntries(formData));
  if(!parsed.success)redirect("/app/beheer/gebruikers?fout=portaal-velden");
  const{supabase,user,membership}=await requirePermission("manageUsers");
  const values={organization_id:membership.organization_id,user_id:parsed.data.user_id,access_type:parsed.data.access_type,partner_id:parsed.data.access_type==="sponsor"?parsed.data.target_id:null,community_person_id:parsed.data.access_type==="streamer"?parsed.data.target_id:null,status:"active",created_by:user.id,updated_at:new Date().toISOString()};
  const existing=await supabase.from("portal_access").select("id").eq("organization_id",membership.organization_id).eq("user_id",parsed.data.user_id).eq(parsed.data.access_type==="sponsor"?"partner_id":"community_person_id",parsed.data.target_id).maybeSingle();
  const result=existing.data?await supabase.from("portal_access").update({status:"active",updated_at:new Date().toISOString()}).eq("id",existing.data.id):await supabase.from("portal_access").insert(values);
  if(result.error)redirect(`/app/beheer/gebruikers?portaal=${parsed.data.user_id}&fout=portaal-opslaan`);
  revalidatePath("/app/community");revalidatePath("/app/beheer/gebruikers");redirect(`/app/beheer/gebruikers?portaal=${parsed.data.user_id}&succes=portaal`);
}

export async function revokePortalAccess(formData: FormData){const parsed=z.object({id:z.string().uuid(),user_id:z.string().uuid()}).safeParse(Object.fromEntries(formData));if(!parsed.success)redirect("/app/beheer/gebruikers?fout=portaal-velden");const{supabase,membership}=await requirePermission("manageUsers");const{error}=await supabase.from("portal_access").update({status:"revoked",updated_at:new Date().toISOString()}).eq("organization_id",membership.organization_id).eq("id",parsed.data.id);if(error)redirect(`/app/beheer/gebruikers?portaal=${parsed.data.user_id}&fout=portaal-intrekken`);revalidatePath("/app/beheer/gebruikers");redirect(`/app/beheer/gebruikers?portaal=${parsed.data.user_id}&succes=portaal`)}

export async function linkMemberContact(formData: FormData) {
  const parsed = z.object({ user_id: z.string().uuid(), person_id: z.string().uuid() }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/app/beheer/gebruikers?fout=contact-velden");
  const { supabase, membership } = await requirePermission("manageUsers");
  const { data, error } = await supabase.rpc("link_account_contact", { p_organization_id: membership.organization_id, p_user_id: parsed.data.user_id, p_person_id: parsed.data.person_id });
  if (error || data !== parsed.data.person_id) redirect(`/app/beheer/gebruikers?contact=${parsed.data.user_id}&fout=contact-koppelen`);
  revalidatePath("/app/beheer/gebruikers"); revalidatePath("/app/community"); revalidatePath(`/app/community/${parsed.data.person_id}`);
  redirect("/app/beheer/gebruikers?succes=contact");
}

const discordMappingErrors = ["version_conflict", "role_unknown", "role_managed", "profile_unavailable", "profile_not_allowed", "invalid_mapping"] as const;

export async function saveDiscordRoleMapping(formData: FormData) {
  const back = "/app/beheer/rechten";
  const parsed = z.object({
    server_id: z.string().uuid(),
    role_id: z.string().regex(/^[1-9][0-9]{16,19}$/),
    target: z.union([z.enum(["", "none", "volunteer", "member", "board"]), z.string().regex(/^profile:[0-9a-f-]{36}$/)]),
    version: z.coerce.number().int().min(0),
  }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect(back + "?fout=discordkoppeling#discordrollen");
  const { supabase, membership } = await requirePermission("manageUsers", "/app?fout=geen-toegang");
  const result = await supabase.rpc("discord_role_mapping_save", { p_org: membership.organization_id, p_server: parsed.data.server_id, p_role: parsed.data.role_id, p_target: parsed.data.target || null, p_version: parsed.data.version });
  const code = result.error ? "opslaan" : String(result.data?.error ?? "");
  if (code) redirect(back + "?server=" + parsed.data.server_id + "&fout=" + ((discordMappingErrors as readonly string[]).includes(code) ? "discord-" + code : "opslaan") + "#discordrollen");
  revalidatePath(back);
  redirect(back + "?server=" + parsed.data.server_id + "&succes=discord#discordrollen");
}

export async function approveDiscordRejoin(formData: FormData) {
  const back = "/app/beheer/rechten";
  const parsed = z.object({ server_id: z.string().uuid(), discord_user_id: z.string().regex(/^[1-9][0-9]{16,19}$/) }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect(back + "?fout=discordkoppeling#discordtoegang");
  const { supabase, membership } = await requirePermission("manageUsers", "/app?fout=geen-toegang");
  const result = await supabase.rpc("discord_member_rejoin_approve", { p_org: membership.organization_id, p_server: parsed.data.server_id, p_user: parsed.data.discord_user_id });
  if (result.error || result.data?.error) redirect(back + "?server=" + parsed.data.server_id + "&fout=discord-rejoin#discordtoegang");
  revalidatePath(back);
  redirect(back + "?server=" + parsed.data.server_id + "&succes=discord-rejoin#discordtoegang");
}

export async function setDiscordRoleAccess(formData: FormData) {
  const back = "/app/beheer/rechten";
  const parsed = z.object({ server_id: z.string().uuid(), enabled: z.enum(["true", "false"]), confirm: z.string().optional() }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect(back + "?fout=discordkoppeling#discordtoegang");
  const { supabase, membership } = await requirePermission("manageUsers", "/app?fout=geen-toegang");
  const result = await supabase.rpc("discord_role_access_set", { p_org: membership.organization_id, p_server: parsed.data.server_id, p_enabled: parsed.data.enabled === "true", p_confirm: parsed.data.confirm?.trim() || null });
  const code = result.error ? "opslaan" : String(result.data?.error ?? "");
  if (code) redirect(back + "?server=" + parsed.data.server_id + "&fout=" + (["confirmation_required", "sync_required"].includes(code) ? "discord-" + code : "opslaan") + "#discordtoegang");
  revalidatePath(back); revalidatePath("/app/beheer/gebruikers");
  redirect(back + "?server=" + parsed.data.server_id + "&succes=" + (parsed.data.enabled === "true" ? "discord-aan" : "discord-uit") + "#discordtoegang");
}
