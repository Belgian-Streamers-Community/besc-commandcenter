"use client";

import {useActionState,useEffect,useMemo,useRef,useState,useTransition} from "react";
import {EditorContent,useEditor,useEditorState} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {TableKit} from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import {Bold,Italic,List,ListOrdered,Link2,Redo2,Undo2,Table2,ImagePlus,Trash2} from "lucide-react";
import type {ArticleState} from "@/app/app/content/[id]/article-actions";

export type ArticleMedia={url:string;preview:string;documentId:string;label:string};
export type ArticleEditorProps={
 contentId:string;sites:{id:string;host:string}[];siteId:string;
 documents:{id:string;label:string}[];documentId:string;library:ArticleMedia[];
 initial:{title:string;summary:string;slug:string;publishedAt:string;body:string;cover:{url:string;alt:string;credit:string}|null};
 slugLocked:boolean;canPublish:boolean;publishLabel:string;
 save:(state:ArticleState,form:FormData)=>Promise<ArticleState>;
 upload:(form:FormData)=>Promise<{url?:string;preview?:string;error?:string}>;
};

/** Beeld met de medialink van de website als extra eigenschap; src is enkel een voorbeeldlink. */
const ArticleImage=Image.extend({addAttributes(){return {...this.parent?.(),mediaUrl:{default:null,parseHTML:element=>element.getAttribute("data-media-url"),renderHTML:attributes=>attributes.mediaUrl?{"data-media-url":attributes.mediaUrl}:{}}};}});
const httpsLink=(value:string)=>{const text=value.trim();if(!text)return null;const href=/^[a-z][\w+.-]*:/i.test(text)?text:`https://${text}`;try{const url=new URL(href);return url.protocol==="https:"&&!/\s/.test(href)?url.href:null;}catch{return null;}};
const slugify=(value:string)=>value.normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,80).replace(/-+$/,"");

export function ArticleEditor(props:ArticleEditorProps){
 const {contentId,sites,initial,library,documents}=props;
 const [state,action,pending]=useActionState(props.save,{} as ArticleState);
 const [title,setTitle]=useState(initial.title),[summary,setSummary]=useState(initial.summary),[slug,setSlug]=useState(initial.slug),[slugTouched,setSlugTouched]=useState(Boolean(initial.slug));
 const [siteId,setSiteId]=useState(props.siteId),[documentId,setDocumentId]=useState(props.documentId);
 const [cover,setCover]=useState(initial.cover),[media,setMedia]=useState(library);
 const [panel,setPanel]=useState<""|"link"|"image"|"cover">(""),[href,setHref]=useState(""),[notice,setNotice]=useState(""),[dirtyAt,setDirtyAt]=useState(0),[submittedAt,setSubmittedAt]=useState(0);
 const [uploading,startUpload]=useTransition();const fileRef=useRef<HTMLInputElement>(null),rightsRef=useRef<HTMLInputElement>(null);
 const site=sites.find(s=>s.id===siteId);
 const extensions=useMemo(()=>[StarterKit.configure({heading:{levels:[2,3]},blockquote:false,code:false,codeBlock:false,strike:false,horizontalRule:false,underline:false,link:{openOnClick:false,autolink:true,defaultProtocol:"https",protocols:["https"],isAllowedUri:url=>Boolean(httpsLink(url))}}),TableKit.configure({table:{resizable:false}}),ArticleImage.configure({inline:false,allowBase64:false})],[]);
 const editor=useEditor({extensions,content:initial.body,immediatelyRender:false,editorProps:{attributes:{role:"textbox","aria-multiline":"true","aria-label":"Tekst van het artikel",class:"rich-text-document article-editor-document"}},onUpdate:({transaction})=>{if(transaction.docChanged)setDirtyAt(Date.now());}});
 const ui=useEditorState({editor,selector:({editor})=>({bold:editor?.isActive("bold")??false,italic:editor?.isActive("italic")??false,bullet:editor?.isActive("bulletList")??false,ordered:editor?.isActive("orderedList")??false,link:editor?.isActive("link")??false,table:editor?.isActive("table")??false,image:editor?.isActive("image")??false,imageAlt:String(editor?.getAttributes("image").alt??""),imageCredit:String(editor?.getAttributes("image").title??""),heading:editor?.isActive("heading",{level:2})?"2":editor?.isActive("heading",{level:3})?"3":"0",undo:editor?.can().undo()??false,redo:editor?.can().redo()??false})});
 const dirty=dirtyAt>0&&dirtyAt>(state.ok?submittedAt:0);
 useEffect(()=>{const warn=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();}};window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);},[dirty]);
 const touched=()=>setDirtyAt(Date.now());
 const pool=media.filter(m=>!documentId||m.documentId===documentId);
 function insertImage(item:{url:string;preview:string}){editor?.chain().focus().insertContent({type:"image",attrs:{src:item.preview,mediaUrl:item.url,alt:"",title:""}}).run();setPanel("");setNotice("Beeld ingevoegd. Geef het hieronder een korte beschrijving.");}
 function upload(target:"image"|"cover"){
  const file=fileRef.current?.files?.[0];if(!file){setNotice("Kies eerst een afbeelding.");return;}
  const form=new FormData();form.set("content_id",contentId);form.set("site_id",siteId);form.set("document_id",documentId);form.set("file",file);if(rightsRef.current?.checked)form.set("rights_confirmed","on");
  startUpload(async()=>{const result=await props.upload(form);if(result.error||!result.url){setNotice(result.error??"Opladen mislukt.");return;}const item={url:result.url,preview:result.preview??"",documentId,label:file.name};setMedia(current=>[item,...current]);if(fileRef.current)fileRef.current.value="";if(target==="cover"){setCover({url:item.url,alt:"",credit:""});setPanel("");setNotice("Omslagbeeld gekozen. Vul de beschrijving in.");touched();}else insertImage(item);});
 }
 const coverPreview=cover?media.find(m=>m.url===cover.url)?.preview:undefined;
 const locked=!editor;
 return <form className="article-editor" action={form=>{form.set("body_html",editor?.getHTML()??"");setSubmittedAt(Date.now());action(form);}}>
  <input type="hidden" name="content_id" value={contentId}/><input type="hidden" name="site_id" value={siteId}/>
  {cover&&<><input type="hidden" name="cover_url" value={cover.url}/><input type="hidden" name="cover_alt" value={cover.alt}/><input type="hidden" name="cover_credit" value={cover.credit}/></>}
  <div className="article-editor-meta">
   <label className="wide">Titel<input name="title" required maxLength={240} value={title} onChange={e=>{setTitle(e.target.value);if(!slugTouched&&!props.slugLocked)setSlug(slugify(e.target.value));touched();}}/></label>
   <label className="wide">Samenvatting (intro en tekst in het nieuwsoverzicht)<textarea name="summary" rows={3} maxLength={2000} value={summary} onChange={e=>{setSummary(e.target.value);touched();}}/></label>
   <label>Weblink (laatste deel)<input name="slug" required value={slug} readOnly={props.slugLocked} aria-describedby="slug-help" onChange={e=>{setSlug(e.target.value);setSlugTouched(true);touched();}}/><small id="slug-help" className="article-slug-help">{site?`${site.host}/nieuws/${slug}`:`/nieuws/${slug}`}{props.slugLocked?" · vast, omdat het artikel al online staat en anders bestaande links breken.":""}</small></label>
   <label>Publicatiedatum op de website<input type="datetime-local" name="published_at" defaultValue={initial.publishedAt} onChange={touched}/><small>Leeg = de bestaande datum, of nu bij een nieuw artikel.</small></label>
   {sites.length>1&&<label>Website<select value={siteId} onChange={e=>setSiteId(e.target.value)}>{sites.map(s=><option key={s.id} value={s.id}>{s.host}</option>)}</select></label>}
   <label>Bewijs van mediarechten (voor alle beelden)<select value={documentId} onChange={e=>{setDocumentId(e.target.value);touched();}}><option value="">Kies een document</option>{documents.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
  </div>
  <section className="article-cover" aria-label="Omslagbeeld">
   {cover?<div className="article-cover-item">{coverPreview?<img src={coverPreview} alt=""/>:<span className="article-cover-empty">Voorbeeld niet beschikbaar</span>}<div><label>Beschrijving omslagbeeld (alt-tekst)<input value={cover.alt} required minLength={2} maxLength={500} onChange={e=>{setCover({...cover,alt:e.target.value});touched();}}/></label><label>Credit (optioneel)<input value={cover.credit} maxLength={500} onChange={e=>{setCover({...cover,credit:e.target.value});touched();}}/></label><button type="button" onClick={()=>{setCover(null);touched();}}>Omslagbeeld verwijderen</button></div></div>:<p>Nog geen omslagbeeld. Het omslagbeeld staat bovenaan het artikel en in het nieuwsoverzicht.</p>}
   <button type="button" onClick={()=>setPanel(panel==="cover"?"":"cover")}>{cover?"Ander omslagbeeld kiezen":"Omslagbeeld kiezen"}</button>
  </section>
  <div className="rich-text-field article-editor-field">
   <div className="article-toolbar-wrap">
   <div className="rich-text-toolbar" role="toolbar" aria-label="Opmaak">
    <select aria-label="Soort tekst" disabled={locked} value={ui?.heading??"0"} onChange={e=>{const level=Number(e.target.value);if(level)editor?.chain().focus().setHeading({level:level as 2|3}).run();else editor?.chain().focus().setParagraph().run();}}><option value="0">Gewone tekst</option><option value="2">Tussenkopje</option><option value="3">Kleiner kopje</option></select>
    <button type="button" title="Vet" aria-label="Vet" aria-pressed={ui?.bold??false} disabled={locked} onClick={()=>editor?.chain().focus().toggleBold().run()}><Bold size={15}/></button>
    <button type="button" title="Cursief" aria-label="Cursief" aria-pressed={ui?.italic??false} disabled={locked} onClick={()=>editor?.chain().focus().toggleItalic().run()}><Italic size={15}/></button>
    <button type="button" title="Opsomming" aria-label="Opsomming" aria-pressed={ui?.bullet??false} disabled={locked} onClick={()=>editor?.chain().focus().toggleBulletList().run()}><List size={15}/></button>
    <button type="button" title="Genummerde lijst" aria-label="Genummerde lijst" aria-pressed={ui?.ordered??false} disabled={locked} onClick={()=>editor?.chain().focus().toggleOrderedList().run()}><ListOrdered size={15}/></button>
    <button type="button" title="Link" aria-label="Link" aria-pressed={ui?.link??false} disabled={locked} onClick={()=>{setHref(String(editor?.getAttributes("link").href??""));setPanel(panel==="link"?"":"link");}}><Link2 size={15}/></button>
    <button type="button" title="Tabel invoegen" aria-label="Tabel invoegen" disabled={locked||ui?.table} onClick={()=>editor?.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()}><Table2 size={15}/></button>
    <button type="button" title="Beeld invoegen" aria-label="Beeld invoegen" disabled={locked} onClick={()=>setPanel(panel==="image"?"":"image")}><ImagePlus size={15}/></button>
    <button type="button" title="Ongedaan maken" aria-label="Ongedaan maken" disabled={locked||!ui?.undo} onClick={()=>editor?.chain().focus().undo().run()}><Undo2 size={15}/></button>
    <button type="button" title="Opnieuw" aria-label="Opnieuw" disabled={locked||!ui?.redo} onClick={()=>editor?.chain().focus().redo().run()}><Redo2 size={15}/></button>
   </div>
   {ui?.table&&<div className="article-context" role="group" aria-label="Tabel">
    <span>Tabel:</span>
    <button type="button" onClick={()=>editor?.chain().focus().addRowAfter().run()}>Rij toevoegen</button>
    <button type="button" onClick={()=>editor?.chain().focus().addColumnAfter().run()}>Kolom toevoegen</button>
    <button type="button" onClick={()=>editor?.chain().focus().deleteRow().run()}>Rij verwijderen</button>
    <button type="button" onClick={()=>editor?.chain().focus().deleteColumn().run()}>Kolom verwijderen</button>
    <button type="button" onClick={()=>editor?.chain().focus().toggleHeaderRow().run()}>Kopregel aan/uit</button>
    <button type="button" onClick={()=>editor?.chain().focus().deleteTable().run()}><Trash2 size={14}/> Tabel verwijderen</button>
   </div>}
   {ui?.image&&<div className="article-context" role="group" aria-label="Geselecteerd beeld">
    <label>Beschrijving (alt-tekst)<input value={ui.imageAlt} maxLength={500} placeholder="Wat staat er op het beeld?" onChange={e=>editor?.chain().updateAttributes("image",{alt:e.target.value}).run()}/></label>
    <label>Credit<input value={ui.imageCredit} maxLength={500} placeholder="Optioneel, bv. Foto: BESC" onChange={e=>editor?.chain().updateAttributes("image",{title:e.target.value}).run()}/></label>
    <button type="button" onClick={()=>editor?.chain().focus().deleteSelection().run()}><Trash2 size={14}/> Beeld verwijderen</button>
   </div>}
   {panel==="link"&&<div className="rich-text-link-panel"><label>Linkadres (https)<input type="url" value={href} placeholder="https://…" onChange={e=>setHref(e.target.value)}/></label><button type="button" onClick={()=>{const target=httpsLink(href);if(!target){setNotice("Gebruik een volledige https-link.");return;}editor?.chain().focus().extendMarkRange("link").setLink({href:target}).run();setPanel("");}}>Toepassen</button><button type="button" onClick={()=>{editor?.chain().focus().extendMarkRange("link").unsetLink().run();setPanel("");}}>Link verwijderen</button><button type="button" onClick={()=>setPanel("")}>Sluiten</button></div>}
   {(panel==="image"||panel==="cover")&&<div className="article-media-panel" role="group" aria-label={panel==="cover"?"Omslagbeeld kiezen":"Beeld invoegen"}>
    {!documentId?<p>Kies eerst hierboven het bewijs van mediarechten. Daarna zie je de beelden die eronder vallen.</p>:<>
     <div className="article-upload"><label>Nieuw beeld opladen (JPG, PNG of WebP)<input ref={fileRef} type="file" accept="image/png,image/webp,image/jpeg"/></label><label className="article-check"><input ref={rightsRef} type="checkbox"/> BESC mag dit beeld publiek gebruiken</label><button type="button" disabled={uploading} onClick={()=>upload(panel)}>{uploading?"Bezig met opladen…":"Opladen en gebruiken"}</button></div>
     {pool.length?<ul className="article-media-grid">{pool.map(m=><li key={m.url}><button type="button" onClick={()=>{if(panel==="cover"){setCover({url:m.url,alt:"",credit:""});setPanel("");touched();}else insertImage(m);}}>{m.preview?<img src={m.preview} alt=""/>:<span>Geen voorbeeld</span>}<span>{m.label}</span></button></li>)}</ul>:<p>Nog geen beelden onder dit rechtenbewijs.</p>}
    </>}
    <button type="button" onClick={()=>setPanel("")}>Sluiten</button>
   </div>}
   </div>
   {editor?<EditorContent editor={editor}/>:<div className="rich-text-document article-editor-document" aria-busy="true">Tekstverwerker laden…</div>}
  </div>
  {notice&&<p className="article-notice" role="status">{notice}</p>}
  {state.error&&<p className="error-note" role="alert">{state.error}</p>}
  {state.ok&&<p className="success" role="status">{state.ok}</p>}
  <div className="article-actions">
   {props.canPublish&&<label className="article-check"><input type="checkbox" name="rights_confirmed"/> Ik bevestig dat BESC de gebruikte beelden mag publiceren</label>}
   <button type="submit" name="intent" value="save" disabled={pending}>{pending?"Bezig…":"Concept opslaan"}</button>
   {props.canPublish&&<button className="primary" type="submit" name="intent" value="publish" disabled={pending}>{props.publishLabel}</button>}
   {dirty&&!pending&&<span className="article-dirty">Niet-opgeslagen wijzigingen</span>}
  </div>
 </form>;
}
