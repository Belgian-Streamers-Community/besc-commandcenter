"use client";
import {useState,useTransition} from "react";
import {openPrize} from "@/app/tickets/prize-actions";
import type {WebTicketPrize} from "@/lib/web-tickets";

function Prize({ticketId,prize}:{ticketId:string;prize:WebTicketPrize}){
 const [codes,setCodes]=useState<string[]>([]),[message,setMessage]=useState(""),[pending,start]=useTransition();
 function show(){start(async()=>{try{const result=await openPrize(ticketId,prize.awardId);if("codes" in result){setCodes(result.codes);setMessage("");}else setMessage("Je code kan nu niet getoond worden. Vernieuw de pagina of stuur ons een antwoord in dit ticket.");}catch{setMessage("Je code kan nu niet getoond worden. Probeer het opnieuw.");}});}
 async function copy(){try{await navigator.clipboard.writeText(codes.join("\n"));setMessage("Gekopieerd.");}catch{setMessage("Kopiëren lukt niet in deze browser. Selecteer de code zelf.");}}
 const status=prize.codeReady?`Je ${codes.length>1||prize.quantity>1?"codes staan":"code staat"} klaar. Deel ${prize.quantity>1?"ze":"hem"} met niemand.`:prize.status==="shipped"?"Je prijs is verzonden.":prize.status==="handed_over"?"Je hebt deze prijs ontvangen.":prize.itemType==="physical"?"We spreken in dit ticket af hoe je je prijs krijgt.":"We zetten je code klaar. Je krijgt een Discord-bericht zodra je die kunt bekijken.";
 return <article><strong>{prize.quantity>1?`${prize.quantity} × `:""}{prize.name}</strong>{prize.platform&&<span>{prize.platform}</span>}<p>{status}</p>
  {prize.codeReady&&(codes.length?<div className="web-ticket-code">{codes.map(code=><code key={code}>{code}</code>)}<button type="button" onClick={copy}>Kopiëren</button><button type="button" onClick={()=>{setCodes([]);setMessage("");}}>Verbergen</button></div>:<button type="button" className="primary" disabled={pending} onClick={show}>{pending?"Even geduld…":"Toon mijn code"}</button>)}
  {message&&<p role="status">{message}</p>}
 </article>;
}
export function WebTicketPrizes({ticketId,prizes}:{ticketId:string;prizes:WebTicketPrize[]}){
 return <section className="portal-panel web-ticket-prizes" aria-label="Jouw prijs"><h2>{prizes.length===1?"Jouw prijs":"Jouw prijzen"}</h2>{prizes.map(prize=><Prize key={prize.awardId} ticketId={ticketId} prize={prize}/>)}</section>;
}
