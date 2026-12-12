'use server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireActiveMembership} from '@/lib/auth-context';
import {parseCreatorOperation,creatorFeedback} from '@/lib/f4-contract';
import {localDateTimeToIso} from '@/lib/format';
export async function runCreatorAdmin(form:FormData){
 const route='/app/administratie/platform';
 if(process.env.BESC_CREATOR_PLATFORM_ENABLED!=='true')redirect(route+'?melding='+encodeURIComponent('Creatorbeheer is nog niet ingeschakeld.'));
 const {supabase,membership}=await requireActiveMembership();
 const site=String(form.get('site_id')??''),request=String(form.get('request_id')??''),op=String(form.get('operation')??'');
 if(!/^[a-f0-9-]{36}$/i.test(site)||!/^[a-f0-9-]{36}$/i.test(request))redirect(route);
 const {data:allowedSite}=await supabase.from('publication_sites').select('id').eq('id',site).eq('organization_id',membership.organization_id).maybeSingle();if(!allowedSite)redirect(route);
 const data:Record<string,unknown>={};for(const [k,v]of form.entries()){if(!k.startsWith('data_')||typeof v!=='string')continue;const key=k.slice(5);data[key]=['own_enabled','read_enabled','may_view','rights_confirmed'].includes(key)?v==='on':key==='expected_epoch'?Number(v):['valid_until','published_at'].includes(key)?localDateTimeToIso(v):v.trim();}
 // HTML omits unchecked checkboxes; supply false rather than inheriting old state.
 for(const key of op==='site.configure'?['own_enabled','read_enabled']:op==='access.assign'?['may_view']:op==='profile.review'?['rights_confirmed']:[])if(!(key in data))data[key]=false;
 const parsed=parseCreatorOperation(op,data);if(!parsed.success)redirect(route+'?site='+site+'&melding='+encodeURIComponent('Controleer de velden en bevestig de gekozen handeling.'));
 const result=await supabase.rpc('f4_workflow',{p_site_id:site,p_operation:op,p_data:parsed.data,p_request_id:request});
 revalidatePath(route);redirect(route+'?site='+site+(result.error?'&melding='+encodeURIComponent(creatorFeedback(result.error.message)):'&succes=opgeslagen'));
}

/** Mijn BESC automatisch aan- of uitzetten (alleen voorzitter). Geeft geen interne CC-rol. */
export async function runAutoAccess(form:FormData){
 const route='/app/administratie/platform';
 if(process.env.BESC_CREATOR_PLATFORM_ENABLED!=='true')redirect(route);
 const {supabase,membership}=await requireActiveMembership();
 const site=String(form.get('site_id')??''),proof=String(form.get('proof_document_id')??''),reason=String(form.get('reason')??'').trim(),enabled=form.get('enabled')==='on';
 if(!/^[a-f0-9-]{36}$/i.test(site)||!/^[a-f0-9-]{36}$/i.test(proof)||reason.length<2||reason.length>2000)redirect(route+'?site='+site+'&melding='+encodeURIComponent('Kies een bewijsdocument en geef een reden.'));
 const {data:allowedSite}=await supabase.from('publication_sites').select('id').eq('id',site).eq('organization_id',membership.organization_id).maybeSingle();if(!allowedSite)redirect(route);
 const result=await supabase.rpc('f4_auto_access_configure',{p_site_id:site,p_enabled:enabled,p_proof_document_id:proof,p_reason:reason});
 revalidatePath(route);redirect(route+'?site='+site+(result.error?'&melding='+encodeURIComponent(creatorFeedback(result.error.message)):'&succes=opgeslagen'));
}
