"use server";
import {revalidatePath} from "next/cache";
import {redirect} from "next/navigation";
import {requirePermission} from "@/lib/auth-context";
import {giveawayErrors} from "@/lib/giveaways";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ticket en uitreiking koppelen, ontkoppelen, code vrijgeven of vrijgave intrekken. De database controleert alle rechten. */
export async function giveawayTicketAction(form:FormData){
 const {supabase,membership}=await requirePermission("manageTickets");
 const ticket=String(form.get("ticket_id")??""),award=String(form.get("award_id")??""),operation=String(form.get("operation")??"");
 if(!uuid.test(ticket))redirect("/app/tickets?fout=ticket_unavailable");
 const back=(value:string)=>`/app/tickets/${ticket}?giveaway=${value}#giveaways`;
 if(!uuid.test(award)||!["link","unlink","release","withdraw"].includes(operation))redirect(back("keuze"));
 const {error}=await supabase.rpc("giveaway_ticket_operation",{p_organization_id:membership.organization_id,p_operation:operation,p_ticket_id:ticket,p_award_id:award,p_confirm:form.get("confirm")==="ja"});
 revalidatePath(`/app/tickets/${ticket}`);revalidatePath("/app/giveaways","layout");
 if(error?.message==="giveaway_winner_differs")redirect(`/app/tickets/${ticket}?giveaway=giveaway_winner_differs&uitreiking=${award}#giveaways`);
 redirect(back(error?(Object.hasOwn(giveawayErrors,error.message??"")?error.message:"mislukt"):`ok-${operation}`));
}
