import { isNaturalPersonContact } from "./community-people";
import type {AssetFollowup,AssetUse,AssetRepair,AssetProjectUse,AssetCampaignUse,AssetContentUse} from "./asset-followup";
import {assetTypes} from "./asset-followup";
import {giveawayAvailable,giveawayStockMap,type GiveawayItem} from "./giveaways.ts";
import {randomUUID} from "node:crypto";
import {notFound,redirect} from "next/navigation";
import {requireActiveMembership} from "./auth-context";
import {hasPermission,type Capability} from "./permissions";
import {dossierEditorCatalog} from "./dossier-editor-catalog";
import {editorFields,type EditorRecord} from "./dossier-editor-draft";
import type {EditorOption} from "@/components/dossier-editor";
import {loadManagedChoices,choiceEditorOptions} from "./dossier-choices-server";

export async function loadDossierEditor(kind:string,id?:string,preset:EditorRecord={}){
 const cfg=dossierEditorCatalog[kind];if(!cfg)notFound();
 const {supabase,membership,user}=await requireActiveMembership();
 const capability=kind==="expense"&&id?"manageFinance":cfg.capability;
 if(capability!=="active"&&!hasPermission(membership,capability as Capability))redirect("/app?fout=geen-toegang");
 let record:EditorRecord|null=null;
 if(id){let query=supabase.from(cfg.table).select("*").eq("organization_id",membership.organization_id).eq("id",id);if(editorFields(kind,cfg.table).some(f=>f.name==="deleted_at"))query=query.is("deleted_at",null);
   const result=await query.maybeSingle();if(result.error)throw Error("De fiche kan niet worden geladen.");if(!result.data||result.data.deleted_at)notFound();record=result.data;
 }
 const permissions:Record<string,boolean>={extendedDossierLinks:process.env.BESC_DOSSIER_LINKS_ENABLED==="true"},parts:Record<string,EditorRecord[]>={};
 permissions.manageFinance=hasPermission(membership,"manageFinance");
 permissions.eventSponsors=membership.role==="admin"||membership.role==="board";
 await Promise.all(cfg.collections.map(async part=>{
   permissions[part.table]=(part.capability??cfg.capability)==="active"||hasPermission(membership,(part.capability??cfg.capability) as Capability);
   if(!id){parts[part.table]=[];return;}
   let query=supabase.from(part.table).select("*");
   if(part.through){
     const {data:relations,error}=await supabase.from("record_relationships").select("source_type,source_id,target_type,target_id").eq("organization_id",membership.organization_id).or(`and(source_type.eq.${part.entityValue},source_id.eq.${id},target_type.eq.task),and(target_type.eq.${part.entityValue},target_id.eq.${id},source_type.eq.task)`);
     if(error)throw Error("Eventtaken kunnen niet worden geladen.");
     const ids=(relations??[]).map(row=>row.source_type==="task"?row.source_id:row.target_id);if(!ids.length){parts[part.table]=[];return;}query=query.in("id",ids).eq("organization_id",membership.organization_id);
   }else if(part.table==="record_relationships")query=query.eq("organization_id",membership.organization_id).or(`and(source_id.eq.${id},source_type.eq.${part.entityValue}),and(target_id.eq.${id},target_type.eq.${part.entityValue})`);
   else query=query.eq(part.parentField,id);
   if(part.entityField&&part.table!=="record_relationships")query=query.eq(part.entityField,part.entityValue);
   if(part.table==="google_resource_links")query=query.in("resource_type",["document","folder"]);
   const {data,error}=await query;
   if(error){if(!permissions[part.table]){parts[part.table]=[];return;}throw Error(`De onderdelen van ${part.label} kunnen niet worden geladen.`);}
   parts[part.table]=(data??[]).filter(row=>!row.deleted_at&&(!row.organization_id||row.organization_id===membership.organization_id));
   if(part.table==="event_activities")parts[part.table].sort((a,b)=>Number(a.position)-Number(b.position)||String(a.created_at).localeCompare(String(b.created_at)));
   if(part.table==="comments")for(const row of parts[part.table])permissions[`comments:${row.id}`]=row.author_id===user.id;
 }));
 let assetFollowup:AssetFollowup|undefined;
 if(kind==="asset"&&id){
  const [uses,repairs,projectUses,campaignUses,contentUses]=await Promise.all([
   supabase.from("event_materials").select("id,event_id,name,status,pickup_at,return_at,events(title,status,start_at,end_at,start_date,end_date)").eq("organization_id",membership.organization_id).eq("asset_id",id).order("pickup_at",{ascending:false}),
   supabase.from("tasks").select("id,title,status,due_at").eq("organization_id",membership.organization_id).eq("repair_asset_id",id).is("deleted_at",null).order("created_at",{ascending:false}),
   supabase.from("project_materials").select("id,project_id,name,status,starts_at,ends_at,projects(title,start_date,due_date)").eq("organization_id",membership.organization_id).eq("asset_id",id).order("created_at",{ascending:false}),
   supabase.from("campaign_materials").select("id,campaign_id,name,status,starts_at,ends_at,campaigns(title,start_date,end_date)").eq("organization_id",membership.organization_id).eq("asset_id",id).order("created_at",{ascending:false}),
   supabase.from("content_materials").select("id,content_id,name,status,starts_at,ends_at,content_items(title,content_type)").eq("organization_id",membership.organization_id).eq("asset_id",id).order("starts_at",{ascending:false})
  ]);
  if(uses.error||repairs.error||projectUses.error||campaignUses.error||contentUses.error)throw Error("De materiaalplanning kan niet worden geladen. Controleer de migraties voor materiaalreserveringen.");
  assetFollowup={uses:((uses.data??[]) as unknown as AssetUse[]).filter(row=>row.events!==null),repairs:(repairs.data??[]) as AssetRepair[],projectUses:((projectUses.data??[]) as unknown as AssetProjectUse[]).filter(row=>row.projects!==null),
   campaignUses:((campaignUses.data??[]) as unknown as AssetCampaignUse[]).filter(row=>row.campaigns!==null),contentUses:((contentUses.data??[]) as unknown as AssetContentUse[]).filter(row=>row.content_items!==null)};
 }
 let naturalPersonOptions:EditorOption[]=[],giveawayRows:EditorRecord[]=[],livestreamRows:EditorRecord[]=[];
 const options:Record<string,EditorOption[]>=choiceEditorOptions(await loadManagedChoices(supabase,membership.organization_id));
 let assetCalendar;
 if(kind==="event"||kind==="project"){
  const {data,error}=await supabase.rpc("asset_booking_calendar",{p_organization_id:membership.organization_id});
  if(error)throw Error("De materiaalbeschikbaarheid kan niet worden gecontroleerd.");
  assetCalendar=data;
 }else if(kind==="campaign"||kind==="content"){
  // Alleen een hulp in de kiezer: de database weigert dubbele of ongeldige reserveringen altijd zelf.
  try{const {data,error}=await supabase.rpc("asset_booking_calendar",{p_organization_id:membership.organization_id});if(!error)assetCalendar=data;}catch{assetCalendar=undefined;}
 }
 const refs=new Set([cfg.table,...cfg.collections.map(part=>part.table)].flatMap(table=>editorFields(kind,table).flatMap(field=>field.reference?[field.reference]:[])));
 if(cfg.collections.some(part=>part.table==="record_relationships"))for(const target of ["projects","events","campaigns","content_items","partners","community_people","tasks"])refs.add(target);
 if(cfg.fields.includes("repair_asset_id"))refs.add("assets");
 if(kind==="expense"&&!permissions.manageFinance)refs.delete("budget_envelopes");
 // Composite foreign keys are represented explicitly rather than guessed from labels.
 for(const [field,target] of Object.entries({person_id:"community_people",responsible_person_id:"community_people",community_person_id:"community_people",owner_person_id:"community_people",holder_person_id:"community_people",owner_partner_id:"partners",purchase_expense_id:"expenses",asset_id:"assets",repair_asset_id:"assets"})){
   if([cfg,...cfg.collections].some(def=>def.fields.includes(field)))refs.add(target);
 }
 await Promise.all([...refs].map(async table=>{
   if(table==="profiles"){
     const {data,error}=await supabase.from("organization_members").select("user_id,profiles(display_name)").eq("organization_id",membership.organization_id).eq("status","active");
     if(error)throw Error("Accountkeuzes kunnen niet worden geladen.");
     options[table]=(data??[]).map(row=>({id:row.user_id,label:String((row.profiles as unknown as {display_name?:string}|null)?.display_name??"Account")}));return;
   }
   let lookup=supabase.from(table).select("*").eq("organization_id",membership.organization_id).limit(1000);
   if(table==="event_activities")lookup=lookup.eq("event_id",id??"00000000-0000-4000-8000-000000000000").order("position");
   if(table==="document_registry")lookup=lookup.order("label").order("id");
   const {data,error}=await lookup;
   if(error){options[table]=[];return;}
   const activeRows=(data??[]).filter(row=>!row.deleted_at);
   const toOption=(row:EditorRecord)=>({id:String(row.id),label:String(row.label??row.title??row.name??row.display_name??row.full_name??row.id),searchText:[row.handle,row.discord_handle,row.url].filter(Boolean).join(" "),url:typeof row.url==="string"?row.url:undefined});
   options[table]=activeRows.map(toOption);
   if(table==="giveaway_items")giveawayRows=activeRows;
   if(table==="content_items")livestreamRows=activeRows;
   if(table==="community_people"){
     naturalPersonOptions=activeRows.filter(isNaturalPersonContact).map(toOption);
     options.natural_person_contacts=naturalPersonOptions;
   }
 }));
 if(cfg.collections.some(part=>part.table==="giveaway_awards")){
  options.winner_person_id=naturalPersonOptions;
  if(cfg.table!=="giveaway_items"){
   // Alleen een hulp in de kiezer: de database bewaakt de voorraad altijd zelf.
   const linked=new Set((parts.giveaway_awards??[]).map(row=>String(row.item_id)));
   let stock=giveawayStockMap(null);
   try{const {data,error}=await supabase.rpc("giveaway_stock",{p_organization_id:membership.organization_id});if(!error)stock=giveawayStockMap(data);}catch{stock=giveawayStockMap(null);}
   options.giveaway_items=giveawayRows.filter(row=>row.status!=="archived"||linked.has(String(row.id))).map(row=>{
    const item=row as unknown as GiveawayItem,state=stock.get(item.id),available=state?giveawayAvailable(item,state):null;
    return {id:item.id,label:item.name+(item.platform?` (${item.platform})`:"")+(available===null?"":available?` — nog ${available} vrij`:" — niets meer vrij"),disabled:available===0};
   });
  }else{
   const linked=new Set((parts.giveaway_awards??[]).map(row=>String(row.content_id)));
   options.content_items=livestreamRows.filter(row=>row.content_type==="livestream"||linked.has(String(row.id))).map(row=>({id:String(row.id),label:String(row.title??row.id)}));
  }
 }
 for(const [field,target] of Object.entries({person_id:"community_people",responsible_person_id:"community_people",community_person_id:"community_people",owner_person_id:"community_people",holder_person_id:"community_people",owner_partner_id:"partners",purchase_expense_id:"expenses",asset_id:"assets",repair_asset_id:"assets"}))options[field]=target==="community_people"?naturalPersonOptions:options[target]??[];
 const typeOptions=options["choices:assets.asset_type"];
 if(typeOptions)options["choices:assets.asset_type"]=typeOptions.map(option=>({...option,label:assetTypes[option.id]&&option.label===option.id.replaceAll("_"," ")?assetTypes[option.id]:option.label}));
 return {kind,id:id??randomUUID(),record,parts,options,permissions,preset,assetFollowup,assetCalendar};
}
