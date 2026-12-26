import {ExternalLink} from "lucide-react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ArticleEditor,type ArticleMedia} from "@/components/article-editor";
import {editorFromArticle,type ArticleImage} from "@/lib/article-html";
import {formatDateTime,formatDateTimeLocal} from "@/lib/format";
import {websiteImagePreviews} from "@/lib/website-image";
import {websiteOrigin} from "@/lib/website-link";
import {saveArticle,uploadArticleImage} from "./article-actions";

type Revision={id:string;revision:number;status:string;payload:{title?:string;summary?:string;slug?:string;body?:{value?:string};media?:ArticleImage[]};created_at:string;media_rights_document_id:string|null};
type Entry={site_id:string;slug:string;selected_revision_id:string;published_at:string;withdrawn_at:string|null};
const statusLabel:Record<string,string>={draft:"Concept",in_review:"Ter beoordeling",approved_for_publication:"Goedgekeurd",changes_requested:"Aanpassingen gevraagd",withdrawn:"Ingetrokken"};

/** Tabblad "Website-artikel": de tekst van het blogartikel bewerken en publiceren. */
export async function ArticleTab({supabase,org,item,canManage}:{supabase:SupabaseClient;org:string;item:{id:string;title:string};canManage:boolean}){
 const [{data:caps},{data:sites},{data:revisionRows},{data:entryRows},{data:documents},{data:mediaRows}]=await Promise.all([
  supabase.rpc("f1_capabilities",{p_organization_id:org}),
  supabase.from("publication_sites").select("id,host").eq("organization_id",org).eq("active",true).order("created_at"),
  supabase.from("publication_revisions").select("id,revision,status,payload,created_at,media_rights_document_id").eq("organization_id",org).eq("source_type","news").eq("source_id",item.id).order("revision",{ascending:false}).limit(20),
  supabase.from("publication_entries").select("site_id,slug,selected_revision_id,published_at,withdrawn_at").eq("organization_id",org).eq("source_type","news").eq("source_id",item.id),
  supabase.from("document_registry").select("id,label").eq("organization_id",org).is("media_rights_revoked_at",null).order("label").limit(200),
  supabase.from("publication_media").select("public_media_id,site_id,document_id,storage_path,width,height,created_at").eq("organization_id",org).is("revoked_at",null).order("created_at",{ascending:false}).limit(200),
 ]);
 const siteList=(sites??[]) as {id:string;host:string}[];
 const revisions=(revisionRows??[]) as Revision[];
 const entries=((entryRows??[]) as Entry[]).filter(e=>!e.withdrawn_at);
 const site=siteList.find(s=>entries.some(e=>e.site_id===s.id))??siteList[0];
 if(!site)return <section className="form-card"><h2>Website-artikel</h2><p>Er is nog geen actieve website gekoppeld. Voeg die eerst toe bij Administratie › Website.</p></section>;
 const entry=entries.find(e=>e.site_id===site.id);
 const live=entry?revisions.find(r=>r.id===entry.selected_revision_id):undefined;
 const working=revisions.find(r=>r.status!=="withdrawn")??live;
 const siteMedia=((mediaRows??[]) as {public_media_id:string;site_id:string;document_id:string;storage_path:string;width:number|null;height:number|null;created_at:string}[]).filter(m=>m.site_id===site.id);
 const previews=await websiteImagePreviews(siteMedia.map(m=>m.storage_path));
 const library:ArticleMedia[]=siteMedia.map(m=>({url:`https://${site.host}/media/${m.public_media_id}`,preview:previews[m.storage_path]??"",documentId:m.document_id,label:`${formatDateTime(m.created_at)}${m.width?` · ${m.width}×${m.height}`:""}`}));
 const previewOf=(url:string)=>library.find(m=>m.url===url)?.preview||url;
 const payload=working?.payload??{};
 const media=(payload.media??[]) as ArticleImage[];
 const cover=media[0]?{url:media[0].url,alt:media[0].alt,credit:media[0].credit??""}:null;
 const body=editorFromArticle(String(payload.body?.value??""),media,previewOf);
 const documentId=working?.media_rights_document_id??library[0]?.documentId??"";
 const liveUrl=entry?`${websiteOrigin(site.host)}/nieuws/${entry.slug}`:null;
 const pendingNewer=working&&live&&working.id!==live.id;
 const scheduled=entry?Date.parse(entry.published_at)>new Date().getTime():false;
 const canEdit=canManage&&Boolean(caps?.publication_editor);
 const canPublish=canEdit&&Boolean(caps?.publication_reviewer)&&process.env.BESC_PUBLICATION_STAGING_ENABLED==="true";
 return <section className="article-tab">
  <div className="article-status">
   <div><span>Op de website</span><strong>{entry?scheduled?`Gepland voor ${formatDateTime(entry.published_at)}`:`Online sinds ${formatDateTime(entry.published_at)}`:"Nog niet gepubliceerd"}</strong>{live&&<small>Versie {live.revision}</small>}</div>
   <div><span>Werkversie</span><strong>{working?`Versie ${working.revision} · ${statusLabel[working.status]??working.status}`:"Nog geen tekst"}</strong>{pendingNewer&&<small>Nieuwer dan wat online staat: nog publiceren.</small>}</div>
   {liveUrl&&<a href={liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Bekijk op de website</a>}
  </div>
  {canEdit?<ArticleEditor contentId={item.id} sites={siteList.map(s=>({id:s.id,host:new URL(websiteOrigin(s.host)).host}))} siteId={site.id} documents={(documents??[]) as {id:string;label:string}[]} documentId={documentId} library={library}
   initial={{title:String(payload.title??item.title),summary:String(payload.summary??""),slug:String(payload.slug??entry?.slug??""),publishedAt:entry?formatDateTimeLocal(entry.published_at):"",body,cover}}
   slugLocked={Boolean(entry)} canPublish={canPublish} publishLabel={entry?"Wijzigingen publiceren":"Publiceren"} save={saveArticle} upload={uploadArticleImage}/>
  :<article className="form-card"><h2>{String(payload.title??item.title)}</h2><p>{String(payload.summary??"")}</p><p className="muted">Je kan dit artikel lezen maar niet bewerken. Vraag de rol publicatie-editor aan een beheerder.</p></article>}
  {revisions.length>0&&<details className="article-history"><summary>Versiegeschiedenis ({revisions.length})</summary><ul>{revisions.map(r=><li key={r.id}>Versie {r.revision} · {statusLabel[r.status]??r.status} · {formatDateTime(r.created_at)}{r.id===live?.id?" · staat online":""}</li>)}</ul></details>}
 </section>;
}
