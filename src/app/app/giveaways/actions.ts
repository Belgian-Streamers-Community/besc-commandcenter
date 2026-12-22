"use server";
import {revalidatePath} from "next/cache";
import {redirect} from "next/navigation";
import {z} from "zod";
import {requirePermission} from "@/lib/auth-context";
import {giveawayErrors} from "@/lib/giveaways";

const uuid=z.string().uuid();
type Failure={ok:false;message:string};
export type GiveawayCode={id:string;hint:string;award_id:string|null};
const failure=(error:{message?:string}):Failure=>({ok:false,message:giveawayErrors[error.message??""]??"De actie kon niet worden bevestigd. Vernieuw de pagina en probeer opnieuw."});

// Codes gaan alleen naar het scherm van de beheerder. Nooit loggen of in een foutmelding zetten.
async function operation(name:"list"|"add"|"remove"|"reveal"|"release",id:string,codes:string[]|null=null){
 const {supabase,membership}=await requirePermission("manageOrganization","/app/giveaways?fout=geen-toegang");
 return supabase.rpc("giveaway_code_operation",{p_organization_id:membership.organization_id,p_operation:name,p_id:id,p_codes:codes});
}
const invalid:Failure={ok:false,message:"Deze give-away is ongeldig. Vernieuw de pagina."};

export async function addGiveawayCodes(itemId:string,text:string){
 if(!uuid.safeParse(itemId).success||typeof text!=="string"||text.length>200000)return invalid;
 const codes=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 if(!codes.length)return {ok:false,message:giveawayErrors.giveaway_codes_invalid} as Failure;
 const {data,error}=await operation("add",itemId,codes);
 if(error)return failure(error);
 revalidatePath("/app/giveaways","layout");
 const added=Number((data as {added?:number})?.added);
 return {ok:true as const,message:`${added} ${added===1?"code":"codes"} toegevoegd.`};
}
export async function removeGiveawayCode(codeId:string){
 if(!uuid.safeParse(codeId).success)return invalid;
 const {error}=await operation("remove",codeId);
 if(error)return failure(error);
 revalidatePath("/app/giveaways","layout");
 return {ok:true as const,message:"De code is verwijderd."};
}
export async function revealGiveawayCodes(awardId:string){
 if(!uuid.safeParse(awardId).success)return invalid;
 const {data,error}=await operation("reveal",awardId);
 if(error)return failure(error);
 const codes=(data as {codes?:unknown})?.codes;
 if(!Array.isArray(codes)||!codes.length)return invalid;
 return {ok:true as const,codes:codes.map(String)};
}
export async function releaseGiveawayCodes(awardId:string){
 if(!uuid.safeParse(awardId).success)return invalid;
 const {error}=await operation("release",awardId);
 if(error)return failure(error);
 revalidatePath("/app/giveaways","layout");
 return {ok:true as const,message:"De code is opnieuw vrij."};
}
export async function deleteGiveawayItem(formData:FormData){
 const id=uuid.safeParse(formData.get("id"));if(!id.success)redirect("/app/giveaways?fout=verwijderen");
 const {supabase,membership}=await requirePermission("manageOrganization","/app/giveaways?fout=geen-toegang");
 const {data,error}=await supabase.from("giveaway_items").update({deleted_at:new Date().toISOString()}).eq("organization_id",membership.organization_id).eq("id",id.data).is("deleted_at",null).select("id").maybeSingle();
 if(error||!data)redirect(`/app/giveaways/${id.data}?fout=${error?.message==="giveaway_item_in_use"?"in-gebruik":"verwijderen"}`);
 revalidatePath("/app/giveaways","layout");
 redirect("/app/giveaways?succes=verwijderd");
}
