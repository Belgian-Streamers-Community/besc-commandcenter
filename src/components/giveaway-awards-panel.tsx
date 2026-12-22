import Link from "next/link";
import type {SupabaseClient} from "@supabase/supabase-js";
import {formatCurrency,formatDate} from "@/lib/format";
import {giveawayAwardStatuses,giveawayItemTypes} from "@/lib/giveaways";
import "@/app/app/giveaways/giveaways.css";

type Award={id:string;item_id:string;quantity:number;status:keyof typeof giveawayAwardStatuses;awarded_on:string|null;notes:string|null;winner_person_id:string|null;
 item:{name:string;item_type:keyof typeof giveawayItemTypes;platform:string|null;unit_cost:number|string|null;sponsor:{name:string|null}|null}|null;winner:{display_name:string|null}|null};

/** Give-aways van één event, campagne, project, livestream of winnaar. Beheer verloopt via de gewone fiche-editor. */
export async function GiveawayAwardsPanel({supabase,org,field,id,editHref,title="Give-aways",empty="Nog geen give-aways voorzien."}:{
 supabase:SupabaseClient;org:string;field:"event_id"|"campaign_id"|"project_id"|"content_id"|"winner_person_id";id:string;editHref?:string;title?:string;empty?:string;
}){
 const {data,error}=await supabase.from("giveaway_awards").select("id,item_id,quantity,status,awarded_on,notes,winner_person_id,item:giveaway_items(name,item_type,platform,unit_cost,sponsor:partners(name)),winner:community_people(display_name)").eq("organization_id",org).eq(field,id).order("created_at");
 const rows=(data??[]) as unknown as Award[],active=rows.filter(row=>row.status!=="cancelled");
 const pieces=active.reduce((sum,row)=>sum+row.quantity,0);
 const value=active.reduce((sum,row)=>sum+row.quantity*Math.round(Number(row.item?.unit_cost??0)*100),0)/100;
 return <section className="form-card"><div className="form-heading"><h2>{title}</h2><div className="event-tab-actions"><Link className="row-action" href="/app/giveaways">Voorraadlijst</Link>{editHref&&<Link className="row-action" href={editHref}>Give-aways toevoegen of wijzigen</Link>}</div></div>
  {error?<p className="error-note" role="alert">De give-aways konden niet worden geladen. Probeer opnieuw.</p>:!rows.length?<p className="empty-inline">{empty}</p>:<>
   <p className="form-help">{pieces} {pieces===1?"stuk":"stuks"}, samen {formatCurrency(value)} waard{active.some(row=>row.item?.unit_cost==null)?" (niet voor elk item is een waarde ingevuld)":""}.</p>
   <div className="giveaway-awards">{rows.map(row=><article key={row.id}>
    <div><Link href={`/app/giveaways/${row.item_id}`}><strong>{row.quantity} × {row.item?.name??"Item niet beschikbaar"}</strong></Link><span>{row.item?giveawayItemTypes[row.item.item_type]:""}{row.item?.platform?` · ${row.item.platform}`:""}{row.item?.sponsor?.name?` · van ${row.item.sponsor.name}`:""}</span></div>
    <div>{field!=="winner_person_id"&&(row.winner_person_id?<Link href={`/app/community/${row.winner_person_id}`}>{row.winner?.display_name??"Winnaar"}</Link>:<span>{row.status==="distributed"?"Vrij uitgedeeld":"Nog geen winnaar"}</span>)}{row.awarded_on&&<span>{formatDate(row.awarded_on)}</span>}{row.notes&&<p>{row.notes}</p>}</div>
    <span className="giveaway-status">{giveawayAwardStatuses[row.status]}</span>
   </article>)}</div></>}
 </section>;
}
