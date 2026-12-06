"use server";
import {redirect} from "next/navigation";
import {revalidatePath} from "next/cache";
import {z} from "zod";
import {requirePermission} from "@/lib/auth-context";
const path="/app/beheer/streamkit";
const known=["invalid_name","kit_unavailable","unsupported_command","too_many_open_commands"];
// Streamkit fase 1: alleen admins (manageIntegrations). Kit toevoegen, hernoemen, archiveren en een verbindingstest (ping).
export async function changeStreamkit(form:FormData){
 if(process.env.BESC_STREAMKIT_ENABLED!=="true")redirect("/app");
 const {supabase,membership}=await requirePermission("manageIntegrations");
 const op=String(form.get("operation")??""),org=membership.organization_id;
 const kit=z.uuid().safeParse(form.get("kit_id"));
 let result:{data:Record<string,unknown>|null;error:unknown};
 if(op==="kit_create")result=await supabase.rpc("streamkit_kit_save",{p_org:org,p_kit:null,p_name:String(form.get("name")??""),p_archived:null});
 else if(!kit.success)redirect(path+"?fout=kit_unavailable");
 else if(op==="kit_rename")result=await supabase.rpc("streamkit_kit_save",{p_org:org,p_kit:kit.data,p_name:String(form.get("name")??""),p_archived:null});
 else if(op==="kit_archive"){if(form.get("confirmation")!=="ARCHIVEREN")redirect(path+"?fout=confirmation_required");result=await supabase.rpc("streamkit_kit_save",{p_org:org,p_kit:kit.data,p_name:String(form.get("name")??""),p_archived:true});}
 else if(op==="ping")result=await supabase.rpc("streamkit_command_request",{p_org:org,p_kit:kit.data,p_kind:"ping"});
 else redirect(path+"?fout=upstream_unavailable");
 const code=result.error?"upstream_unavailable":String(result.data?.error??"");
 if(code)redirect(path+"?fout="+(known.includes(code)?code:"upstream_unavailable"));
 const kitParam=op==="kit_create"?String(result.data?.id??""):kit.success?kit.data:"";
 revalidatePath(path);redirect(path+"?opgeslagen="+op+(kitParam?"&kit="+kitParam:""));
}
