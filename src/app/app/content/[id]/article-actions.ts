"use server";
import {randomUUID} from "node:crypto";
import {revalidatePath} from "next/cache";
import {requireActiveMembership} from "@/lib/auth-context";
import {hasPermission} from "@/lib/permissions";
import {articleFromEditor,type ArticleImage} from "@/lib/article-html";
import {f1PublicPayloadValid,f1Feedback} from "@/lib/f1-workflows";
import {f2Feedback} from "@/lib/f2-contract";
import {localDateTimeToIso,formatDateTimeLocal} from "@/lib/format";
import {websiteOrigin} from "@/lib/website-link";
import {registerWebsiteImage,websiteImagePreviews} from "@/lib/website-image";

export type ArticleState={ok?:string;error?:string;at?:number};
type Revision={id:string;revision:number;status:string;payload:Record<string,unknown>;payload_sha256:string;media_rights_document_id:string|null};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(error:string):ArticleState=>({error,at:Date.now()});
const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v as object).sort().map(k=>JSON.stringify(k)+":"+canonical((v as Record<string,unknown>)[k])).join(",")}}`:JSON.stringify(v);

async function context(contentId:string){
 if(!uuid.test(contentId))return null;
 const {supabase,membership}=await requireActiveMembership();
 if(!hasPermission(membership,"manageContent"))return null;
 const org=membership.organization_id;
 const [{data:item},{data:caps},{data:sites}]=await Promise.all([
  supabase.from("content_items").select("id,title,content_type,status,f1_revision").eq("organization_id",org).eq("id",contentId).is("deleted_at",null).maybeSingle(),
  supabase.rpc("f1_capabilities",{p_organization_id:org}),
  supabase.from("publication_sites").select("id,host,active").eq("organization_id",org).eq("active",true),
 ]);
 if(!item||!caps?.publication_editor)return null;
 return {supabase,org,item,caps:caps as Record<string,boolean>,sites:(sites??[]) as {id:string;host:string}[]};
}

/** Slaat het artikel op als concept en publiceert het desgewenst meteen (indienen, goedkeuren en vrijgeven). */
export async function saveArticle(_prev:ArticleState,form:FormData):Promise<ArticleState>{
 const contentId=String(form.get("content_id")??""),intent=form.get("intent")==="publish"?"publish":"save";
 const ctx=await context(contentId);if(!ctx)return fail("Je hebt voor dit artikel geen actuele bevoegdheid.");
 const {supabase,org,item,caps,sites}=ctx;
 const site=sites.find(s=>s.id===String(form.get("site_id")??""))??(sites.length===1?sites[0]:undefined);
 if(!site)return fail("Kies de website waarop het artikel moet komen.");
 const title=String(form.get("title")??"").trim(),summary=String(form.get("summary")??"").trim(),slug=String(form.get("slug")??"").trim();
 if(title.length<2||title.length>240)return fail("Geef een titel van 2 tot 240 tekens.");
 if(summary.length>2000)return fail("De samenvatting mag maximaal 2.000 tekens hebben.");
 if(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)||slug.length>160)return fail("De weblink mag enkel kleine letters, cijfers en koppeltekens bevatten.");
 const mediaPrefix=`https://${site.host}/media/`;
 const coverUrl=String(form.get("cover_url")??"").trim();
 const cover:ArticleImage|null=coverUrl?{url:coverUrl,alt:String(form.get("cover_alt")??"").trim(),credit:String(form.get("cover_credit")??"").trim()}:null;
 const {body,media,errors}=articleFromEditor(String(form.get("body_html")??""),cover);
 if(errors.length)return fail(errors[0]);
 if(!body)return fail("Het artikel heeft nog geen tekst.");
 // Elk beeld moet een geregistreerd websitebeeld van deze website zijn, allemaal onder hetzelfde rechtenbewijs.
 const ids=media.map(m=>m.url.startsWith(mediaPrefix)?m.url.slice(mediaPrefix.length):"");
 if(ids.some(id=>!uuid.test(id)))return fail("Gebruik enkel beelden uit de websitebeelden van deze website.");
 let rights:string|null=null;
 if(ids.length){
  const {data:rows}=await supabase.from("publication_media").select("public_media_id,document_id").eq("organization_id",org).eq("site_id",site.id).is("revoked_at",null).in("public_media_id",ids);
  const docs=new Set((rows??[]).map(r=>r.document_id as string));
  if((rows??[]).length!==new Set(ids).size)return fail("Een van de beelden is niet (meer) beschikbaar. Kies het beeld opnieuw.");
  if(docs.size!==1)return fail("Alle beelden van één artikel moeten onder hetzelfde bewijs van mediarechten vallen.");
  rights=[...docs][0];
 }
 const payload={title,summary,body:{format:"sanitized_html",value:body},slug,locale:"nl-BE",media};
 if(!f1PublicPayloadValid(payload,"news"))return fail("De tekst bevat opmaak die de website niet kan tonen. Verwijder ongewone opmaak en probeer opnieuw.");
 // Concept: hergebruik het laatste concept als er niets veranderde, anders een nieuwe versie.
 const {data:latestRows}=await supabase.from("publication_revisions").select("id,revision,status,payload,payload_sha256,media_rights_document_id").eq("organization_id",org).eq("source_type","news").eq("source_id",item.id).order("revision",{ascending:false}).limit(20);
 const revisions=(latestRows??[]) as Revision[];
 let current=revisions.find(r=>r.status!=="withdrawn"&&canonical(r.payload)===canonical(payload)&&(r.media_rights_document_id??null)===rights&&["draft","in_review","approved_for_publication"].includes(r.status));
 if(!current){
  const draft=await supabase.rpc("f1_workflow",{p_organization_id:org,p_operation:"publication.draft",p_data:{source_type:"news",source_id:item.id,expected_revision:item.f1_revision,payload,...(rights?{media_rights_document_id:rights}:{})},p_request_id:randomUUID()});
  if(draft.error)return fail(f1Feedback(draft.error));
  const id=(draft.data as {id?:string}|null)?.id;
  const {data:fresh}=await supabase.from("publication_revisions").select("id,revision,status,payload,payload_sha256,media_rights_document_id").eq("organization_id",org).eq("id",id??"").maybeSingle();
  if(!fresh)return fail("Het concept is opgeslagen, maar kon niet opnieuw worden gelezen. Vernieuw de pagina.");
  current=fresh as Revision;
  // Oudere concepten die nooit werden ingediend, ruimen we op zodat er één actueel concept is.
  for(const old of revisions.filter(r=>r.status==="draft"&&r.id!==current!.id))await supabase.rpc("f1_workflow",{p_organization_id:org,p_operation:"publication.withdraw",p_data:{id:old.id,expected_hash:old.payload_sha256},p_request_id:randomUUID()});
 }
 revalidatePath(`/app/content/${item.id}`);
 if(intent==="save")return {ok:`Concept opgeslagen (versie ${current.revision}). Het staat nog niet op de website.`,at:Date.now()};

 if(process.env.BESC_PUBLICATION_STAGING_ENABLED!=="true")return fail("Publiceren naar de website staat in deze omgeving uit. Het concept is wel opgeslagen.");
 if(media.length&&form.get("rights_confirmed")!=="on")return fail("Bevestig dat BESC de beelden mag gebruiken. Het concept is wel opgeslagen.");
 if(current.status==="draft"){
  const submit=await supabase.rpc("f1_workflow",{p_organization_id:org,p_operation:"publication.submit",p_data:{id:current.id,expected_hash:current.payload_sha256},p_request_id:randomUUID()});
  if(submit.error)return fail(f1Feedback(submit.error));current={...current,status:"in_review"};
 }
 if(current.status==="in_review"){
  if(!caps.publication_reviewer)return {ok:"Concept ingediend ter beoordeling. Een beoordelaar moet het nog goedkeuren.",at:Date.now()};
  const review=await supabase.rpc("f1_workflow",{p_organization_id:org,p_operation:"publication.review",p_data:{id:current.id,expected_hash:current.payload_sha256,decision:"approved_for_publication",reason:"Gepubliceerd vanuit het contentdossier",rights_confirmed:true},p_request_id:randomUUID()});
  if(review.error)return fail(f1Feedback(review.error));
 }
 const {data:entry}=await supabase.from("publication_entries").select("public_id,epoch,published_at,withdrawn_at").eq("organization_id",org).eq("site_id",site.id).eq("source_type","news").eq("source_id",item.id).maybeSingle();
 const chosen=String(form.get("published_at")??"").trim();
 let publishedAt=entry?.published_at as string|undefined??new Date().toISOString();
 if(chosen){const stamp=localDateTimeToIso(chosen);if(!stamp||formatDateTimeLocal(stamp)!==chosen)return fail("Deze publicatiedatum bestaat niet in de Belgische tijdzone.");publishedAt=stamp;}
 const release=await supabase.rpc("f2_workflow",{p_organization_id:org,p_operation:"release",p_data:{site_id:site.id,revision_id:current.id,expected_hash:current.payload_sha256,expected_epoch:Number(entry?.epoch??0),published_at:publishedAt,valid_until:null,reason:"Gepubliceerd vanuit het contentdossier"},p_request_id:randomUUID()});
 if(release.error)return fail(f2Feedback(release.error));
 const url=`${websiteOrigin(site.host)}/nieuws/${slug}`;
 await supabase.from("content_items").update({status:"published",publication_at:publishedAt,publication_url:url}).eq("organization_id",org).eq("id",item.id);
 revalidatePath(`/app/content/${item.id}`);
 return {ok:Date.parse(publishedAt)>Date.now()?`Gepland: het artikel verschijnt op ${formatDateTimeLocal(publishedAt).replace("T"," om ")}.`:"Gepubliceerd op de website.",at:Date.now()};
}

/** Laadt een beeld op voor dit artikel en geeft de medialink en een voorbeeldlink terug. */
export async function uploadArticleImage(form:FormData):Promise<{url?:string;preview?:string;error?:string}>{
 const ctx=await context(String(form.get("content_id")??""));if(!ctx)return {error:"Je hebt voor dit artikel geen actuele bevoegdheid."};
 if(process.env.BESC_PUBLICATION_STAGING_ENABLED!=="true")return {error:"Websitebeelden opladen staat in deze omgeving uit."};
 const site=ctx.sites.find(s=>s.id===String(form.get("site_id")??""));const document=String(form.get("document_id")??"");
 if(!site||!uuid.test(document))return {error:"Kies eerst het bewijs van mediarechten."};
 if(form.get("rights_confirmed")!=="on")return {error:"Bevestig eerst dat BESC dit beeld mag gebruiken."};
 const file=form.get("file");if(!(file instanceof File))return {error:"Kies een afbeelding."};
 const saved=await registerWebsiteImage(ctx.supabase,{org:ctx.org,site:site.id,document,file,formats:["png","webp","jpeg"]});
 if(saved.error)return {error:saved.error};
 const previews=await websiteImagePreviews([`${ctx.org}/${saved.id}.webp`]);
 return {url:`https://${site.host}/media/${saved.id}`,preview:previews[`${ctx.org}/${saved.id}.webp`]};
}
