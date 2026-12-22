import Link from "next/link";
import {notFound} from "next/navigation";
import {Trash2} from "lucide-react";
import {AppShell} from "@/components/app-shell";
import {ConfirmSubmitButton} from "@/components/confirm-submit-button";
import {dossierEditorGate} from "@/components/dossier-editor-gate";
import {GiveawayAwardCode,GiveawayCodesPanel} from "@/components/giveaway-codes";
import {MarkdownContent} from "@/components/markdown-field";
import {RecordMetadata,type MetadataItem} from "@/components/record-metadata";
import {requireActiveMembership} from "@/lib/auth-context";
import {formatCurrency,formatDate} from "@/lib/format";
import {hasPermission} from "@/lib/permissions";
import {brusselsToday,giveawayAvailable,giveawayAwardStatuses,giveawayClaimOverdue,giveawayExpiry,giveawayItemStatuses,giveawayItemTypes,giveawaySources,giveawayStockMap,noGiveawayStock,type GiveawayItem} from "@/lib/giveaways";
import {deleteGiveawayItem,type GiveawayCode} from "../actions";
import "../giveaways.css";

type Linked={id:string;title:string}|null;
type Award={id:string;quantity:number;status:keyof typeof giveawayAwardStatuses;claim_until:string|null;awarded_on:string|null;notes:string|null;winner_person_id:string|null;winner:{display_name:string|null}|null;event:Linked;campaign:Linked;project:Linked;content:Linked};
type Detail=GiveawayItem&{product_url:string|null;description:string|null;notes:string|null;holder_person_id:string|null};
const webUrl=(value:string|null)=>value&&/^https?:\/\//i.test(value)?value:null;

export default async function GiveawayDetail({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string|undefined>>}){
 const {id}=await params,query=await searchParams;
 if(!/^[0-9a-f-]{36}$/i.test(id))notFound();
 const editor=await dossierEditorGate({kind:"giveaway",id,query});if(editor)return editor;
 const {supabase,membership}=await requireActiveMembership(),org=membership.organization_id,canManage=hasPermission(membership,"manageOrganization");
 const [itemResult,awardsResult,stockResult,ticketResult]=await Promise.all([
  supabase.from("giveaway_items").select("*,sponsor:partners(name),expense:expenses(title),holder:community_people(display_name)").eq("organization_id",org).eq("id",id).is("deleted_at",null).maybeSingle(),
  supabase.from("giveaway_awards").select("id,quantity,status,claim_until,awarded_on,notes,winner_person_id,winner:community_people(display_name),event:events(id,title),campaign:campaigns(id,title),project:projects(id,title),content:content_items(id,title)").eq("organization_id",org).eq("item_id",id).order("created_at"),
  supabase.rpc("giveaway_stock",{p_organization_id:org}),
  supabase.from("giveaway_award_tickets").select("award_id,ticket_id,released_at,opened_at").eq("organization_id",org),
 ]);
 if(itemResult.error)throw Error("De give-away kan niet worden geladen.");
 if(!itemResult.data)notFound();
 const item=itemResult.data as unknown as Detail,awards=(awardsResult.data??[]) as unknown as Award[],stock=giveawayStockMap(stockResult.data).get(id)??noGiveawayStock;
 const hasCodes=item.item_type!=="physical";
 const codesResult=hasCodes&&canManage?await supabase.rpc("giveaway_code_operation",{p_organization_id:org,p_operation:"list",p_id:id,p_codes:null}):null;
 const codes=(Array.isArray(codesResult?.data)?codesResult.data:[]) as GiveawayCode[],assigned=new Set(codes.map(code=>code.award_id).filter(Boolean));
 const today=brusselsToday(),tickets=new Map((ticketResult.data??[]).map(row=>[String(row.award_id),row as {ticket_id:string;released_at:string|null;opened_at:string|null}])),seesTickets=hasPermission(membership,"manageTickets");
 const expiry=giveawayExpiry(item.valid_until,today),link=webUrl(item.product_url);
 const metadata:MetadataItem[]=[
  {label:"Soort",value:giveawayItemTypes[item.item_type]},
  ...(hasCodes?[{label:"Platform / winkel",value:item.platform??"Niet ingevuld"}]:[]),
  {label:"Herkomst",value:giveawaySources[item.source]},
  item.source==="sponsor"?{label:"Sponsor",value:item.sponsor_partner_id?<Link href={`/app/sponsors/${item.sponsor_partner_id}?tab=samenwerking`}>{item.sponsor?.name??"Sponsor"}</Link>:"Niet meer beschikbaar"}
   :{label:"Factuur",value:item.purchase_expense_id?<Link href={`/app/financien/kosten/${item.purchase_expense_id}`}>{item.expense?.title??"Gekoppelde kost"}</Link>:"Nog niet gekoppeld"},
  {label:"Kostprijs per stuk",value:formatCurrency(item.unit_cost,"Niet ingevuld")},
  {label:"Totale waarde",value:item.unit_cost===null?"Niet bepaald":formatCurrency(Math.round(Number(item.unit_cost)*100)*item.quantity/100)},
  {label:"Aantal",value:`${item.quantity} (${stock.delivered} weggegeven, ${stock.allocated-stock.delivered} voorzien, ${giveawayAvailable(item,stock)} vrij)`},
  {label:"Ontvangen op",value:formatDate(item.received_on,"Niet ingevuld")},
  {label:"Geldig tot",value:item.valid_until?`${formatDate(item.valid_until)}${expiry==="expired"?" (vervallen)":expiry==="soon"?" (binnenkort)":""}`:"Geen einddatum"},
  ...(["game_key","software_key"].includes(item.item_type)?[]:[{label:"Ligt bij",value:item.holder_person_id?<Link href={`/app/community/${item.holder_person_id}`}>{item.holder?.display_name??"Persoon"}</Link>:"Niet ingevuld"},{label:"Locatie",value:item.location??"Niet ingevuld"}]),
  ...(link?[{label:"Productlink",value:<a href={link} target="_blank" rel="noreferrer">Product openen</a>}]:[]),
 ];
 function activity(award:Award){
  const found=([["events",award.event],["campagnes",award.campaign],["projecten",award.project],["content",award.content]] as [string,Linked][]).find(([,row])=>row);
  return found?.[1]?<Link href={`/app/${found[0]}/${found[1].id}${found[0]==="content"?"":"?tab=giveaways"}`}>{found[1].title}</Link>:<span>Niet aan een activiteit gekoppeld</span>;
 }
 return <AppShell active="Give-aways">
  <header className="project-detail-head"><div><Link href="/app/giveaways">← Alle give-aways</Link><span className="eyebrow">GIVE-AWAY</span><h1>{item.name}</h1><p>{giveawayItemTypes[item.item_type]} · {giveawayItemStatuses[item.status]}</p></div>
   {canManage&&<div className="project-actions"><Link href="?bewerken=1">Bewerken</Link>{item.status!=="archived"&&<Link className="primary" href="?tab=uitreikingen&bewerken=1">Uitreiking toevoegen</Link>}</div>}</header>
  <div className="project-detail-body contact-dossier">
   {query.succes&&<div className="success">De give-away is opgeslagen.</div>}
   {query.fout&&<div className="error-note" role="alert">{query.fout==="in-gebruik"?"Dit item heeft uitreikingen of codes en blijft daarom bewaard. Zet de status op Gearchiveerd om het uit de voorraadlijst te halen.":"Het item kon niet worden verwijderd. Vernieuw de pagina en probeer opnieuw."}</div>}
   {stockResult.error&&<p className="error-note" role="alert">De voorraadstand kon niet worden geladen. De aantallen hieronder zijn niet betrouwbaar.</p>}
   <section className="form-card"><div className="form-heading"><h2>Voorraad en herkomst</h2></div><RecordMetadata items={metadata}/></section>
   <section className="form-card"><div className="form-heading"><h2>Uitreikingen</h2></div>
    {awardsResult.error?<p className="error-note" role="alert">De uitreikingen konden niet worden geladen.</p>:!awards.length?<p className="empty-inline">Nog niets voorzien of uitgereikt.</p>:<div className="giveaway-awards">{awards.map(award=><article key={award.id}>
     <div>{award.winner_person_id?<Link href={`/app/community/${award.winner_person_id}`}><strong>{award.winner?.display_name??"Winnaar"}</strong></Link>:<strong>{award.status==="distributed"?"Vrij uitgedeeld":"Nog geen winnaar"}</strong>}<span>{award.quantity} {award.quantity===1?"stuk":"stuks"}{award.awarded_on?` · ${formatDate(award.awarded_on)}`:""}</span>{award.notes&&<p>{award.notes}</p>}</div>
     <div>{activity(award)}{award.claim_until&&["reserved","winner_known"].includes(award.status)&&!tickets.has(award.id)&&<span className={giveawayClaimOverdue(award,false,today)?"giveaway-warning":undefined}>{giveawayClaimOverdue(award,false,today)?"Niet gemeld tegen":"Melden tot"} {formatDate(award.claim_until)}</span>}{tickets.has(award.id)&&<span>{seesTickets?<Link href={`/app/tickets/${tickets.get(award.id)!.ticket_id}#giveaways`}>Ticket van de winnaar</Link>:"Gemeld via een ticket"}{tickets.get(award.id)!.opened_at?" · code bekeken":tickets.get(award.id)!.released_at?" · code vrijgegeven":""}</span>}</div><span className="giveaway-status">{giveawayAwardStatuses[award.status]}</span>
     {canManage&&hasCodes&&!codesResult?.error&&award.winner_person_id&&["winner_known","handed_over","shipped"].includes(award.status)&&(assigned.has(award.id)||stock.codes_free>0)&&<GiveawayAwardCode awardId={award.id} assigned={assigned.has(award.id)} released={Boolean(tickets.get(award.id)?.released_at)}/>}
    </article>)}</div>}
   </section>
   {hasCodes&&(canManage?<section className="form-card"><div className="form-heading"><h2>Codes</h2><span className="giveaway-code-count">{stock.codes_free} vrij van {stock.codes_total}</span></div>{codesResult?.error?<p className="error-note" role="alert">De codes konden niet worden geladen.</p>:<GiveawayCodesPanel itemId={id} codes={codes} room={item.quantity-codes.length} winners={Object.fromEntries(awards.map(award=>[award.id,award.winner?.display_name??"een winnaar"]))}/>}</section>
    :<section className="form-card"><div className="form-heading"><h2>Codes</h2></div><p className="form-help">{stock.codes_free} van {stock.codes_total} codes vrij. Alleen beheerders kunnen codes tonen.</p></section>)}
   {(item.description||item.notes)&&<section className="form-card record-notes"><div className="form-heading"><h2>Beschrijving en notities</h2></div>{item.description&&<MarkdownContent>{item.description}</MarkdownContent>}{item.notes&&<MarkdownContent>{item.notes}</MarkdownContent>}</section>}
   {canManage&&!awards.length&&!stock.codes_total&&<details className="contact-dossier-actions"><summary>Dossieracties</summary><form action={deleteGiveawayItem}><input type="hidden" name="id" value={id}/><ConfirmSubmitButton className="danger-button" message={`${item.name} uit de voorraadlijst verwijderen?`}><Trash2 size={14}/> Item verwijderen</ConfirmSubmitButton></form></details>}
  </div>
 </AppShell>;
}
