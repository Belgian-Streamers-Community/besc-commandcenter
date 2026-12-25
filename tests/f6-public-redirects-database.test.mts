import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {f1Database,q,j} from './helpers/f1-database.mts';
test('Publieke doorverwijzingen en alles toelaten: alleen voorzitter, alleen zichtbare doelen, intrekking werkt door',async()=>{
 const f=await f1Database();try{
 const sessions=new Map<string,string>();for(const u of[f.ids.chair,f.ids.member,f.ids.reviewer]){const id=randomUUID();sessions.set(u,id);await f.owner();await f.db.exec(`update auth.users set email_confirmed_at=now() where id=${q(u)};insert into auth.sessions(id,user_id) values(${q(id)},${q(u)});`);}
 const actor=async(u:string)=>{await f.owner();await f.actor(u);await f.db.exec(`select set_config('request.jwt.claims',${q(JSON.stringify({sub:u,role:'authenticated',session_id:sessions.get(u)}))},false)`);};
 const site=randomUUID(),key='TESTFIXTURE publieke sleutel, nooit live gebruikt',hash=createHash('sha256').update(key).digest('hex');
 await f.owner();await f.db.exec(`insert into public.publication_sites(id,organization_id,host,active,key_sha256,created_by) values(${q(site)},${q(f.ids.org)},'website-dev.belgianstreamerscommunity.be',true,${q(hash)},${q(f.ids.chair)})`);
 const one=async<T,>(sql:string)=>(await f.db.query<{v:T}>(sql)).rows[0].v;
 const call=(op:string,data:unknown)=>one<{id:string}>(`select public.f4_content_workflow(${q(site)},${q(op)},${j(data)},${q(randomUUID())}) v`);
 const open=(op:string,data:unknown,id=randomUUID())=>one<{id:string;added?:number;withdrawn?:number}>(`select public.f6_public_workflow(${q(f.ids.org)},${q(op)},${j(data)},${q(id)}) v`);
 type Status={channels:{id:string;version:number}[];grants:{kind:string;available:boolean}[]};
 const status=()=>one<Status>(`select public.f6_public_status(${q(f.ids.org)}) v`);
 await actor(f.ids.chair);await call('site.configure',{pages_enabled:true,redirects_enabled:true,reason:'TESTFIXTURE'});
 const source=await call('migration.stage',{record:{batch_id:'b'.repeat(64),record_id:'URL-001',source_url:'https://www.belgianstreamerscommunity.be/old',source_sha256:'c'.repeat(64),snapshot_date:'2026-10-03',classification:'page',source_title:'TESTFIXTURE',source_excerpt:'TESTFIXTURE',proposed_destination:'/over-besc',source_file:'testfixture.txt',blockers:['TESTFIXTURE']}});
 const publish=async(kind:string,payload:unknown)=>{await actor(f.ids.chair);const saved=await call('content.draft',{kind,dossier_id:null,expected_revision:0,payload,proof_document_id:f.ids.policyDoc,migration_record_id:source.id});const r=(await one<{revisions:{id:string;dossier_id:string;payload_sha256:string}[]}>(`select public.f4_content_admin(${q(site)}) v`)).revisions.find(r=>r.id===saved.id)!;await call('content.submit',{id:r.id,expected_hash:r.payload_sha256});await actor(f.ids.reviewer);await call('content.review',{id:r.id,expected_hash:r.payload_sha256,decision:'approved',reason:'TESTFIXTURE',facts_confirmed:true,rights_confirmed:true});await actor(f.ids.chair);await call('content.release',{id:r.id,expected_hash:r.payload_sha256,expected_epoch:0,reason:'TESTFIXTURE',published_at:null,valid_until:null});return r;};
 const pagina=(slug:string)=>({slug,locale:'nl-BE',title:'TESTFIXTURE '+slug,summary:'TESTFIXTURE',body:{format:'plain_text',value:'TESTFIXTURE'},navigation:true,links:[],hero:null});
 const over=await publish('page',pagina('over-besc'));await publish('page',pagina('team'));
 const oud=(old_host:string,old_path:string,target_path:string|null)=>({old_host,old_path,old_query:'',mode:target_path?'redirect':'gone',target_path});
 await publish('redirect',oud('www.belgianstreamerscommunity.be','/oude-over','/over-besc'));
 await publish('redirect',oud('blog.belgianstreamerscommunity.be','/2024/07/','/nieuws'));
 await publish('redirect',oud('www.belgianstreamerscommunity.be','/vervallen',null));

 // Kanaal: eerst gesloten, dan open; nog niets toegelaten.
 await open('channel.create',{site_id:site,origin:'https://www.example.invalid',key_sha256:hash,reason:'TESTFIXTURE'});
 let ch=(await status()).channels[0];
 const lijst=async()=>{await f.owner();return one<{path:string;status:number;target_path:string|null}[]>(`select public.f6_public_redirects(${q(ch.id)},${q(key)}) v`);};
 await assert.rejects(lijst(),/f6_not_authorized/,'gesloten kanaal geeft niets');
 await actor(f.ids.chair);await open('channel.state',{channel_id:ch.id,expected_version:ch.version,enabled:true,reason:'TESTFIXTURE'});
 assert.deepEqual((await lijst()).map(x=>[x.path,x.status]),[['/2024/07/',307],['/vervallen',410]],'een doel dat nog niet publiek is, wordt niet verraden');

 // Alleen de voorzitter mag alles toelaten; verouderde versies en onbekende soorten worden geweigerd.
 await actor(f.ids.chair);ch=(await status()).channels[0];
 const sync=(kind:string,version=ch.version)=>({channel_id:ch.id,expected_version:version,kind,reason:'TESTFIXTURE'});
 for(const u of[f.ids.reviewer,f.ids.member]){await actor(u);await assert.rejects(open('grant.sync',sync('page')),/f6_not_authorized/);}
 await actor(f.ids.chair);await assert.rejects(open('grant.sync',sync('page',ch.version+5)),/f6_revision_conflict/);await assert.rejects(open('grant.sync',sync('redirect')),/f6_invalid_input/);
 const request=randomUUID(),first=await open('grant.sync',sync('page'),request);assert.deepEqual([first.added,first.withdrawn],[2,0]);
 assert.deepEqual(await open('grant.sync',sync('page'),request),first,'herhaling geeft hetzelfde resultaat, zonder tweede effect');
 ch=(await status()).channels[0];const again=await open('grant.sync',sync('page'));assert.deepEqual([again.added,again.withdrawn],[0,0]);
 assert.equal((await status()).channels[0].version,ch.version,'niets gewijzigd: zelfde versie');
 assert.equal((await status()).grants.length,2);
 assert.deepEqual((await lijst()).find(x=>x.path==='/oude-over')?.target_path,'/over-besc');

 // Pagina ingetrokken: doorverwijzing verdwijnt meteen; opnieuw toelaten ruimt de vervallen toelating op.
 await actor(f.ids.chair);await call('content.withdraw',{dossier_id:over.dossier_id,reason:'TESTFIXTURE'});
 assert.equal((await lijst()).some(x=>x.path==='/oude-over'),false);
 await actor(f.ids.chair);ch=(await status()).channels[0];const clean=await open('grant.sync',sync('page'));assert.deepEqual([clean.added,clean.withdrawn],[0,1]);
 assert.deepEqual((await status()).grants.map(g=>g.available),[true]);

 // Schakelaar uit = lege lijst; verkeerde sleutel en gewone clients krijgen niets.
 await call('site.configure',{pages_enabled:true,redirects_enabled:false,reason:'TESTFIXTURE'});assert.deepEqual(await lijst(),[]);
 await assert.rejects(one(`select public.f6_public_redirects(${q(ch.id)},${q('x'.repeat(40))}) v`),/f6_not_authorized/);
 await actor(f.ids.chair);await assert.rejects(one(`select public.f6_public_redirects(${q(ch.id)},${q(key)}) v`),/permission denied/);
 }finally{await f.db.close();}
});
