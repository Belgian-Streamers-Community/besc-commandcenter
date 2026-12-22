"use client";
import {ImageLinkPreview} from "./image-link-preview";
import {dossierImagePreviewSource} from "@/lib/dossier-link-types";
import Link from "next/link";
import {communityProfileTypes} from "@/lib/community-people";
import {partnerRoleLabels} from "@/lib/f1-workflows";
import {assetHasPurchaseFields,assetAcquisitions,assetFieldVisible,assetReservationTables,assetStorageValues,materialPeriod,materialBlocked,type AssetCalendar,type AssetFollowup} from "@/lib/asset-followup";
import {assetStatuses} from "@/lib/asset-bulk";
import {AssetPlanning} from "./asset-planning";
import {useEffect,useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {RichTextField} from "./rich-text-field";
import {isRichTextField} from "@/lib/rich-text";
import {giveawayFieldVisible,giveawayPlatforms} from "@/lib/giveaways";
import {dossierEditorCatalog,dossierFieldTab,type EditorCollection} from "@/lib/dossier-editor-catalog";
import {buildEditorBundle,createDossierDraft,defaultEditorValues,editorFields,editorHasChanges,validateEditorIssues,type DossierDraft,type DraftRow,type EditorBundle,type EditorRecord,type EditorIssue,type FieldSchema} from "@/lib/dossier-editor-draft";
import {dossierFieldLabel,dossierChoiceLabel} from "@/lib/dossier-editor-labels";
import {formatDateTimeLocal,localDateTimeToIso} from "@/lib/format";
import {eventEditorStorageValues} from "@/lib/event-editor-timing";
import {eventPartnerIds,eventPartnerForRow,selectEventPartners} from "@/lib/event-editor-partners";
import {editorIssueText} from "@/lib/dossier-editor-feedback";
import {managedChoice,choiceKey,choiceOptionKey} from "@/lib/dossier-choices";
import {hasDossierDriveFolder,unlinkDossierDriveFolder} from "@/lib/dossier-drive-unlink";
import {SocialChannelPicker,SocialChannelPanel,SocialStatsPanel} from "./social-post-editor";
import {activeChannelRows,channelTabId,isSocialCustomTab,SOCIAL_VARIANTS} from "@/lib/social-post-channels";

export type EditorOption={id:string;label:string;searchText?:string;url?:string;disabled?:boolean};
function ArrayField({id,label,value,disabled,onChange}:{id:string;label:string;value:unknown;disabled:boolean;onChange:(value:string[])=>void}){
  const [text,setText]=useState(Array.isArray(value)?value.join(", "):String(value??""));
  return <label htmlFor={id}>{label}<input id={id} disabled={disabled} value={text} onChange={event=>{setText(event.target.value);onChange(event.target.value.split(",").map(item=>item.trim()).filter(Boolean));}}/><small>Meerdere waarden scheiden met een komma.</small></label>;
}
function ReferenceField({id,label,value,choices,disabled,required,onChange}:{id:string;label:string;value:string;choices:EditorOption[];disabled:boolean;required:boolean;onChange:(value:string|null)=>void}){
  const [query,setQuery]=useState("");
  const filtered=choices.filter(choice=>choice.id===value||`${choice.label} ${choice.searchText??""}`.toLocaleLowerCase("nl-BE").includes(query.toLocaleLowerCase("nl-BE")));
  return <label htmlFor={id}>{label}{choices.length>10&&<input disabled={disabled} aria-label={`Zoek ${label.toLowerCase()}`} placeholder="Zoeken…" type="search" value={query} onChange={event=>setQuery(event.target.value)}/>}<select id={id} disabled={disabled} aria-required={required} value={value} onChange={event=>onChange(event.target.value||null)}><option value="">Kies…</option>{filtered.map(choice=><option key={choice.id} value={choice.id} disabled={choice.disabled}>{choice.label}</option>)}{value&&!choices.some(choice=>choice.id===value)&&<option value={value}>Huidige koppeling</option>}</select></label>;
}
type SaveResult={ok:boolean;message?:string;href?:string;issues?:EditorIssue[]};
function MultiReferenceField({id,choices,selected,disabled,onChange}:{id:string;choices:EditorOption[];selected:string[];disabled:boolean;onChange:(ids:string[])=>void}){
  const [query,setQuery]=useState("");
  const available:EditorOption[]=[...choices,...selected.filter(value=>!choices.some(choice=>choice.id===value)).map(value=>({id:value,label:"Huidige koppeling"}))];
  const filtered=available.filter(choice=>`${choice.label} ${choice.searchText??""}`.toLocaleLowerCase("nl-BE").includes(query.toLocaleLowerCase("nl-BE")));
  return <fieldset className="event-partner-picker"><legend>Sponsors / partners</legend><details><summary>{selected.length?`${selected.length} geselecteerd`:"Kies sponsors / partners…"}</summary><input id={id} aria-label="Zoek sponsors / partners" type="search" disabled={disabled} value={query} placeholder="Zoeken…" onChange={e=>setQuery(e.target.value)}/><div className="event-partner-options">{filtered.map(choice=><label className="inline-check" key={choice.id}><input type="checkbox" disabled={disabled} checked={selected.includes(choice.id)} onChange={e=>onChange(e.target.checked?[...selected,choice.id]:selected.filter(value=>value!==choice.id))}/>{choice.label}</label>)}{!filtered.length&&<p className="form-help">Geen sponsors gevonden.</p>}</div></details><small>Je kunt meerdere sponsors koppelen. Ze worden samen met het event opgeslagen.</small></fieldset>;
}
export type DossierEditorProps={
  kind:string;id:string;record?:EditorRecord|null;parts?:Record<string,EditorRecord[]>;
  options?:Record<string,EditorOption[]>;permissions?:Record<string,boolean>;
  mode:"create"|"edit";cancelHref:string;
  initialValues?:EditorRecord;
  initialTab?:string;
  assetFollowup?:AssetFollowup;
  assetCalendar?:AssetCalendar[];
  onSave?:(bundle:EditorBundle)=>Promise<SaveResult>;
};

export function DossierEditor({kind,id,record=null,parts={},options={},permissions={},mode,cancelHref,onSave,initialValues={},initialTab,assetFollowup,assetCalendar=[]}:DossierEditorProps){
  const router=useRouter();
  const cfg=dossierEditorCatalog[kind];
  const visibleRootFields=editorFields(kind,cfg.table).filter(field=>kind!=="event"||!["start_at","end_at"].includes(field.name));
  const [draft,setDraft]=useState<DossierDraft>(()=>{const created=createDossierDraft(kind,id,record,parts);if(!record)created.values={...created.values,...initialValues};return created;});
  const channelRows=kind==="social"?activeChannelRows(draft):[];
  const tabs:{id:string;label:string}[]=kind==="inbox"?cfg.tabs.filter(item=>item.id==="algemeen"):kind==="social"?cfg.tabs.flatMap(item=>item.id==="kanalen"?channelRows.map(row=>({id:channelTabId(row),label:String(row.values.platform)})):[item]):[...cfg.tabs];
  const [requestedTab,setTab]=useState<string>(initialTab==="kanalen"&&channelRows[0]?channelTabId(channelRows[0]):cfg.tabs.find(item=>item.id===initialTab)?.id??cfg.tabs[0].id),[saving,setSaving]=useState(false),[message,setMessage]=useState("");
  const tab=tabs.some(item=>item.id===requestedTab)?requestedTab:tabs[0].id;
  const issueTab=(issue:EditorIssue)=>{if(kind==="social"&&issue.collection===SOCIAL_VARIANTS){const row=channelRows.find(item=>item.id===issue.rowId||item.localId===issue.rowId);return row?(issue.field?.startsWith("stat")?"statistieken":channelTabId(row)):tabs[0].id;}return issue.tab;};
  const [issues,setIssues]=useState<EditorIssue[]>([]);
  const [partnerContribution,setPartnerContribution]=useState('');
  const dirty=editorHasChanges(draft);
  const folderUnlinkPending=!hasDossierDriveFolder(draft)&&(Boolean(draft.base?.drive_url)||(draft.parts.google_resource_links??[]).some(row=>row.deleted&&row.base?.resource_type==="folder"));
  const [touched,setTouched]=useState(false);
  useEffect(()=>{
    if(!dirty||!touched)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();};
    const leave=(event:MouseEvent)=>{const link=event.target instanceof Element?event.target.closest("a"):null;if(!link||link.target==="_blank"||event.ctrlKey||event.metaKey||event.shiftKey||link.download||link.href===window.location.href)return;if(!window.confirm("Niet-opgeslagen wijzigingen verwerpen?")){event.preventDefault();event.stopPropagation();}};
    window.addEventListener("beforeunload",warn);document.addEventListener("click",leave,true);return()=>{window.removeEventListener("beforeunload",warn);document.removeEventListener("click",leave,true);};
  },[dirty,touched]);
  function cancel(){if(!dirty||!touched||window.confirm("Niet-opgeslagen wijzigingen verwerpen?"))router.push(cancelHref);}
  function updateRoot(name:string,value:unknown){setTouched(true);setDraft(current=>({...current,values:{...(kind==="asset"&&name==="acquisition_type"?assetStorageValues({...current.values,[name]:value}):{...current.values,[name]:value})}}));}
  function updateRow(part:EditorCollection,row:DraftRow,name:string,value:unknown){
    setTouched(true);
    setDraft(current=>({...current,parts:{...current.parts,[part.table]:(current.parts[part.table]??[]).map(item=>{
      if(item.localId!==row.localId)return item;
      const values={...item.values,[name]:value};
      if(name==="document_id"&&value){const doc=options.document_registry?.find(d=>d.id===value);if(doc){values.url=doc.url;values.label=values.label||doc.label;}}
      if(name==="url"&&value!==item.values.url)values.document_id=null;
      if(name==="asset_id"&&value&&!values.name)values.name=options.assets?.find(a=>a.id===value)?.label??"Materiaal";
      return {...item,values};
    })}}));
  }
  function addRow(part:EditorCollection){setTouched(true);const uuid=crypto.randomUUID();setDraft(current=>({...current,parts:{...current.parts,[part.table]:[...(current.parts[part.table]??[]),{localId:uuid,id:part.key&&part.key!=="id"?"":uuid,values:{...defaultEditorValues(kind,part.table),...(part.table==="record_relationships"?{source_id:id,source_type:part.entityValue}:{})},base:null,deleted:false}]}}));}
  function toggleRemoval(part:EditorCollection,row:DraftRow){setTouched(true);setDraft(current=>({...current,parts:{...current.parts,[part.table]:(current.parts[part.table]??[]).map(item=>item.localId===row.localId?{...item,deleted:!item.deleted}:item)}}));}
  function input(field:FieldSchema,values:EditorRecord,change:(name:string,value:unknown)=>void,readonly=false,prefix=id,table=cfg.table){
    readonly=readonly||(table==="expenses"&&field.name==="budget_id"&&permissions.manageFinance===false);
    const value=values[field.name]??"",label=field.name==="document_id"&&["asset_document_links","record_links"].includes(table)?"Document uit register":dossierFieldLabel(field.name,table),inputId=`${field.name}-${prefix}`;
    const invalid=issues.some(issue=>issue.field===field.name&&issue.rowId===prefix);
    const shared={id:inputId,disabled:readonly||saving,"aria-required":field.required,"aria-invalid":invalid||undefined,"aria-describedby":invalid?"dossier-save-feedback":undefined};
    const managed=managedChoice(table,field.name),managedOptions=options[choiceOptionKey(table,field.name)]??[];
    const known=(managed?managedOptions.map(option=>option.id):field.options).filter(choice=>field.name==="link_type"&&table==="record_links"&&!permissions.extendedDossierLinks?!["image","folder","application"].includes(choice):field.name==="target_type"?['project','event','campaign','content','partner','community_person','task'].includes(choice):field.name==="resource_type"?['document','folder'].includes(choice):field.name==="status"&&table==="expenses"?!['paid','approved','reimbursed'].includes(choice):field.name==="status"&&table==="budget_envelopes"?choice!=="approved":true);
    const relationTable=({project:"projects",event:"events",campaign:"campaigns",content:"content_items",partner:"partners",community_person:"community_people",task:"tasks"} as Record<string,string>)[String(values.target_type??"")];
    const personOnly=["person_id","responsible_person_id","owner_person_id","holder_person_id","winner_person_id"].includes(field.name)||(table==="kpi_records"&&field.name==="community_person_id");
    const candidates=field.name==="target_id"?options[relationTable]??[]:personOnly?options.natural_person_contacts??[]:field.reference?options[field.reference]??[]:options[field.name]??[];
    const linkedPending=(draft.parts[field.reference??""]??[]).filter(row=>!row.deleted).map(row=>({id:row.id,label:String(row.values.title??row.values.name??"Nieuw onderdeel")}));
    let adjustedCandidates=field.name==="activity_id"?candidates.filter(option=>!(draft.parts.event_activities??[]).some(row=>row.id===option.id&&row.deleted)):candidates;
    if(field.name==="asset_id"&&assetReservationTables.includes(table)){
      const period=materialPeriod(table,values,kind==="event"?eventEditorStorageValues(draft.values):draft.values);
      adjustedCandidates=candidates.map(option=>{const reason=materialBlocked(assetCalendar.find(row=>row.id===option.id),period,table,String(values.id??prefix));return {...option,disabled:Boolean(reason),label:option.label+(reason?" — "+reason:"")};});
    }
    const choices=[...adjustedCandidates,...linkedPending.filter(row=>!candidates.some(candidate=>candidate.id===row.id))];
    if(kind==="event"&&table==="events"&&field.name==="partner_id")return <MultiReferenceField key={field.name} id={inputId} choices={choices} selected={eventPartnerIds(draft)} disabled={readonly||saving||permissions.eventSponsors===false} onChange={ids=>{setTouched(true);setDraft(current=>selectEventPartners(current,ids,()=>crypto.randomUUID()));}}/>;
    if(table==="community_people"&&field.name==="person_type")return <label key={field.name} htmlFor={inputId}>{label}<select {...shared} value={String(value)} onChange={e=>change(field.name,e.target.value)}>{Object.entries(communityProfileTypes).map(([type,label])=><option key={type} value={type}>{label}</option>)}</select></label>;
    if(kind==="asset"&&table==="assets"&&["status","acquisition_type"].includes(field.name)){
      const labels:Record<string,string>=field.name==="status"?assetStatuses:assetAcquisitions;
      return <label key={field.name} htmlFor={inputId}>{label}<select {...shared} value={String(value)} onChange={e=>change(field.name,e.target.value||null)}><option value="">Kies…</option>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>;
    }
    if(field.type==="boolean")return <label className="inline-check" key={field.name}><input {...shared} type="checkbox" checked={Boolean(value)} onChange={e=>change(field.name,e.target.checked)}/>{label}</label>;
    if(field.type==="uuid")return <ReferenceField key={field.name} id={inputId} label={label} value={String(value)} choices={choices} disabled={readonly||saving} required={field.required} onChange={value=>change(field.name,value)}/>;
    if(known.length||managed)return <label key={field.name} htmlFor={inputId}>{label}<select {...shared} value={String(value)} onChange={e=>change(field.name,e.target.value||null)}><option value="">Kies…</option>{known.map(choice=><option key={choice} value={choice}>{managed?managedOptions.find(option=>option.id===choice)?.label:dossierChoiceLabel(choice,table,field.name)}</option>)}{value&&!known.includes(String(value))&&<option value={String(value)}>{dossierChoiceLabel(String(value),table,field.name)}</option>}</select></label>;
    if(field.type.endsWith("[]"))return <ArrayField key={field.name} id={inputId} label={label} value={value} disabled={readonly||saving} onChange={value=>change(field.name,value)}/>;
    if(isRichTextField(field.name))return <RichTextField key={field.name} id={inputId} label={label} value={String(value)} disabled={readonly||saving} onChange={value=>change(field.name,value||null)}/>;
    if(table==="events"&&["start_date","end_date"].includes(field.name)){
      const prefix=field.name==="start_date"?"start":"end",timeName=`${prefix}_time`,timeId=`${timeName}-${id}`;
      const minimum=prefix==="end"?String(values.start_date??""):undefined;
      const minimumTime=prefix==="end"&&values.start_date===values.end_date?String(values.start_time??""):undefined;
      return <div key={field.name} className="event-timing-fields"><label htmlFor={inputId}>{label}<input {...shared} type="date" min={minimum||undefined} value={String(value).slice(0,10)} onChange={e=>change(field.name,e.target.value||null)}/></label><label htmlFor={timeId}>{prefix==="start"?"Starttijd":"Eindtijd"}<input id={timeId} type="time" min={minimumTime||undefined} disabled={readonly||saving} value={String(values[timeName]??"")} onChange={e=>change(timeName,e.target.value)}/><small>Optioneel · Europe/Brussels</small></label></div>;
    }
    const numeric=/^(integer|bigint|smallint|numeric|decimal)/.test(field.type),date=field.type==="date",timestamp=/timestamp|timestamptz/.test(field.type);
    const type=numeric?"number":timestamp?"datetime-local":date?"date":/(_url|^url$|website)/.test(field.name)?"url":field.name==="email"?"email":"text";
    const suggestions=table==="giveaway_items"&&field.name==="platform"?`${inputId}-suggesties`:undefined;
    return <label key={field.name} htmlFor={inputId}>{label}{suggestions&&<datalist id={suggestions}>{giveawayPlatforms.map(name=><option key={name} value={name}/>)}</datalist>}<input {...shared} list={suggestions} type={type} step={numeric?(/numeric|decimal/.test(field.type)?"0.01":"1"):undefined} value={timestamp&&value?formatDateTimeLocal(String(value)):date?String(value).slice(0,10):String(value)} onChange={e=>change(field.name,numeric?(e.target.value===""?null:Number(e.target.value)):timestamp?localDateTimeToIso(e.target.value):e.target.value||null)}/></label>;
  }
  function giveawayRowTitle(values:EditorRecord){
    const item=kind==="giveaway"?null:options.giveaway_items?.find(option=>option.id===values.item_id)?.label.split(" — ")[0]??"Nieuwe give-away";
    const winner=values.winner_person_id?options.natural_person_contacts?.find(option=>option.id===values.winner_person_id)?.label??"Winnaar":dossierChoiceLabel(String(values.status??"reserved"),"giveaway_awards","status");
    return `${values.quantity??1} × ${item?`${item} — `:""}${winner}`;
  }
  async function save(event:FormEvent){
    event.preventDefault();if(saving||!onSave)return;
    const choiceValues=Object.fromEntries(Object.entries(options).filter(([key])=>key.startsWith("choices:")).map(([key,rows])=>[key.slice(8),rows.map(row=>row.id)]));
    for(const def of [cfg,...cfg.collections])for(const field of editorFields(kind,def.table))if(managedChoice(def.table,field.name))choiceValues[choiceKey(def.table,field.name)]??=[];
    const bundle=buildEditorBundle(draft),problems=validateEditorIssues(bundle,cfg,choiceValues);
    if(partnerContribution)bundle.partner_contribution=partnerContribution;
    if(kind==='campaign'&&draft.values.partner_id&&(bundle.root.new||bundle.root.values.partner_id)&&!partnerContribution){setMessage('Kies de expliciete bijdrage van de partner en bevestig vooraf de actuele rol bij Gedeelde werkstromen.');return;}
    setIssues(problems);
    if(problems.length){setMessage("Controleer de onderstaande velden. Er is niets opgeslagen.");return;}
    setSaving(true);setMessage("");
    try{
      const result=await onSave(bundle);
      if(!result.ok){setIssues(result.issues??[]);setMessage(result.message||"Er is niets opgeslagen. Controleer de gegevens en probeer opnieuw.");return;}
      if(result.href){router.push(result.href);router.refresh();}
      else setMessage("Het volledige dossier is opgeslagen.");
    }catch{setMessage("Opslaan kon niet worden bevestigd. Je wijzigingen blijven in dit formulier staan.");}
    finally{setSaving(false);}
  }
  return <form className="dossier-editor" onSubmit={save} noValidate>
    {kind==='campaign'&&Boolean(draft.values.partner_id)&&<label>Expliciete partnerbijdrage<select value={partnerContribution} onChange={e=>setPartnerContribution(e.target.value)}><option value="">Kies bij nieuwe of gewijzigde partner</option>{Object.entries(partnerRoleLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select><small>Deze keuze vraagt een bevestigde partnerrol en een toegewezen partnerwerkstroom. De bestaande hoofdclassificatie blijft behouden.</small></label>}
    <div className="dossier-editor-heading"><h2>{mode==="create"?`Nieuw: ${cfg.label}`:`${cfg.label} bewerken`}</h2><span>{dirty?"Niet opgeslagen":"Geen wijzigingen"}</span></div>
    {tabs.length>1&&<div className="event-dossier-tabs dossier-editor-tabs" role="tablist" aria-label="Dossieronderdelen">{tabs.map(item=><button type="button" role="tab" id={`editor-tab-${item.id}`} aria-controls={`editor-panel-${item.id}`} aria-selected={tab===item.id} tabIndex={tab===item.id?0:-1} key={item.id} onClick={()=>setTab(item.id)} onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();const index=tabs.findIndex(t=>t.id===tab);const next=e.key==="Home"?0:e.key==="End"?tabs.length-1:(index+(e.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;setTab(tabs[next].id);document.getElementById(`editor-tab-${tabs[next].id}`)?.focus();}}>{item.label}</button>)}</div>}
    {message&&<div id="dossier-save-feedback" className="error-note" role="alert"><p>{message}</p>{issues.length>0&&<ul>{issues.map((issue,index)=><li key={index}>{issueTab(issue)?<button type="button" className="dossier-error-link" onClick={()=>{const target=issueTab(issue)!;setTab(target);setTimeout(()=>{const field=issue.field&&document.getElementById(`${issue.field}-${issue.rowId??id}`);(field||document.getElementById(`editor-panel-${target}`))?.focus();},0);}}>{editorIssueText(issue)}</button>:editorIssueText(issue)}</li>)}</ul>}</div>}
    {tabs.map(item=><section key={item.id} role={tabs.length>1?"tabpanel":undefined} id={`editor-panel-${item.id}`} aria-labelledby={tabs.length>1?`editor-tab-${item.id}`:undefined} aria-label={tabs.length===1?item.label:undefined} hidden={tab!==item.id} className="dossier-editor-panel" tabIndex={-1}>
      {item.id==="documenten"&&(hasDossierDriveFolder(draft)||folderUnlinkPending)&&<section className="dossier-editor-basics"><h3>Drive-mapkoppeling</h3><p className="form-help">Ontkoppelen verwijdert de maplink en mapregistratie uit deze fiche. De map en bestanden in Google Drive en afzonderlijk gekoppelde documenten blijven behouden. Bevestig daarna met Alles opslaan.</p>{folderUnlinkPending&&<p role="status">De map wordt ontkoppeld zodra je Alles opslaan kiest. Annuleren bewaart de koppeling.</p>}<button type="button" disabled={saving||folderUnlinkPending||Boolean((draft.parts.google_resource_links??[]).some(row=>!row.deleted&&row.values.resource_type==="folder")&&permissions.google_resource_links!==true)} onClick={()=>{setTouched(true);setDraft(current=>unlinkDossierDriveFolder(current));}}>Map ontkoppelen bij opslaan</button></section>}
      {visibleRootFields.some(field=>dossierFieldTab(field.name,cfg)===item.id)&&<section className="dossier-editor-basics"><h3>{item.label}</h3><div className="dossier-editor-fields">{visibleRootFields.filter(field=>dossierFieldTab(field.name,cfg)===item.id&&(kind!=="asset"||assetFieldVisible(field.name,draft.values))&&(kind!=="giveaway"||giveawayFieldVisible(field.name,draft.values))).map(field=>input(field,draft.values,updateRoot))}</div></section>}
      {kind==="social"&&item.id==="algemeen"&&<SocialChannelPicker draft={draft} disabled={saving||permissions[SOCIAL_VARIANTS]!==true} onChange={next=>{setTouched(true);setDraft(next);}}/>}
      {kind==="social"&&item.id.startsWith("kanaal-")&&(()=>{const row=channelRows.find(candidate=>channelTabId(candidate)===item.id);const part=cfg.collections.find(candidate=>candidate.table===SOCIAL_VARIANTS);return row&&part?<SocialChannelPanel row={row} fields={editorFields(kind,SOCIAL_VARIANTS)} render={(field)=>input(field,row.values,(name,value)=>updateRow(part,row,name,value),permissions[SOCIAL_VARIANTS]!==true,row.localId,SOCIAL_VARIANTS)} copyInvalid={issues.some(issue=>issue.field==="copy"&&(issue.rowId===row.id||issue.rowId===row.localId))} disabled={saving||permissions[SOCIAL_VARIANTS]!==true} onCopy={value=>updateRow(part,row,"copy",value)}/>:null;})()}
      {kind==="social"&&item.id==="statistieken"&&(()=>{const part=cfg.collections.find(candidate=>candidate.table===SOCIAL_VARIANTS);return part?<SocialStatsPanel rows={channelRows} fields={editorFields(kind,SOCIAL_VARIANTS)} render={(row,field)=>input(field,row.values,(name,value)=>updateRow(part,row,name,value),permissions[SOCIAL_VARIANTS]!==true,row.localId,SOCIAL_VARIANTS)}/>:null;})()}
      {kind==="asset"&&item.id==="algemeen"&&!assetHasPurchaseFields(draft.values)&&<p className="form-help">{draft.values.acquisition_type?"Aankoopdatum, waarden en factuur horen alleen bij aangekocht materiaal. Bij bruikleen kies je de eigenaar en eventueel de periode waarin we het toestel mogen gebruiken.":"Kies de herkomst. Bestaande aankoopgegevens blijven behouden zolang je geen herkomst wijzigt."}</p>}
      {kind==="giveaway"&&item.id==="algemeen"&&draft.values.item_type!=="physical"&&<p className="form-help">De codes zelf voeg je na het opslaan toe op de fiche. Zo komen ze nooit in dit formulier of in een zoekresultaat terecht.</p>}
      {kind==="asset"&&item.id==="planning"&&<><AssetPlanning followup={assetFollowup} status={String(draft.values.status??"active")}/>{mode==="edit"?<Link className="asset-repair-action" href={"/app/materialen?nieuw=taak&herstel_asset_id="+id}>Hersteltaak aanmaken</Link>:<p className="form-help">Sla het materiaal eerst op om een hersteltaak te koppelen.</p>}</>}
      {cfg.collections.filter(part=>part.tab===item.id).map(part=>{
        const rows=(draft.parts[part.table]??[]).filter(row=>kind!=="event"||part.table!=="record_relationships"||!eventPartnerForRow(row,id)),canManage=permissions[part.table]===true;
        return <section className={`dossier-editor-collection ${part.table==="event_schedule_items"?"event-agenda-editor-collection":""}`} key={part.table}><div className="form-heading"><h3>{part.label}</h3>{canManage&&(!part.singleton||!rows.some(row=>!row.deleted))&&<button type="button" disabled={saving} onClick={()=>addRow(part)}>Toevoegen</button>}</div>
          {["event_materials","project_materials"].includes(part.table)&&<p className="form-help">Vul de gebruiksperiode in of gebruik de event- of projectperiode. Materiaal met een overlappende reservering of een open hersteltaak is niet selecteerbaar. Op andere data blijft het reserveerbaar.</p>}
          {part.table==="giveaway_awards"&&<p className="form-help">{kind==="giveaway"?"Koppel elke uitreiking aan hoogstens één event, campagne, project of livestream.":"Kies een item uit de voorraadlijst."} Zolang er geen winnaar is, laat je de status op Voorzien. Kies Uitgedeeld zonder winnaar voor goodies die je vrij uitdeelt.</p>}
          {!rows.length&&<p className="form-help">Nog geen onderdelen toegevoegd.</p>}
          {!canManage&&<p className="form-help">Je kunt deze onderdelen bekijken. Wijzigen vraagt een aanvullende bevoegdheid.</p>}
          {rows.map(row=>{
            const canEdit=canManage&&permissions[`${part.table}:${row.id}`]!==false;
            const incoming=part.table==="record_relationships"&&row.base?.target_id===id&&row.base?.target_type===part.entityValue;
            const values=incoming?{...row.values,target_type:row.values.source_type,target_id:row.values.source_id}:row.values;
            return <details key={row.localId} open={!row.base||row.deleted||issues.some(issue=>issue.rowId===row.id&&issue.collection===part.table)} className={`dossier-editor-row ${row.deleted?"pending-removal":""}`}><summary>{part.table==="giveaway_awards"?giveawayRowTitle(row.values):String(row.values.title??row.values.name??row.values.label??part.label)}{row.deleted?" — wordt verwijderd":""}</summary><div className="dossier-editor-fields">{!row.deleted&&editorFields(kind,part.table).filter(field=>part.table!=="record_relationships"||!['source_id','source_type'].includes(field.name)).map(field=>input(field,values,(name,value)=>updateRow(part,row,incoming?name.replace(/^target_/,"source_"):name,value),!canEdit,row.localId,part.table))}</div>{!row.deleted&&part.table==="record_links"&&row.values.link_type==="image"&&permissions.extendedDossierLinks&&<ImageLinkPreview url={dossierImagePreviewSource(String(row.values.url??""))} label={String(row.values.label??"Afbeelding")}/>}{canManage&&!canEdit&&<p className="form-help">Alleen de auteur kan deze opmerking wijzigen.</p>}{canManage&&!part.singleton&&<button type="button" disabled={saving} className="row-action" onClick={()=>toggleRemoval(part,row)}>{row.deleted?"Verwijdering ongedaan maken":"Verwijderen bij opslaan"}</button>}</details>;
          })}
          {part.table==="event_schedule_items"&&canManage&&<div className="event-agenda-add-footer"><button type="button" disabled={saving} className="row-action" onClick={()=>addRow(part)}>Onderdeel toevoegen</button></div>}
        </section>;
      })}
      {!visibleRootFields.some(field=>dossierFieldTab(field.name,cfg)===item.id)&&!cfg.collections.some(part=>part.tab===item.id)&&!(kind==="asset"&&item.id==="planning")&&!(kind==="social"&&isSocialCustomTab(item.id))&&<p className="form-help">Dit onderdeel bevat weergaven of afzonderlijke acties. Hier zijn geen fichevelden om in te vullen.</p>}
    </section>)}
    <div className="dossier-editor-actions"><button type="button" disabled={saving} onClick={cancel}>Annuleren</button><button className="primary" type="submit" disabled={saving||!onSave||(!dirty&&mode==="edit")}>{saving?"Opslaan…":"Alles opslaan"}</button></div>
  </form>;
}
