import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {handleWebsiteAccountRequest} from '../src/lib/website-account-api.ts';

const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',key='TESTFIXTURE-website-publication-key-32+';
const headers={Authorization:'Bearer fixture.test.token','X-BESC-Publication-Key':key};
type Rpc=Parameters<typeof handleWebsiteAccountRequest>[2]['rpc'];
const deps=(rpc:Rpc,enabled=true)=>({config:{enabled,keyHash:createHash('sha256').update(key).digest('hex')},verify:async()=>true,rpc});
const call=(path:string[],d:ReturnType<typeof deps>,init:RequestInit={},query='')=>handleWebsiteAccountRequest(new Request('https://example.invalid/x'+query,{headers,...init}),path,d);
const bucks={xp:120,bucks:40,reserved:10,available:30,level:1,next_level_xp:250,discord_linked:true,ledger:[{id,kind:'activity',xp_delta:5,bucks_delta:1,reason:'Chatactiviteit',created_at:'2026-12-20T10:00:00Z'}]};
const type={revisionId:id,typeId:other,name:'Vraag',description:'Algemene vraag',formTitle:'Je vraag',subjectQuestionId:'onderwerp',questions:[{id:'onderwerp',label:'Onderwerp',description:'',placeholder:'',kind:'short',required:true,maxLength:100,interneNotitie:'weg'}]};

test('schakelaar, publicatiesleutel en sessie zijn verplicht; zonder dat geen enkele databaseaanroep',async()=>{
 let calls=0;const rpc:Rpc=async()=>{calls++;return bucks;};
 assert.equal((await call(['bucks'],deps(rpc,false))).status,404);
 assert.equal((await handleWebsiteAccountRequest(new Request('https://example.invalid/x',{headers:{Authorization:headers.Authorization,'X-BESC-Publication-Key':'fout'.repeat(10)}}),['bucks'],deps(rpc))).status,401);
 assert.equal((await handleWebsiteAccountRequest(new Request('https://example.invalid/x',{headers:{'X-BESC-Publication-Key':key}}),['bucks'],deps(rpc))).status,401);
 const d=deps(rpc);d.verify=async()=>false;assert.equal((await call(['bucks'],d)).status,401);
 assert.equal(calls,0);
});

test('Mijn Bucks: alleen eigen gegevens en alleen gekende velden',async()=>{
 const names:unknown[]=[];const r=await call(['bucks'],deps(async(_t,n,a)=>{names.push([n,a]);return bucks;}),{},'?offset=25');
 assert.equal(r.status,200);assert.deepEqual(names,[['website_bucks_me',{p_offset:25}]]);assert.deepEqual(await r.json(),bucks);
 assert.equal(r.headers.get('cache-control'),'private, no-store, max-age=0');
 assert.equal((await call(['bucks'],deps(async()=>bucks),{},'?offset=7')).status,400);
 assert.equal((await call(['bucks'],deps(async()=>bucks),{},'?user=x')).status,400);
 const leak=await call(['bucks'],deps(async()=>({...bucks,user_id:other})));assert.equal(leak.status,503);assert(!(await leak.text()).includes(other));
});

test('tickets: lijst + types, onbekende velden van tickettypes verdwijnen',async()=>{
 const list={discordLinked:true,tickets:[{id,subject:'Hulp',status:'open',typeName:'Vraag',createdAt:'2026-12-20T10:00:00Z',closedAt:null,lastMessageAt:null}]};
 const r=await call(['tickets'],deps(async(_t,n)=>n==='web_ticket_list'?list:[type]));assert.equal(r.status,200);
 const body=await r.json();assert.equal(body.tickets.length,1);assert.equal(body.types[0].questions[0].label,'Onderwerp');assert(!JSON.stringify(body).includes('interneNotitie'));
 assert.equal((await call(['tickets'],deps(async(_t,n)=>n==='web_ticket_list'?{...list,staff:[id]}:[type]))).status,503);
});

test('ticketdetail: geen interne berichten of andermans ticket',async()=>{
 const detail={id,subject:'Hulp',status:'open',createdAt:'x',closedAt:null,typeName:null,intake:[],messages:[{id:other,from:'team',content:'Hallo',createdAt:'y'}]};
 assert.equal((await call(['tickets',id],deps(async()=>detail))).status,200);
 assert.equal((await call(['tickets',id],deps(async()=>({error:'ticket_unavailable'})))).status,404);
 assert.equal((await call(['tickets',id],deps(async()=>({...detail,messages:[{...detail.messages[0],from:'internal'}]})))).status,503);
 assert.equal((await call(['tickets',id],deps(async()=>({...detail,id:other})))).status,503);
 assert.equal((await call(['tickets','niet-een-id'],deps(async()=>detail))).status,400);
});

test('ticket indienen en antwoorden: alleen twee bewerkingen, strikte invoer',async()=>{
 const names:string[]=[];const d=deps(async(_t,n)=>{names.push(n);return {ticketId:id};});
 const post=(body:unknown)=>call(['tickets','workflow'],d,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post({operation:'ticket.create',data:{revision_id:id,answers:{onderwerp:'Hulp'},message:''},request_id:other})).status,200);
 assert.equal((await post({operation:'ticket.reply',data:{ticket_id:id,content:'Bedankt'},request_id:other})).status,200);
 assert.equal((await post({operation:'ticket.close',data:{ticket_id:id},request_id:other})).status,400);
 assert.equal((await post({operation:'ticket.reply',data:{ticket_id:id,content:'',extra:1},request_id:other})).status,400);
 assert.equal((await post({operation:'ticket.reply',data:{ticket_id:id,content:'x'.repeat(4001)},request_id:other})).status,400);
 assert.equal((await post({operation:'ticket.reply',data:{ticket_id:id,content:'a'.repeat(30000)},request_id:other})).status,413);
 assert.deepEqual(names,['web_ticket_create','web_ticket_reply']);
});

test('migratie Mijn Bucks: eigen account, geen anon, geen lidmaatschap vereist',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261220170000_website_mijn_bucks.sql',import.meta.url),'utf8');
 assert.match(sql,/where organization_id=o and user_id=uid/);assert.match(sql,/revoke all on function public\.website_bucks_me\(integer\) from public,anon/);
 assert.doesNotMatch(sql,/insert|update|delete/i);
});
