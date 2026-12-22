import Link from "next/link";
import {Plus} from "lucide-react";
import {AppShell} from "@/components/app-shell";
import {dossierEditorGate} from "@/components/dossier-editor-gate";
import {requireActiveMembership} from "@/lib/auth-context";
import {formatCurrency,formatDate} from "@/lib/format";
import {hasPermission} from "@/lib/permissions";
import {brusselsToday,giveawayAvailable,giveawayClaimOverdue,giveawayExpiry,giveawayItemStatuses,giveawayItemTypes,giveawayPerSponsor,giveawayStockMap,giveawayTotals,noGiveawayStock,type GiveawayItem} from "@/lib/giveaways";
import "./giveaways.css";

export default async function GiveawaysPage({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
 const query=await searchParams;
 const editor=await dossierEditorGate({kind:"giveaway",query});if(editor)return editor;
 const {supabase,membership}=await requireActiveMembership(),org=membership.organization_id,canManage=hasPermission(membership,"manageOrganization");
 const [items,stockResult,claims,links]=await Promise.all([
  supabase.from("giveaway_items").select("*,sponsor:partners(name),expense:expenses(title),holder:community_people(display_name)").eq("organization_id",org).is("deleted_at",null).order("name"),
  supabase.rpc("giveaway_stock",{p_organization_id:org}),
  canManage?supabase.from("giveaway_awards").select("id,item_id,status,claim_until").eq("organization_id",org).not("claim_until","is",null).in("status",["reserved","winner_known"]):Promise.resolve({data:[],error:null}),
  canManage?supabase.from("giveaway_award_tickets").select("award_id").eq("organization_id",org):Promise.resolve({data:[],error:null}),
 ]);
 const failed=Boolean(items.error||stockResult.error),all=(items.data??[]) as unknown as GiveawayItem[],stock=giveawayStockMap(stockResult.data),today=brusselsToday();
 const linked=new Set((links.data??[]).map(row=>String(row.award_id))),overdue=new Map<string,number>();
 for(const claim of (claims.data??[]) as {id:string;item_id:string;status:string;claim_until:string|null}[])if(giveawayClaimOverdue(claim,linked.has(claim.id),today))overdue.set(claim.item_id,(overdue.get(claim.item_id)??0)+1);
 const search=(query.zoek??"").trim().toLocaleLowerCase("nl-BE"),type=query.soort??"",show=query.toon??"";
 const rows=all.filter(item=>(show==="archief"?item.status==="archived":item.status!=="archived")&&(show!=="vrij"||giveawayAvailable(item,stock.get(item.id))>0)&&(!type||item.item_type===type)&&(!search||[item.name,item.platform,item.sponsor?.name,item.expense?.title].filter(Boolean).join(" ").toLocaleLowerCase("nl-BE").includes(search)));
 const total=giveawayTotals(all,stock),sponsors=giveawayPerSponsor(all,stock);
 return <AppShell active="Give-aways">
  <header className="topbar module-top"><div><p>ORGANISATIE & INVENTARIS</p><h1>Give-aways</h1></div>{canManage&&<Link className="primary" href="?nieuw=1"><Plus size={16}/> Nieuw item</Link>}</header>
  <div className="module-body">
   <p className="lead">Alles wat BESC mag weggeven: spullen, keys en cadeaubonnen van sponsors of zelf aangekocht. Koppel elk stuk aan een winnaar en aan het event, de campagne, het project of de livestream.</p>
   {query.succes&&<div className="success">{query.succes==="verwijderd"?"Het item is verwijderd.":"De voorraadlijst is bijgewerkt."}</div>}
   {query.fout&&<div className="error-note" role="alert">{query.fout==="geen-toegang"?"Je hebt geen bevoegdheid voor deze actie.":"De actie is mislukt. Er is niets gewijzigd."}</div>}
   {failed?<p className="error-note" role="alert">De voorraadlijst kon niet worden geladen. Probeer opnieuw.</p>:<>
    <dl className="giveaway-totals">
     <div><dt>Nog vrij</dt><dd>{total.available} stuks<small>{formatCurrency(total.availableValue)}</small></dd></div>
     <div><dt>Al weggegeven</dt><dd>{total.delivered} stuks<small>{formatCurrency(total.deliveredValue)}</small></dd></div>
     <div><dt>Ontvangen of gekocht</dt><dd>{total.received} stuks<small>{formatCurrency(total.receivedValue)}</small></dd></div>
     <div><dt>Items zonder waarde</dt><dd>{total.withoutValue}<small>{total.withoutValue?"Tellen niet mee in de bedragen":"Alle bedragen zijn volledig"}</small></dd></div>
    </dl>
    <div className="giveaway-toolbar"><form><label>Zoeken<input type="search" name="zoek" defaultValue={query.zoek??""} placeholder="Naam, winkel of sponsor"/></label><label>Soort<select name="soort" defaultValue={type}><option value="">Alle soorten</option>{Object.entries(giveawayItemTypes).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>Tonen<select name="toon" defaultValue={show}><option value="">Huidige voorraad</option><option value="vrij">Nog vrije stuks</option><option value="archief">Archief</option></select></label><button className="row-action" type="submit">Toepassen</button></form></div>
    <div className="giveaway-table-scroll"><table className="giveaway-table"><thead><tr><th scope="col">Item</th><th scope="col">Herkomst</th><th scope="col" className="number">Per stuk</th><th scope="col" className="number">Aantal</th><th scope="col" className="number">Weggegeven</th><th scope="col" className="number">Vrij</th><th scope="col">Status</th></tr></thead><tbody>
     {rows.map(item=>{const row=stock.get(item.id)??noGiveawayStock,expiry=giveawayExpiry(item.valid_until,today),codes=item.item_type!=="physical";return <tr key={item.id}>
      <td><Link href={`/app/giveaways/${item.id}`}><strong>{item.name}</strong></Link><small>{giveawayItemTypes[item.item_type]}{item.platform?` · ${item.platform}`:""}</small></td>
      <td>{item.source==="sponsor"?item.sponsor?.name??"Sponsor niet meer beschikbaar":<>Zelf aangekocht<small>{item.expense?.title??"Nog geen factuur gekoppeld"}</small></>}</td>
      <td className="number">{formatCurrency(item.unit_cost,"Niet ingevuld")}</td><td className="number">{item.quantity}{codes&&<small>{row.codes_total} {row.codes_total===1?"code":"codes"}</small>}</td><td className="number">{row.delivered}{row.allocated>row.delivered&&<small>{row.allocated-row.delivered} voorzien</small>}</td><td className="number"><strong>{giveawayAvailable(item,row)}</strong></td>
      <td><span className="badge">{giveawayItemStatuses[item.status]}</span>{expiry&&<small>{expiry==="expired"?"Vervallen op":"Geldig tot"} {formatDate(item.valid_until)}</small>}{overdue.has(item.id)&&<small className="giveaway-warning">{overdue.get(item.id)===1?"1 winnaar meldde zich niet op tijd":`${overdue.get(item.id)} winnaars meldden zich niet op tijd`}</small>}</td>
     </tr>;})}
    </tbody></table>{!rows.length&&<p className="empty">{all.length?"Geen items voor deze selectie.":canManage?"Nog geen give-aways. Voeg het eerste item toe met Nieuw item.":"Nog geen give-aways geregistreerd."}</p>}</div>
    {sponsors.length>0&&<section className="project-task-section"><div className="section-heading"><div><h2>Per sponsor</h2></div><span>{sponsors.length}</span></div>
     <div className="giveaway-table-scroll"><table className="giveaway-table"><thead><tr><th scope="col">Sponsor</th><th scope="col" className="number">Ontvangen</th><th scope="col" className="number">Weggegeven</th><th scope="col" className="number">Nog vrij</th></tr></thead><tbody>{sponsors.map(row=><tr key={row.id??"onbekend"}><td>{row.id?<Link href={`/app/sponsors/${row.id}?tab=samenwerking`}><strong>{row.name}</strong></Link>:row.name}{row.totals.withoutValue>0&&<small>{row.totals.withoutValue} {row.totals.withoutValue===1?"item":"items"} zonder waarde</small>}</td><td className="number">{row.totals.received}<small>{formatCurrency(row.totals.receivedValue)}</small></td><td className="number">{row.totals.delivered}<small>{formatCurrency(row.totals.deliveredValue)}</small></td><td className="number">{row.totals.available}<small>{formatCurrency(row.totals.availableValue)}</small></td></tr>)}</tbody></table></div>
    </section>}
   </>}
  </div>
 </AppShell>;
}
