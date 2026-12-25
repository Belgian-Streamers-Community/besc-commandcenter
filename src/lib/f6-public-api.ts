import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {handleF2Request,f2Headers} from './f2-api.ts';
import {handleSiteContentRequest} from './f4-content-api.ts';
import {handleCreatorRequest} from './f4-api.ts';
import {legacyHosts,safeContentTarget,safeLegacyPath,safeLegacyQuery} from './site-content-contract.ts';

const mediaSchema=z.object({path:z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|webp)$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),mime:z.enum(['image/png','image/webp']),bytes:z.number().int().min(1).max(2097152)}).strict();
type Media=z.infer<typeof mediaSchema>;
const redirectsSchema=z.array(z.object({host:z.enum(legacyHosts),path:z.string().refine(safeLegacyPath),query:z.string().refine(safeLegacyQuery),status:z.union([z.literal(307),z.literal(410)]),target_path:z.string().refine(safeContentTarget).nullable()}).strict().refine(x=>(x.status===410)===(x.target_path===null))).max(1000);
type Config={enabled:boolean;channelId:string;keyHash:string};
type Deps={config:Config;rpc:(name:'f6_public_read'|'f6_public_media'|'f6_public_redirects',args:Record<string,unknown>)=>Promise<unknown>;bytes:(path:string)=>Promise<Uint8Array>;rateLimit:()=>boolean};
const internalToken='f6-server-public-channel';
const equalHash=(key:string,hash:string)=>key.length>=32&&key.length<=256&&timingSafeEqual(createHash('sha256').update(key).digest(),Buffer.from(hash,'hex'));
const failure=(status:number)=>Response.json({code:'not_available',request_id:randomUUID()},{status,headers:f2Headers});

// This is a distinct read-only boundary. A server key selects an explicitly
// enabled channel; it does not impersonate a human or grant access to staging.
export async function handlePublicWebsiteRequest(request:Request,path:string[],deps:Deps){
 try{
  if(!deps.config.enabled)return failure(404);
  if(request.method!=='GET')return failure(405);
  if(!z.string().uuid().safeParse(deps.config.channelId).success||!/^[a-f0-9]{64}$/.test(deps.config.keyHash))return failure(503);
  if(!['news','events','pages','creators','media','redirects'].includes(path[0])||path.length>2)return failure(404);
  if(new URL(request.url).searchParams.has('search'))return failure(400);
  if(!deps.rateLimit())return failure(429);
  const key=request.headers.get('X-BESC-Publication-Key')??'';
  // Doorverwijzingen van de oude site en blog: één lijst, zodat de website niet bij elk bezoek hoeft te vragen.
  if(path[0]==='redirects'){
   if(path.length!==1||new URL(request.url).search)return failure(400);
   if(!equalHash(key,deps.config.keyHash))return failure(401);
   const parsed=redirectsSchema.safeParse(await deps.rpc('f6_public_redirects',{p_channel_id:deps.config.channelId,p_server_key:key}));
   if(!parsed.success)return failure(503);
   return Response.json({schema_version:'besc-public-redirects-v1',items:parsed.data},{headers:f2Headers});
  }
  const headers=new Headers(request.headers);headers.set('Authorization','Bearer '+internalToken);
  const internal=new Request(request.url,{method:'GET',headers});
  const config={enabled:true,siteId:deps.config.channelId,keyHash:deps.config.keyHash};
  const channel={p_channel_id:deps.config.channelId,p_server_key:key};
  const read=async(args:Record<string,unknown>,kind:string)=>deps.rpc('f6_public_read',{...channel,p_kind:kind,p_slug:args.p_slug,p_locale:args.p_locale,p_limit:args.p_limit,p_before_time:args.p_before_time,p_before_id:args.p_before_id});
  let firstMedia:Media|null=null;
  const media=async(id:string)=>{
   const raw=await deps.rpc('f6_public_media',{...channel,p_media_id:id});if(raw===null)return null;
   const parsed=mediaSchema.safeParse(raw);if(!parsed.success)throw Error('media_unavailable');
   if(firstMedia&&JSON.stringify(firstMedia)!==JSON.stringify(parsed.data))return null;
   firstMedia=parsed.data;return parsed.data;
  };
  // Creators (spoor 3, stap 4): alleen uitdrukkelijk toegelaten profielen; geen filters of zoeken op het publieke kanaal.
  if(path[0]==='creators'){
   for(const name of new URL(request.url).searchParams.keys())if(!['locale','limit','cursor'].includes(name))return failure(400);
   return await handleCreatorRequest(internal,['publications','creators',...path.slice(1)],{config,verify:async(token)=>token===internalToken,rpc:async(_token,name,args)=>{
    if(name!=='f4_creators')throw Error('unsupported_public_operation');return read(args,'creator');
   },bytes:deps.bytes});
  }
  if(path[0]==='pages')return await handleSiteContentRequest(internal,['publications','pages',...path.slice(1)],{config,verify:async(token)=>token===internalToken,rpc:async(_token,name,args)=>{
   if(name!=='f4_pages')throw Error('unsupported_public_operation');return read(args,'page');
  },bytes:deps.bytes});
  return await handleF2Request(internal,path,{config,verify:async(token)=>token===internalToken,rateLimit:()=>true,
   read:async(_token,args)=>read(args,String(args.p_type)),media:async(_token,id)=>media(id),bytes:deps.bytes});
 }catch{return failure(503);}
}
