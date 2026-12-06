"use client";
import {useEffect} from "react";
import {useRouter} from "next/navigation";
// Ververst de statuspagina elke 5 seconden zolang het tabblad zichtbaar is.
export function AutoRefresh({seconds=5}:{seconds?:number}){
 const router=useRouter();
 useEffect(()=>{const t=setInterval(()=>{if(document.visibilityState==="visible")router.refresh();},seconds*1000);return()=>clearInterval(t);},[router,seconds]);
 return null;
}
