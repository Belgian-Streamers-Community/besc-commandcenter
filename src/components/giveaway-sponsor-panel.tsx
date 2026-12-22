import Link from "next/link";
import type {SupabaseClient} from "@supabase/supabase-js";
import {formatCurrency} from "@/lib/format";
import {giveawayAvailable,giveawayItemStatuses,giveawayStockMap,giveawayTotals,noGiveawayStock,type GiveawayItem} from "@/lib/giveaways";
import "@/app/app/giveaways/giveaways.css";

export async function GiveawaySponsorPanel({supabase,org,partnerId}:{supabase:SupabaseClient;org:string;partnerId:string}){
 const [items,stockResult]=await Promise.all([
  supabase.from("giveaway_items").select("*").eq("organization_id",org).eq("sponsor_partner_id",partnerId).is("deleted_at",null).order("name"),
  supabase.rpc("giveaway_stock",{p_organization_id:org}),
 ]);
 const rows=(items.data??[]) as GiveawayItem[],stock=giveawayStockMap(stockResult.data),total=giveawayTotals(rows,stock);
 return <section className="form-card"><div className="form-heading"><h2>Give-aways van deze sponsor</h2><Link className="row-action" href="/app/giveaways">Voorraadlijst</Link></div>
  {items.error||stockResult.error?<p className="error-note" role="alert">De give-aways konden niet worden geladen. Probeer opnieuw.</p>:!rows.length?<p className="empty-inline">Nog geen give-aways van deze sponsor.</p>:<>
   <p className="form-help">Ontvangen: {total.received} stuks ({formatCurrency(total.receivedValue)}). Weggegeven: {total.delivered} stuks ({formatCurrency(total.deliveredValue)}).{total.withoutValue?` Bij ${total.withoutValue} ${total.withoutValue===1?"item":"items"} ontbreekt de waarde.`:""}</p>
   <div className="giveaway-awards">{rows.map(item=>{const row=stock.get(item.id)??noGiveawayStock;return <article key={item.id}><div><Link href={`/app/giveaways/${item.id}`}><strong>{item.name}</strong></Link><span>{formatCurrency(item.unit_cost,"Waarde niet ingevuld")} per stuk</span></div><div><span>{row.delivered} van {item.quantity} weggegeven, {giveawayAvailable(item,row)} vrij</span></div><span className="giveaway-status">{giveawayItemStatuses[item.status]}</span></article>;})}</div></>}
 </section>;
}
