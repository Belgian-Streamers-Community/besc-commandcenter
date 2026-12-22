"use client";
import {useState,useTransition,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {Copy,Eye,EyeOff,Trash2,Unlock} from "lucide-react";
import {addGiveawayCodes,releaseGiveawayCodes,removeGiveawayCode,revealGiveawayCodes,type GiveawayCode} from "@/app/app/giveaways/actions";

type Feedback={ok:boolean;message:string}|null;
const unknown:Feedback={ok:false,message:"De actie kon niet worden bevestigd. Vernieuw de pagina en probeer opnieuw."};
function Message({value}:{value:Feedback}){return value?<div className={value.ok?"success":"error-note"} role={value.ok?"status":"alert"}>{value.message}</div>:null;}

/** Toont de code van één uitreiking. De eerste keer wordt een vrije code vast toegewezen. */
export function GiveawayAwardCode({awardId,assigned,released=false}:{awardId:string;assigned:boolean;released?:boolean}){
 const router=useRouter(),[codes,setCodes]=useState<string[]>([]),[feedback,setFeedback]=useState<Feedback>(null),[pending,start]=useTransition();
 function reveal(){
  if(!assigned&&!window.confirm("Een vrije code aan deze winnaar toewijzen en tonen? Daarna ligt de winnaar vast tot je de code weer vrijmaakt. De handeling komt in de historiek, de code zelf niet."))return;
  start(async()=>{try{const result=await revealGiveawayCodes(awardId);if(result.ok){setCodes(result.codes);setFeedback(null);if(!assigned)router.refresh();}else setFeedback(result);}catch{setFeedback(unknown);}});
 }
 function release(){
  if(!window.confirm("Deze code vrijmaken? Doe dit alleen als de winnaar de code nog niet gekregen heeft, anders kan dezelfde code naar iemand anders gaan."))return;
  start(async()=>{try{const result=await releaseGiveawayCodes(awardId);setFeedback(result);if(result.ok){setCodes([]);router.refresh();}}catch{setFeedback(unknown);}});
 }
 async function copy(){try{await navigator.clipboard.writeText(codes.join("\n"));setFeedback({ok:true,message:"Gekopieerd."});}catch{setFeedback({ok:false,message:"Kopiëren lukt niet in deze browser. Selecteer de code zelf."});}}
 return <div className="giveaway-award-code">
  {codes.map(code=><code key={code}>{code}</code>)}
  {codes.length?<><button type="button" className="row-action" onClick={copy}><Copy size={14}/> Kopiëren</button><button type="button" className="row-action" onClick={()=>{setCodes([]);setFeedback(null);}}><EyeOff size={14}/> Verbergen</button></>
   :<button type="button" className="row-action" disabled={pending} onClick={reveal}><Eye size={14}/> {assigned?"Code opnieuw tonen":"Code toewijzen en tonen"}</button>}
  {assigned&&!released&&<button type="button" className="row-action" disabled={pending} onClick={release}><Unlock size={14}/> Code vrijmaken</button>}
  <Message value={feedback}/>
 </div>;
}

export function GiveawayCodesPanel({itemId,codes,room,winners}:{itemId:string;codes:GiveawayCode[];room:number;winners:Record<string,string>}){
 const router=useRouter(),[text,setText]=useState(""),[feedback,setFeedback]=useState<Feedback>(null),[pending,start]=useTransition();
 function add(event:FormEvent){event.preventDefault();start(async()=>{try{const result=await addGiveawayCodes(itemId,text);setFeedback(result);if(result.ok){setText("");router.refresh();}}catch{setFeedback(unknown);}});}
 function remove(id:string){
  if(!window.confirm("Deze vrije code verwijderen? De code zelf wordt niet bewaard."))return;
  start(async()=>{try{const result=await removeGiveawayCode(id);setFeedback(result);if(result.ok)router.refresh();}catch{setFeedback(unknown);}});
 }
 return <div className="giveaway-codes">
  <p className="form-help">Codes zijn alleen zichtbaar voor beheerders. Hier zie je hoogstens de laatste vier tekens; de volledige code verschijnt pas bij de uitreiking aan een winnaar.</p>
  <Message value={feedback}/>
  {codes.length?<ul>{codes.map(code=><li key={code.id}><code>{code.hint}</code><span>{code.award_id?`Toegewezen aan ${winners[code.award_id]??"een winnaar"}`:"Vrij"}</span>{!code.award_id&&<button type="button" className="row-action" disabled={pending} aria-label={`Code ${code.hint} verwijderen`} onClick={()=>remove(code.id)}><Trash2 size={14}/></button>}</li>)}</ul>:<p className="empty-inline">Nog geen codes toegevoegd.</p>}
  {room>0?<form onSubmit={add}><label>Codes toevoegen<textarea value={text} rows={4} autoComplete="off" spellCheck={false} disabled={pending} onChange={event=>setText(event.target.value)}/></label><p className="form-help">Eén code per lijn. Er {room===1?"kan nog 1 code":`kunnen nog ${room} codes`} bij; verhoog anders eerst het aantal stuks.</p><button className="primary" type="submit" disabled={pending||!text.trim()}>{pending?"Bezig…":"Codes toevoegen"}</button></form>
   :<p className="form-help">Voor elk stuk is er een code. Verhoog het aantal stuks om er meer toe te voegen.</p>}
 </div>;
}
