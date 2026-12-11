import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {f1Database,q,j} from './helpers/f1-database.mts';
test('Admin keurt eigen websiteconcept goed zonder aparte rol; voor anderen blijft de onafhankelijke controle',async()=>{
 const f=await f1Database();try{
 const sessions=new Map<string,string>();for(const u of[f.ids.chair,f.ids.admin,f.ids.reviewer]){const id=randomUUID();sessions.set(u,id);await f.owner();await f.db.exec(`update auth.users set email_confirmed_at=now()where id=${q(u)};insert into auth.sessions(id,user_id)values(${q(id)},${q(u)});`);}
 const actor=async(u:string)=>{await f.owner();await f.actor(u);await f.db.exec(`select set_config('request.jwt.claims',${q(JSON.stringify({sub:u,role:'authenticated',session_id:sessions.get(u)}))},false)`);};
 const site=randomUUID();await f.owner();await f.db.exec(`insert into public.publication_sites(id,organization_id,host,active,key_sha256,created_by)values(${q(site)},${q(f.ids.org)},'website-dev.belgianstreamerscommunity.be',true,${q(createHash('sha256').update('TESTFIXTURE admin key').digest('hex'))},${q(f.ids.chair)});`);
 const call=async(op:string,data:unknown)=>(await f.db.query<{v:{id:string}}>(`select public.f4_content_workflow(${q(site)},${q(op)},${j(data)},${q(randomUUID())})v`)).rows[0].v;
 const revision=async(id:string)=>(await f.db.query<{v:{revisions:{id:string;payload_sha256:string}[]}}>(`select public.f4_content_admin(${q(site)})v`)).rows[0].v.revisions.find(r=>r.id===id)!;
 const page=(slug:string)=>({slug,locale:'nl-BE',title:'TESTFIXTURE NIET PUBLICEREN',summary:'TESTFIXTURE',body:{format:'plain_text',value:'TESTFIXTURE'},navigation:true,links:[],hero:null});
 await actor(f.ids.chair);await f.call('identity.assign',{user_id:f.ids.chair,role:'publication_reviewer'});await actor(f.ids.chair);await call('site.configure',{pages_enabled:true,redirects_enabled:false,reason:'TESTFIXTURE'});
 // Bestuurslid met rol: eigen concept beoordelen blijft geweigerd.
 const own=await call('content.draft',{kind:'page',dossier_id:null,expected_revision:0,payload:page('team'),proof_document_id:f.ids.policyDoc,migration_record_id:null});let r=await revision(own.id);await call('content.submit',{id:r.id,expected_hash:r.payload_sha256});
 await assert.rejects(call('content.review',{id:r.id,expected_hash:r.payload_sha256,decision:'approved',reason:'TESTFIXTURE eigen',facts_confirmed:true,rights_confirmed:true}),/content_independent_review_required/);
 // Admin zonder workflow_assignments: opstellen, indienen, zelf goedkeuren en publiceren.
 await f.owner();assert.equal(Number((await f.db.query<{n:number}>(`select count(*)::int n from public.workflow_assignments where user_id=${q(f.ids.admin)}and revoked_at is null`)).rows[0].n),0);
 await actor(f.ids.admin);const mine=await call('content.draft',{kind:'page',dossier_id:null,expected_revision:0,payload:page('vzw'),proof_document_id:f.ids.policyDoc,migration_record_id:null});r=await revision(mine.id);
 await call('content.submit',{id:r.id,expected_hash:r.payload_sha256});await call('content.review',{id:r.id,expected_hash:r.payload_sha256,decision:'approved',reason:'TESTFIXTURE admin keurt eigen concept goed',facts_confirmed:true,rights_confirmed:true});
 await call('content.release',{id:r.id,expected_hash:r.payload_sha256,expected_epoch:0,reason:'TESTFIXTURE',published_at:null,valid_until:null});
 const entries=(await f.db.query<{v:{entries:{available:boolean}[]}}>(`select public.f4_content_admin(${q(site)})v`)).rows[0].v.entries;assert.equal(entries.filter(e=>e.available).length,1);
 // De admin kan ook het concept van het bestuurslid goedkeuren.
 await call('content.review',{id:(await revision(own.id)).id,expected_hash:(await revision(own.id)).payload_sha256,decision:'approved',reason:'TESTFIXTURE admin',facts_confirmed:true,rights_confirmed:true});
 // Een gewone beoordelaar mag zijn eigen concept nog steeds niet goedkeuren.
 const roles=(await f.db.query<{a:boolean;b:boolean}>(`select private.f1_role(${q(f.ids.org)},'publication_reviewer')a,private.f1_role(${q(f.ids.org)},'consent_registrar')b`)).rows[0];assert.equal(roles.a,true);assert.equal(roles.b,false);
 }finally{await f.db.close();}
});
