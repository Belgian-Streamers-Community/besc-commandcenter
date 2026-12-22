import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as labels from "../src/lib/tickets.ts";
import * as archiveMessages from "../src/lib/workspace-archive.ts";
const require=createRequire(import.meta.url),id="20000000-0000-4000-8000-000000000001",org="10000000-0000-4000-8000-000000000001";
function load(path:string,dependencies:Record<string,unknown>){
 const compiled={exports:{} as {default:(props:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string>>})=>Promise<React.ReactNode>}};
 runInNewContext(ts.transpileModule(readFileSync(path,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module:compiled,exports:compiled.exports,require:(name:string)=>name in dependencies?dependencies[name]:require(name)});
 return compiled.exports;
}
function fixture(denied=false){
 const seen:unknown[][]=[];
 const ticket={id,subject:"<script>TESTFIXTURE</script>",status:"open",channel:"web",link_status:"none",version:3,requester_discord_id:"111111111111111111",guild_id:"1067893182387474432",thread_id:"222222222222222222",assigned_to:null};
 const db={from(table:string){const q:Record<string,unknown>={};for(const key of ["select","eq","order","range","limit","is","neq","in","not"])q[key]=(...args:unknown[])=>{seen.push([table,key,...args]);return q;};
  q.maybeSingle=async()=>({data:ticket});q.then=(fn:(v:unknown)=>unknown)=>Promise.resolve({data:table==="support_ticket_messages"?[{id:"m",direction:"internal",content:"<b>PRIVATE NOTE</b>",created_at:"2026-10-11"},{id:"staff",direction:"staff",content:"External fixture",created_at:"2026-10-11"}]:table==="support_ticket_deliveries"?[{id:"d",message_id:"staff",state:"uncertain",kind:"send_message",last_error:"outcome_unknown"}]:[ticket],count:2}).then(fn);return q;
 },async rpc(...args:unknown[]){seen.push(["rpc",...args]);return{data:[]};}};
 const dependencies={"@/lib/auth-context":{async requirePermission(capability:string){assert.equal(capability,"manageTickets");if(denied)throw Error("denied");return{supabase:db,membership:{organization_id:org}};}},
  "@/components/app-shell":{AppShell:({children}:{children:React.ReactNode})=>React.createElement("main",null,children)},
  "@/components/giveaway-ticket-panel":{GiveawayTicketPanel:()=>null},"@/components/workspace-archive-form":{WorkspaceArchiveForm:()=>null},"@/lib/workspace-archive":archiveMessages,
  "@/lib/permissions":{hasPermission:()=>false},"@/lib/tickets":labels,"../actions":{updateTicket:()=>{}},"./actions":{setTicketNoticeChannel:()=>{}},
  "next/link":{default:({children,...props}:{children:React.ReactNode})=>React.createElement("a",props,children)},"next/navigation":{notFound:()=>{throw Error("not_found");}}};
 return{seen,dependencies};
}
test("Rendered webticket UI distinguishes internal note and reply to the requester",async()=>{
 const f=fixture();const page=load("src/app/app/tickets/[id]/page.tsx",f.dependencies);
 const html=renderToStaticMarkup(await page.default({params:Promise.resolve({id}),searchParams:Promise.resolve({fout:"version_conflict"})}));
 for(const text of ["Interne notitie","Antwoord versturen","Wacht op antwoord van de melder","intussen gewijzigd","Bijlagen"])assert.ok(html.includes(text),text);
 for(const text of ["Versturen naar Discord","Herstel laten controleren","privéthread"])assert.equal(html.includes(text),false,text);
 assert.equal(html.includes("<script>TESTFIXTURE</script>"),false);assert.ok(html.includes("&lt;script&gt;TESTFIXTURE&lt;/script&gt;"));assert.ok(html.includes("&lt;b&gt;PRIVATE NOTE&lt;/b&gt;"));
 assert.ok(f.seen.some(row=>row[1]==="eq"&&row[2]==="organization_id"&&row[3]===org));
 assert.equal(f.seen.some(row=>row[0]==="support_ticket_deliveries"),false,"geen thread-leveringen meer");
});
test("Unauthorized overview/detail stops before any data access",async()=>{
 for(const path of ["src/app/app/tickets/page.tsx","src/app/app/tickets/[id]/page.tsx"]){const f=fixture(true);const page=load(path,f.dependencies);await assert.rejects(page.default({params:Promise.resolve({id}),searchParams:Promise.resolve({})}),/denied/);assert.equal(f.seen.length,0);}
});

test("Ticket overview keeps source status filters separate from active/archive visibility",async()=>{
 for(const archived of [false,true]){
  const f=fixture();const page=load("src/app/app/tickets/page.tsx",f.dependencies);
  const params:Record<string,string>=archived?{archief:"1",status:"closed"}:{};
  const html=renderToStaticMarkup(await page.default({params:Promise.resolve({id}),searchParams:Promise.resolve(params)}));
  assert.ok(html.includes("Het sluit het gesprek niet"));
  assert.ok(f.seen.some(row=>row[0]==="support_tickets_workspace"&&row[1]===(archived?"not":"is")&&row[2]==="archived_at"));
  if(archived){assert.ok(html.includes('name="archief"'));assert.ok(f.seen.some(row=>row[0]==="support_tickets_workspace"&&row[1]==="eq"&&row[2]==="status"&&row[3]==="closed"));}
 }
});
