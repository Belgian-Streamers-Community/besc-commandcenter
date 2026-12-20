import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {f4Headers} from './f4-api.ts';

/**
 * Mijn BESC op de website (bouwplan spoor 3, stap 2): eigen tickets en eigen Bucks.
 * Pad onder /api/v1/platform/account/…:
 *   GET  tickets             eigen webtickets + beschikbare tickettypes
 *   GET  tickets/<id>        één eigen ticket (zonder interne notities)
 *   POST tickets/workflow    {operation:'ticket.create'|'ticket.reply', data, request_id}
 *   GET  bucks[?offset=n]    eigen saldo, XP/niveau en geschiedenis (alleen lezen)
 * Vereist: schakelaar, publicatiesleutel van de website én de sessie van de bezoeker.
 * De database bepaalt wat de bezoeker mag zien; dit bestand laat alleen gekende velden door.
 */
type Deps={config:{enabled:boolean;keyHash:string};verify:(token:string)=>Promise<boolean>;rpc:(token:string,name:string,args:Record<string,unknown>)=>Promise<unknown>};
class Denied extends Error{status:number;constructor(status:number){super('not_available');this.status=status;}}
function deny(status:number):never{throw new Denied(status);}
const uuid=z.string().uuid(),stamp=z.string().min(1).max(64),text=(max:number)=>z.string().max(max);

const question=z.object({id:z.string().max(100),label:z.string().max(300),kind:z.enum(['short','paragraph','single','multi']),required:z.boolean().optional(),description:z.string().max(1000).nullish(),placeholder:z.string().max(300).nullish(),
 minLength:z.number().int().nullish(),maxLength:z.number().int().nullish(),maxValues:z.number().int().nullish(),
 options:z.array(z.object({value:z.string().max(100),label:z.string().max(200)}).passthrough().transform(o=>({value:o.value,label:o.label}))).max(25).optional()}).passthrough()
 .transform(q=>({id:q.id,label:q.label,kind:q.kind,required:q.required??false,description:q.description??'',placeholder:q.placeholder??'',minLength:q.minLength??null,maxLength:q.maxLength??null,maxValues:q.maxValues??null,options:q.options??[]}));
export const ticketTypeSchema=z.object({revisionId:uuid,typeId:uuid,name:text(120),description:text(1000).nullable().transform(v=>v??''),formTitle:text(200).nullable().transform(v=>v??''),subjectQuestionId:text(100).nullable(),questions:z.array(question).max(25)}).strict();
export const ticketListSchema=z.object({discordLinked:z.boolean(),tickets:z.array(z.object({id:uuid,subject:text(200),status:text(40),typeName:text(120).nullable(),createdAt:stamp,closedAt:stamp.nullable(),lastMessageAt:stamp.nullable()}).strict()).max(500)}).strict();
export const ticketDetailSchema=z.object({id:uuid,subject:text(200),status:text(40),createdAt:stamp,closedAt:stamp.nullable(),typeName:text(120).nullable(),
 intake:z.array(z.object({label:text(300).nullable(),value:text(4000).nullable()}).strict()).max(25),
 messages:z.array(z.object({id:uuid,from:z.enum(['requester','team']),content:text(4000),createdAt:stamp}).strict()).max(1000)}).strict();
export const bucksSchema=z.object({xp:z.number().int().min(0),bucks:z.number().int().min(0),reserved:z.number().int().min(0),available:z.number().int(),level:z.number().int().min(0),next_level_xp:z.number().int().nullable(),discord_linked:z.boolean(),
 ledger:z.array(z.object({id:uuid,kind:z.enum(['manual','correction','activity','reserve','spend','release','fulfill']),xp_delta:z.number().int(),bucks_delta:z.number().int(),reason:text(1000),created_at:stamp}).strict()).max(25)}).strict();
const answers=z.record(z.string().max(100),z.union([z.string().max(4000),z.array(z.string().max(100)).max(25)])).refine(a=>Object.keys(a).length<=25);
const createData=z.object({revision_id:uuid,answers,message:z.string().max(4000)}).strict();
const replyData=z.object({ticket_id:uuid,content:z.string().min(1).max(4000)}).strict();
const ticketResult=z.union([z.object({ticketId:uuid,messageId:uuid.optional()}).strict(),z.object({error:z.string().max(60)}).strict()]);

export async function handleWebsiteAccountRequest(request:Request,path:string[],deps:Deps){
 try{
  const c=deps.config;if(!c.enabled)deny(404);if(!/^[a-f0-9]{64}$/.test(c.keyHash))deny(503);
  const key=request.headers.get('X-BESC-Publication-Key')??'';
  if(key.length<32||key.length>256||!timingSafeEqual(createHash('sha256').update(key).digest(),Buffer.from(c.keyHash,'hex')))deny(401);
  const token=/^Bearer ([A-Za-z0-9_.-]{1,16000})$/.exec(request.headers.get('Authorization')??'')?.[1];if(!token||!await deps.verify(token))deny(401);
  const url=new URL(request.url);
  if(request.method==='GET'&&path.length===1&&path[0]==='bucks'){
   for(const k of url.searchParams.keys())if(k!=='offset'||url.searchParams.getAll(k).length!==1)deny(400);
   const raw=url.searchParams.get('offset')??'0';if(!/^(0|[1-9]\d{0,2})$/.test(raw)||Number(raw)%25!==0)deny(400);
   const data=bucksSchema.safeParse(await deps.rpc(token,'website_bucks_me',{p_offset:Number(raw)}));if(!data.success)deny(503);
   return Response.json(data.data,{headers:f4Headers});
  }
  if(path[0]!=='tickets')deny(404);
  if(url.search)deny(400);
  if(request.method==='GET'&&path.length===1){
   const [list,types]=await Promise.all([deps.rpc(token,'web_ticket_list',{}),deps.rpc(token,'web_ticket_types',{})]);
   const l=ticketListSchema.safeParse(list),t=z.array(ticketTypeSchema).max(50).safeParse(types);if(!l.success||!t.success)deny(503);
   return Response.json({...l.data,types:t.data},{headers:f4Headers});
  }
  if(request.method==='GET'&&path.length===2&&uuid.safeParse(path[1]).success){
   const raw=await deps.rpc(token,'web_ticket_get',{p_ticket:path[1]});
   if(raw&&typeof raw==='object'&&'error'in raw)deny(404);
   const d=ticketDetailSchema.safeParse(raw);if(!d.success||d.data.id!==path[1])deny(503);
   return Response.json(d.data,{headers:f4Headers});
  }
  if(request.method!=='POST'||path.length!==2||path[1]!=='workflow'||request.headers.get('content-type')?.split(';')[0]!=='application/json')deny(400);
  const reader=request.body?.getReader();if(!reader)deny(400);const chunks:Uint8Array[]=[];let size=0;
  while(true){const r=await reader!.read();if(r.done)break;size+=r.value.length;if(size>24000){await reader!.cancel();deny(413);}chunks.push(r.value);}
  const e=z.object({operation:z.enum(['ticket.create','ticket.reply']),data:z.unknown(),request_id:uuid}).strict().safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));if(!e.success)deny(400);
  const env=e.data!;let raw:unknown;
  if(env.operation==='ticket.create'){const d=createData.safeParse(env.data);if(!d.success)deny(400);
   raw=await deps.rpc(token,'web_ticket_create',{p_revision:d.data!.revision_id,p_answers:d.data!.answers,p_message:d.data!.message,p_request:env.request_id});}
  else{const d=replyData.safeParse(env.data);if(!d.success)deny(400);
   raw=await deps.rpc(token,'web_ticket_reply',{p_ticket:d.data!.ticket_id,p_content:d.data!.content,p_request:env.request_id});}
  const r=ticketResult.safeParse(raw);if(!r.success)deny(503);
  return Response.json(r.data,{headers:f4Headers});
 }catch(e){const status=e instanceof Denied?e.status:e instanceof SyntaxError?400:typeof e==='object'&&e&&'status'in e&&[403,409,429].includes(Number(e.status))?Number(e.status):503;
  return Response.json({code:status===409?'conflict':status===429?'rate_limited':status===503?'unavailable':'not_available',request_id:randomUUID()},{status,headers:f4Headers});}
}
