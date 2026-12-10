import {randomUUID} from "node:crypto";
import {z} from "zod";
import {authenticateBotClient,BotRateLimiter,type BotClient,type BotScope} from "./bot-api.ts";
import {snowflakeSchema as snow} from "./discord-ticket-config.ts";
/**
 * Bot-runtime-API: de bot meldt de server (installatie en tekstkanalen), de rolcatalogus en de leden.
 * Tickets lopen volledig via het Command Center; de vroegere Discord-ticketroutes bestaan niet meer.
 */
export type RuntimeStore={operation(org:string,client:string,guild:string,op:string,data:Record<string,unknown>):Promise<Record<string,unknown>>};
const uid=z.string().uuid();
const features=z.array(z.enum(["typed_intake","ticket_panels","label_modals"])).max(3).refine(v=>new Set(v).size===v.length);
const common={guild_id:snow};
const member=z.object({id:snow,username:z.string().min(1).max(40),display_name:z.string().min(1).max(100).nullable(),role_ids:z.array(snow).max(250),joined_at:z.string().datetime({offset:true}).nullable()}).strict();
const schemas:Record<string,z.ZodType>={
 report:z.object({...common,application_id:snow,installed:z.literal(true),runtime_version:z.string().regex(/^[a-zA-Z0-9._-]{1,40}$/),features,channels:z.array(z.object({id:snow,name:z.string().min(1).max(100),type:z.literal(0)}).strict()).max(50)}).strict(),
 roles:z.object({...common,roles:z.array(z.object({id:snow,name:z.string().min(1).max(100),position:z.number().int().min(0).max(1000),color:z.number().int().min(0).max(16777215),managed:z.boolean()}).strict()).max(250)}).strict().refine(v=>new Set(v.roles.map(r=>r.id)).size===v.roles.length&&v.roles.every(r=>r.id!==v.guild_id)),
 member:z.object({...common,present:z.boolean(),member:z.union([member,z.object({id:snow}).strict()])}).strict().refine(v=>v.present===("username" in v.member)),
 member_sync:z.object({...common,sync_id:uid,page:z.number().int().min(0).max(1000),final:z.boolean(),members:z.array(member).max(200)}).strict().refine(v=>new Set(v.members.map(m=>m.id)).size===v.members.length)};
const paths:Record<string,string>={"bot-runtime/report":"report","bot-runtime/roles":"roles","bot-runtime/members":"member","bot-runtime/members/sync":"member_sync"};
const errors:Record<string,number>={server_unavailable:404,invalid_config:400,rate_limited:429,sync_out_of_order:409};
class Failure extends Error{status:number;code:string;constructor(status:number,code:string){super(code);this.status=status;this.code=code;}}
const limiter=new BotRateLimiter(120);
const reportScope:BotScope="bot-config:report";
async function readBody(request:Request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))throw new Failure(415,"json_required");
 if(Number(request.headers.get("content-length"))>131072)throw new Failure(413,"body_too_large");
 const reader=request.body?.getReader();if(!reader)throw new Failure(400,"invalid_body");let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([(async()=>{let size=0;const chunks:Uint8Array[]=[];while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>131072)throw new Failure(413,"body_too_large");chunks.push(chunk.value);}try{return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown}catch{throw new Failure(400,"invalid_body")}})(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Failure(408,"body_timeout")),3000)})]);}finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}
export async function handleDiscordConfigRequest(request:Request,deps:{clients:BotClient[];store:RuntimeStore;now?:number;limiter?:BotRateLimiter}){
 const requestId=randomUUID();const reply=(status:number,data:object)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Request-Id":requestId}});
 try{
 const client=authenticateBotClient(request,deps.clients,deps.now);if(!client)throw new Failure(401,"invalid_client");if(!(deps.limiter??limiter).allow(client.id,deps.now??Date.now()))throw new Failure(429,"rate_limited");
 const path=new URL(request.url).pathname.replace(/^\/api\/v1\/bot\//,"").replace(/\/$/,"");const op=paths[path];if(!op)throw new Failure(404,"not_found");
 if(!client.scopes.includes(reportScope))throw new Failure(403,"insufficient_scope");if(request.method!=="POST")throw new Failure(405,"method_not_allowed");
 if(new URL(request.url).searchParams.size)throw new Failure(400,"invalid_query");
 const parsed=schemas[op].safeParse(await readBody(request));if(!parsed.success)throw new Failure(400,"invalid_fields");const data=parsed.data as Record<string,unknown>;
 if(data.guild_id!==client.guildId)throw new Failure(403,"guild_not_allowed");
 const result=await deps.store.operation(client.organizationId,client.id,client.guildId,op,data);
 if(typeof result.error==="string")throw new Failure(errors[result.error]??503,Object.hasOwn(errors,result.error)?result.error:"upstream_unavailable");
 return reply(200,result);
 }catch(e){const f=e instanceof Failure?e:new Failure(503,"upstream_unavailable");return reply(f.status,{error:{code:f.code,requestId}})}
}
