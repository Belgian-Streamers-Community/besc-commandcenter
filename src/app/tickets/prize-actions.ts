"use server";
import {createClient} from "@/lib/supabase/server";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** De database controleert of dit account de gekoppelde winnaar is. De code nooit loggen. */
export async function openPrize(ticketId:string,awardId:string):Promise<{codes:string[]}|{error:true}>{
 if(!uuid.test(ticketId)||!uuid.test(awardId))return {error:true};
 const supabase=await createClient();
 const {data,error}=await supabase.rpc("web_ticket_prize_open",{p_ticket:ticketId,p_award:awardId});
 const codes=(data as {codes?:unknown}|null)?.codes;
 return error||!Array.isArray(codes)||!codes.length?{error:true}:{codes:codes.map(String)};
}
