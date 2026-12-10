import assert from 'node:assert/strict';
import test from 'node:test';
import {hashBotKey,BotRateLimiter,type BotClient} from '../src/lib/bot-api.ts';
import {handleDiscordConfigRequest} from '../src/lib/discord-config-api.ts';
const guild='1067893182387474432',app='1558542661265129474',id='20000000-0000-4000-8000-000000000001',org='10000000-0000-4000-8000-000000000001';
const key=`bb_config-fixture.${'a'.repeat(43)}`;
const client:BotClient={id:'config-fixture',organizationId:org,guildId:guild,keyHash:hashBotKey(key),scopes:['bot-config:report','tickets:deliver'],expiresAt:'2099-01-01',revoked:false};
function fixture(patch:Partial<BotClient>={},answer:Record<string,unknown>={recorded:true}){const calls:unknown[][]=[];const deps={clients:[{...client,...patch}],limiter:new BotRateLimiter(999),store:{async operation(...args:unknown[]){calls.push(args);return answer}}};const run=(path:string,data:object|undefined,method=data?'POST':'GET')=>handleDiscordConfigRequest(new Request('https://example.invalid/api/v1/bot/'+path,{method,headers:{authorization:'Bearer '+key,'content-type':'application/json'},...(data?{body:JSON.stringify(data)}:{})}),deps);return{run,calls};}
const report={guild_id:guild,application_id:app,installed:true,runtime_version:'2.1.0',features:[],channels:[{id:'1558853872766689382',name:'maak-een-ticket',type:0}]};

for (const [name,patch,status] of [['revoked',{revoked:true},401],['expired',{expiresAt:'2000-01-01'},401],['scope',{scopes:['identity:read']},403]] as const)
 test('Runtime auth refuses '+name,async()=>{const f=fixture(patch as Partial<BotClient>);assert.equal((await f.run('bot-runtime/report',report)).status,status);assert.equal(f.calls.length,0);});

test('Runtimemelding: kanalen gaan naar de store, extra velden en vreemde guilds niet',async()=>{
 const ok=fixture();assert.equal((await ok.run('bot-runtime/report',report)).status,200);assert.equal(ok.calls[0][3],'report');
 for(const bad of [{...report,users:['private']},{...report,guild_id:'111111111111111111'},{...report,channels:[{id:'x',name:'a',type:0}]}]){const f=fixture();assert.ok([400,403].includes((await f.run('bot-runtime/report',bad)).status));assert.equal(f.calls.length,0);}
 assert.equal((await fixture().run('bot-runtime/report',undefined)).status,405);
});

test('Vroegere Discord-ticketroutes bestaan niet meer',async()=>{
 for(const path of ['ticket-config','ticket-intents','tickets/intake','bot-config-deliveries/claim','ticket-deliveries/claim']){const f=fixture();assert.equal((await f.run(path,{guild_id:guild})).status,404,path);assert.equal(f.calls.length,0);}
});

test('Fouten uit de store worden vertaald',async()=>{
 assert.equal((await fixture({}, {error:'server_unavailable'}).run('bot-runtime/report',report)).status,404);
 assert.equal((await fixture({}, {error:'sync_out_of_order'}).run('bot-runtime/members/sync',{guild_id:guild,sync_id:id,page:1,final:true,members:[]})).status,409);
});

test('Rolcatalogus: geldige melding gaat naar de store, ongeldige niet',async()=>{
 const ok=fixture();const roles=[{id:'444444444444444441',name:'Bestuur',position:5,color:0,managed:false}];
 assert.equal((await ok.run('bot-runtime/roles',{guild_id:guild,roles})).status,200);assert.equal(ok.calls.length,1);assert.equal(ok.calls[0][3],'roles');
 for(const bad of [{guild_id:guild,roles:[{...roles[0],id:guild}]},{guild_id:guild,roles:[roles[0],roles[0]]},{guild_id:guild,roles:[{...roles[0],permissions:'8'}]},{guild_id:guild,roles:[{...roles[0],color:-1}]},{guild_id:'111111111111111111',roles}]){const f=fixture();assert.ok([400,403].includes((await f.run('bot-runtime/roles',bad)).status));assert.equal(f.calls.length,0);}
});

test('Ledensynchronisatie: strikte velden en pagina-volgorde',async()=>{
 const m={id:'444444444444444441',username:'lid',display_name:null,role_ids:['555555555555555551'],joined_at:'2026-11-01T10:00:00Z'};
 const ok=fixture();assert.equal((await ok.run('bot-runtime/members',{guild_id:guild,present:true,member:m})).status,200);assert.equal(ok.calls[0][3],'member');
 const gone=fixture();assert.equal((await gone.run('bot-runtime/members',{guild_id:guild,present:false,member:{id:m.id}})).status,200);
 const sync=fixture();assert.equal((await sync.run('bot-runtime/members/sync',{guild_id:guild,sync_id:id,page:0,final:true,members:[m]})).status,200);assert.equal(sync.calls[0][3],'member_sync');
 for(const [path,bad] of [['bot-runtime/members',{guild_id:guild,present:true,member:{id:m.id}}],['bot-runtime/members',{guild_id:guild,present:false,member:m}],['bot-runtime/members',{guild_id:guild,present:true,member:{...m,email:'x@y.z'}}],['bot-runtime/members',{guild_id:guild,present:true,member:{...m,role_ids:['abc']}}],['bot-runtime/members/sync',{guild_id:guild,sync_id:id,page:0,final:true,members:[m,m]}],['bot-runtime/members/sync',{guild_id:guild,sync_id:'x',page:0,final:true,members:[]}]] as [string,object][]){const f=fixture();assert.equal((await f.run(path,bad)).status,400,JSON.stringify(bad));assert.equal(f.calls.length,0);}
});
