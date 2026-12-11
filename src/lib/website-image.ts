import "server-only";
import {randomUUID,createHash} from "node:crypto";
import sharp from "sharp";
import type {SupabaseClient} from "@supabase/supabase-js";
import {createAdminClient} from "@/lib/supabase/admin";
import {f2Feedback} from "@/lib/f2-contract";

export const WEBSITE_IMAGE_MAX=2097152;
/** Verwerkt een beeld tot WebP (max. 4096 px, max. 2 MB), bewaart het privé en registreert het voor één website met één rechtenbewijs. */
export async function registerWebsiteImage(db:SupabaseClient,{org,site,document,file,formats=["png","webp"]}:{org:string;site:string;document:string;file:File;formats?:string[]}):Promise<{id:string;error?:undefined}|{error:string;id?:undefined}>{
 if(file.size<1||file.size>WEBSITE_IMAGE_MAX*4)return {error:"Kies een afbeelding van maximaal 8 MB."};
 let bytes:Buffer,width:number,height:number;
 try{
  const raw=Buffer.from(await file.arrayBuffer());const image=sharp(raw,{limitInputPixels:16777216,animated:false});const meta=await image.metadata();
  if(!formats.includes(meta.format??""))throw Error("invalid_image");
  const result=await image.rotate().resize({width:4096,height:4096,fit:"inside",withoutEnlargement:true}).webp({quality:85}).toBuffer({resolveWithObject:true});
  bytes=result.data;width=result.info.width;height=result.info.height;if(bytes.length>WEBSITE_IMAGE_MAX)throw Error("too_large");
 }catch{return {error:"De afbeelding kon niet veilig worden verwerkt. Gebruik een JPG-, PNG- of WebP-bestand van maximaal 2 MB na verkleining."};}
 const id=randomUUID(),path=org+"/"+id+".webp";const admin=createAdminClient();
 const upload=await admin.storage.from("website-staging-media").upload(path,bytes,{contentType:"image/webp",upsert:false,cacheControl:"0"});
 if(upload.error)return {error:"De afbeelding kon niet worden opgeslagen."};
 const result=await db.rpc("f2_workflow",{p_organization_id:org,p_operation:"media.register",p_request_id:id,p_data:{site_id:site,public_media_id:id,document_id:document,storage_path:path,sha256:createHash("sha256").update(bytes).digest("hex"),mime:"image/webp",bytes:bytes.length,width,height}});
 if(result.error){await admin.storage.from("website-staging-media").remove([path]);return {error:f2Feedback(result.error)};}
 return {id};
}
/** Tijdelijke voorbeeldlinks (1 uur) voor beelden in de privé-opslag. */
export async function websiteImagePreviews(paths:string[]):Promise<Record<string,string>>{
 if(!paths.length)return {};
 const {data}=await createAdminClient().storage.from("website-staging-media").createSignedUrls(paths,3600);
 return Object.fromEntries((data??[]).filter(d=>d.path&&d.signedUrl).map(d=>[d.path as string,d.signedUrl as string]));
}
