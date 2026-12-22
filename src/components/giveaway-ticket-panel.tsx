import Link from "next/link";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ConfirmSubmitButton} from "@/components/confirm-submit-button";
import {giveawayTicketAction} from "@/app/app/giveaways/ticket-actions";
import {formatDateTime} from "@/lib/format";
import {giveawayAwardStatuses,giveawayErrors,giveawayItemTypes} from "@/lib/giveaways";
import {hasPermission,type MembershipAccess} from "@/lib/permissions";
import "@/app/app/giveaways/giveaways.css";

type Titled={title:string}|null;
type Award={id:string;quantity:number;status:keyof typeof giveawayAwardStatuses;event_id:string|null;campaign_id:string|null;project_id:string|null;content_id:string|null;
 item:{id:string;name:string;item_type:keyof typeof giveawayItemTypes;platform:string|null;deleted_at:string|null}|null;winner:{display_name:string|null}|null;event:Titled;campaign:Titled;project:Titled;content:Titled};
type Linked={award_id:string;ticket_id:string;released_at:string|null;opened_at:string|null};
const fields="id,quantity,status,event_id,campaign_id,project_id,content_id,item:giveaway_items!inner(id,name,item_type,platform,deleted_at),winner:community_people(display_name),event:events(title),campaign:campaigns(title),project:projects(title),content:content_items(title)";
const messages:Record<string,string>={"ok-link":"De uitreiking is gekoppeld en de melder staat als winnaar ingevuld.","ok-unlink":"De uitreiking is losgekoppeld. De winnaar staat nog ingevuld op de uitreiking.","ok-release":"De code staat klaar voor de winnaar. Hij krijgt een bericht in dit ticket en een Discord-DM.","ok-withdraw":"De vrijgave is ingetrokken."};
const activity=(award:Award)=>(award.event??award.campaign??award.project??award.content)?.title;
const describe=(award:Award)=>`${award.quantity} × ${award.item?.name??"Item"}${activity(award)?` — ${activity(award)}`:""}`;

export async function GiveawayTicketPanel({supabase,org,membership,ticketId,requesterId,closed,result,pendingAward}:{
 supabase:SupabaseClient;org:string;membership:MembershipAccess;ticketId:string;requesterId:string|null;closed:boolean;result?:string;pendingAward?:string;
}){
 const [links,awards,person]=await Promise.all([
  supabase.from("giveaway_award_tickets").select("award_id,ticket_id,released_at,opened_at").eq("organization_id",org),
  supabase.from("giveaway_awards").select(fields).eq("organization_id",org).order("created_at",{ascending:false}).limit(1000),
  requesterId?supabase.from("community_people").select("id,display_name").eq("organization_id",org).eq("account_user_id",requesterId).is("deleted_at",null).limit(2):Promise.resolve({data:[],error:null}),
 ]);
 const manager=hasPermission(membership,"manageOrganization"),failed=links.error||awards.error||person.error;
 const all=(awards.data??[]) as unknown as Award[],linked=(links.data??[]) as Linked[],taken=new Map(linked.map(row=>[row.award_id,row]));
 const mine=all.filter(award=>taken.get(award.id)?.ticket_id===ticketId);
 const allowed=(award:Award)=>manager||Boolean(award.event_id&&hasPermission(membership,"manageEvents"))||Boolean(award.project_id&&hasPermission(membership,"manageProjects"))||Boolean(award.content_id&&hasPermission(membership,"manageContent"));
 const candidates=all.filter(award=>!taken.has(award.id)&&["reserved","winner_known"].includes(award.status)&&award.item&&!award.item.deleted_at&&allowed(award));
 const people=(person.data??[]) as {id:string;display_name:string}[],differs=result==="giveaway_winner_differs"?candidates.find(award=>award.id===pendingAward):undefined;
 const hidden=(award:string,operation:string)=><><input type="hidden" name="ticket_id" value={ticketId}/><input type="hidden" name="award_id" value={award}/><input type="hidden" name="operation" value={operation}/></>;
 return <section className="panel giveaway-ticket" id="giveaways"><div className="ticket-section-heading"><div><span className="eyebrow">GIVE-AWAYS</span><h2>Give-away koppelen</h2></div></div>
  {result&&!differs&&(messages[result]?<p className="ticket-success" role="status">{messages[result]}</p>:<p className="error-note" role="alert">{giveawayErrors[result]??(result==="keuze"?"Kies eerst een uitreiking.":"De actie is niet gelukt. Vernieuw de pagina en probeer opnieuw.")}</p>)}
  {failed?<p className="error-note" role="alert">De give-aways konden niet worden geladen.</p>:<>
   {people.length===1&&<p className="ticket-help">Melder: <Link href={`/app/community/${people[0].id}`}>{people[0].display_name}</Link>. Controleer of deze persoon echt gewonnen heeft voordat je koppelt.</p>}
   {mine.length>0&&<div className="giveaway-awards">{mine.map(award=>{const state=taken.get(award.id)!,code=award.item?.item_type!=="physical";return <article key={award.id}>
    <div><Link href={`/app/giveaways/${award.item?.id}`}><strong>{describe(award)}</strong></Link><span>{award.item?giveawayItemTypes[award.item.item_type]:""}{award.item?.platform?` · ${award.item.platform}`:""}</span></div>
    <div><span>{award.winner?.display_name??"Winnaar niet meer beschikbaar"}</span>{code&&<span>{state.opened_at?`Code bekeken op ${formatDateTime(state.opened_at)}`:state.released_at?`Code vrijgegeven op ${formatDateTime(state.released_at)}, nog niet bekeken`:"Code nog niet vrijgegeven"}</span>}</div>
    <span className="giveaway-status">{giveawayAwardStatuses[award.status]}</span>
    <div className="giveaway-award-code">
     {code&&manager&&!state.released_at&&!closed&&<form action={giveawayTicketAction}>{hidden(award.id,"release")}<ConfirmSubmitButton className="primary" message="De code klaarzetten voor deze winnaar? Hij krijgt een bericht en kan de code meteen bekijken in zijn ticket.">Code vrijgeven</ConfirmSubmitButton></form>}
     {code&&!manager&&!state.released_at&&<span>Een beheerder geeft de code vrij.</span>}
     {manager&&state.released_at&&!state.opened_at&&<form action={giveawayTicketAction}>{hidden(award.id,"withdraw")}<button className="row-action">Vrijgave intrekken</button></form>}
     {!state.released_at&&allowed(award)&&<form action={giveawayTicketAction}>{hidden(award.id,"unlink")}<ConfirmSubmitButton className="row-action" message="Deze uitreiking loskoppelen van het ticket? De winnaar blijft ingevuld.">Loskoppelen</ConfirmSubmitButton></form>}
    </div>
   </article>;})}</div>}
   {differs&&<div className="error-note" role="alert"><p>Bij {describe(differs)} staat al een andere winnaar: <strong>{differs.winner?.display_name??"onbekend"}</strong>. Wil je die vervangen door {people[0]?.display_name??"de melder"}?</p><form action={giveawayTicketAction} className="giveaway-award-code">{hidden(differs.id,"link")}<input type="hidden" name="confirm" value="ja"/><button className="primary">Winnaar vervangen en koppelen</button><Link className="row-action" href={`/app/tickets/${ticketId}#giveaways`}>Annuleren</Link></form></div>}
   {closed?!mine.length&&<p className="ticket-help">Dit ticket is gesloten. Koppelen kan alleen bij een open ticket.</p>:candidates.length?<form action={giveawayTicketAction} className="ticket-toolbar"><input type="hidden" name="ticket_id" value={ticketId}/><input type="hidden" name="operation" value="link"/><label>Openstaande uitreiking<select name="award_id" required defaultValue=""><option value="" disabled>Kies…</option>{candidates.map(award=><option key={award.id} value={award.id}>{describe(award)}{award.winner?.display_name?` (winnaar: ${award.winner.display_name})`:""}</option>)}</select></label><button className="secondary">Koppelen aan dit ticket</button></form>
    :<p className="ticket-help">Er zijn geen openstaande uitreikingen om te koppelen. Voeg er eerst een toe bij <Link href="/app/giveaways">Give-aways</Link>.</p>}
  </>}
 </section>;
}
