-- Blok 3 (13/12/2026): een behandelaar van een aanvraagformulier (bv. het contactformulier) kan voortaan
-- tot 366 dagen worden aangewezen in plaats van hoogstens 7 dagen. Anders sluit het contactformulier elke week
-- vanzelf omdat er geen actuele behandelaar meer is. Alle andere controles blijven ongewijzigd.
CREATE OR REPLACE FUNCTION public.f4_intake_workflow(p_site_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.publication_sites;f private.intake_forms;a private.platform_applications;access private.platform_access;prior private.f4_receipts;
 op text:=p_operation;d jsonb:=p_data;allowed text[];field_key text;aid uuid;fid uuid;ident uuid;target uuid;answer jsonb;note text;msg text;next_status text;ve private.vacancy_entries;vr private.vacancy_revisions;vac_snapshot jsonb;begin
 perform private.f4_read_gate();select * into s from public.publication_sites where id=p_site_id;
 if s.id is null or p_request_id is null or d is null or jsonb_typeof(d)<>'object' or pg_column_size(d)>22000 then raise exception 'intake_not_available' using errcode='42501';end if;
 if op='form.create'and not(d?'category')then d:=d||jsonb_build_object('category','partnership');end if;
 allowed:=case op when 'form.create' then array['category','slug','version','title','notice_version','notice_body','legal_basis','retention_policy','policy_document_id','opens_at','closes_at'] when 'form.open' then array['id','policy_confirmed','reason'] when 'form.close' then array['id','reason'] when 'handler.assign' then array['form_id','user_id','proof_document_id','valid_until'] when 'handler.revoke' then array['id','reason'] when 'application.submit' then array['form_id','notice_version','notice_acknowledged','payload'] when 'application.withdraw' then array['id','expected_version'] when 'application.reply' then array['id','expected_version','message'] when 'application.claim' then array['id','expected_version'] when 'application.update' then array['id','expected_version','status','own_message','internal_note'] else null end;
 if allowed is null or not(d?&allowed) or exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) then raise exception 'intake_invalid_input';end if;
 foreach field_key in array array['slug','title','notice_version','notice_body','legal_basis','retention_policy','reason','message','own_message','internal_note','status'] loop if d?field_key and jsonb_typeof(d->field_key) is distinct from 'string' then raise exception 'intake_invalid_input';end if;end loop;
 if op in('form.create','form.open','form.close','handler.assign','handler.revoke') then
  if not private.f2_account(s.organization_id) or not private.f1_chair(s.organization_id) then raise exception 'intake_not_authorized' using errcode='42501';end if;
 else
  if op in('application.submit','application.withdraw','application.reply') then
   aid:=private.f4_intake_own(s.id);if aid is null then raise exception 'intake_not_authorized' using errcode='42501';end if;select * into access from private.platform_access where id=aid;
  end if;
 end if;
 if op in('application.withdraw','application.reply','application.claim','application.update') then
  select * into a from private.platform_applications where id=(d->>'id')::uuid and site_id=s.id for update;
  if a.id is null then raise exception 'intake_not_authorized' using errcode='42501';end if;
  if op in('application.withdraw','application.reply') then
   if a.actor<>auth.uid() or a.person_id<>access.person_id or a.access_id<>aid then raise exception 'intake_not_authorized' using errcode='42501';end if;
  elsif not private.f2_account(s.organization_id) or not private.f4_intake_handler(a.form_id,auth.uid()) or not s.active then raise exception 'intake_not_authorized' using errcode='42501';end if;
 end if;
 if op in('form.open','form.close') then fid:=(d->>'id')::uuid;elsif op in('handler.assign','application.submit') then fid:=(d->>'form_id')::uuid;end if;
 if fid is not null then select * into f from private.intake_forms where id=fid and site_id=s.id for update;if f.id is null then raise exception 'intake_not_authorized' using errcode='42501';end if;end if;
 if op='handler.revoke' and not exists(select 1 from private.intake_handlers h join private.intake_forms x on x.id=h.form_id where h.id=(d->>'id')::uuid and x.site_id=s.id) then raise exception 'intake_not_authorized' using errcode='42501';end if;
 if op='application.update' and a.assigned_user_id is distinct from auth.uid() then raise exception 'intake_not_authorized' using errcode='42501';end if;
 if op='application.claim' and a.assigned_user_id is not null and a.assigned_user_id<>auth.uid() and private.f4_intake_handler(a.form_id,a.assigned_user_id) then raise exception 'intake_assigned_conflict' using errcode='40001';end if;
 select * into prior from private.f4_receipts where site_id=s.id and actor=auth.uid() and request_id=p_request_id;
 if found then if op='application.submit' and not exists(select 1 from private.platform_applications x where x.id=(prior.result->>'id')::uuid and x.site_id=s.id and x.access_id=aid and x.actor=auth.uid() and x.person_id=access.person_id) then raise exception 'intake_not_authorized' using errcode='42501';end if;if prior.operation<>'intake.'||op or(case when op='form.create'then prior.input||jsonb_build_object('category',coalesce(prior.input->>'category','partnership'))else prior.input end)<>d then raise exception 'intake_request_conflict' using errcode='40001';end if;return prior.result;end if;
 perform private.f4_limit(s.id,'intake_write',20);
 if op='form.create' then
  if(select count(*) from private.intake_forms where site_id=s.id)>=200 then raise exception 'intake_capacity';end if;
  if coalesce(d->>'category','')not in('partnership','volunteer_application','general_contact')or coalesce(d->>'slug','')!~'^[a-z0-9]+(-[a-z0-9]+)*$' or length(d->>'slug')>100 or jsonb_typeof(d->'version') is distinct from 'number' or coalesce(d->>'version','')!~'^[1-9][0-9]*$'
  or length(btrim(coalesce(d->>'title',''))) not between 2 and 180 or length(btrim(coalesce(d->>'notice_version',''))) not between 1 and 80
  or length(btrim(coalesce(d->>'notice_body',''))) not between 10 and 10000 or length(btrim(coalesce(d->>'legal_basis',''))) not between 2 and 2000 or length(btrim(coalesce(d->>'retention_policy',''))) not between 2 and 4000
  or not private.f1_document_visible(s.organization_id,(d->>'policy_document_id')::uuid) or not exists(select 1 from public.document_registry where id=(d->>'policy_document_id')::uuid and organization_id=s.organization_id)
  or d->>'opens_at' is null or d->>'closes_at' is null or(d->>'closes_at')::timestamptz<=(d->>'opens_at')::timestamptz then raise exception 'intake_invalid_input';end if;
  insert into private.intake_forms(organization_id,site_id,slug,version,category,title,notice_version,notice_body,legal_basis,retention_policy,policy_document_id,opens_at,closes_at,created_by)
  values(s.organization_id,s.id,d->>'slug',(d->>'version')::integer,d->>'category',d->>'title',d->>'notice_version',d->>'notice_body',d->>'legal_basis',d->>'retention_policy',(d->>'policy_document_id')::uuid,(d->>'opens_at')::timestamptz,(d->>'closes_at')::timestamptz,auth.uid()) returning id into ident;
 elsif op in('form.open','form.close') then
  if length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 or(op='form.open' and(d->'policy_confirmed' is distinct from 'true'::jsonb or not s.active or f.closes_at<=clock_timestamp() or not private.f1_document_visible(s.organization_id,f.policy_document_id))) then raise exception 'intake_invalid_input';end if;
  if op='form.open' and not f.active and(select count(*) from private.intake_forms where site_id=s.id and active)>=50 then raise exception 'intake_capacity';end if;
  update private.intake_forms set active=(op='form.open') where id=f.id;ident:=f.id;
 elsif op='handler.assign' then
  if(select count(*) from private.intake_handlers h join private.intake_forms x on x.id=h.form_id where x.site_id=s.id)>=500 then raise exception 'intake_capacity';end if;
  target:=(d->>'user_id')::uuid;
  if not private.f4_intake_staff(s.organization_id,target) or(select count(*) from public.community_people where organization_id=s.organization_id and account_user_id=target and deleted_at is null)<>1 or not private.f1_document_visible(s.organization_id,(d->>'proof_document_id')::uuid) or not exists(select 1 from public.document_registry where id=(d->>'proof_document_id')::uuid and organization_id=s.organization_id)
  or d->>'valid_until' is null or(d->>'valid_until')::timestamptz<=clock_timestamp() or(d->>'valid_until')::timestamptz>clock_timestamp()+interval '366 days' then raise exception 'intake_invalid_input';end if;
  insert into private.intake_handlers(organization_id,form_id,user_id,person_id,proof_document_id,valid_until,created_by) values(s.organization_id,f.id,target,(select id from public.community_people where organization_id=s.organization_id and account_user_id=target and deleted_at is null),(d->>'proof_document_id')::uuid,(d->>'valid_until')::timestamptz,auth.uid()) returning id into ident;
 elsif op='handler.revoke' then
  if length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'intake_invalid_input';end if;
  update private.intake_handlers set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=(d->>'id')::uuid returning id into ident;
 elsif op='application.submit' then
  if(select count(*) from private.platform_applications where site_id=s.id and actor=auth.uid() and access_id=aid)>=100 then raise exception 'intake_capacity';end if;
  if not private.f4_intake_open(f) or d->'notice_acknowledged' is distinct from 'true'::jsonb or d->>'notice_version' is distinct from f.notice_version or not(case when f.category='partnership' then private.f4_intake_payload(d->'payload')when f.category='general_contact'then private.f4_contact_payload(d->'payload')else coalesce(private.f4_vacancy_application_payload(d->'payload'),false)end) then raise exception 'intake_invalid_input';end if;
  if f.category='general_contact'and not coalesce(private.f4_contact_open(f),false)then raise exception'contact_not_open'using errcode='42501';end if;
  if f.category='volunteer_application'then
   if not private.f4_vacancy_viewer(s.id)then raise exception'vacancy_not_authorized'using errcode='42501';end if;
   select e.* into ve from private.vacancy_entries e join private.vacancy_dossiers vd on vd.id=e.dossier_id where e.public_id=(d->'payload'->>'vacancy_public_id')::uuid and e.site_id=s.id and vd.form_id=f.id and private.f4_vacancy_open(e);
   if ve.public_id is null then raise exception'vacancy_not_open'using errcode='42501';end if;
   select * into vr from private.vacancy_revisions where id=ve.selected_revision_id;
   if vr.revision<>(d->'payload'->>'expected_vacancy_revision')::integer then raise exception'vacancy_revision_conflict'using errcode='40001';end if;
   vac_snapshot:=private.f4_vacancy_project(ve);
  end if;
  insert into private.platform_applications(organization_id,site_id,form_id,access_id,actor,person_id,payload,payload_sha256,form_snapshot,category,vacancy_public_id,vacancy_revision_id,vacancy_snapshot)
  values(s.organization_id,s.id,f.id,aid,auth.uid(),access.person_id,d->'payload',encode(sha256(convert_to((d->'payload')::text,'UTF8')),'hex'),jsonb_build_object('title',f.title,'version',f.version,'notice_version',f.notice_version,'notice_body',f.notice_body,'legal_basis',f.legal_basis,'retention_policy',f.retention_policy),f.category,ve.public_id,vr.id,vac_snapshot) returning id into ident;
  insert into private.application_events(organization_id,application_id,actor,version,kind,status) values(s.organization_id,ident,auth.uid(),1,op,'received');
 else
  if jsonb_typeof(d->'expected_version') is distinct from 'number' or coalesce(d->>'expected_version','')!~'^[1-9][0-9]*$' or(d->>'expected_version')::integer<>a.version then raise exception 'intake_version_conflict' using errcode='40001';end if;
  if a.status in('closed','rejected','withdrawn') then raise exception 'intake_terminal_conflict' using errcode='40001';end if;
  if a.version>=100 and op<>'application.withdraw' then raise exception 'intake_history_limit';end if;
  next_status:=a.status;msg:='';note:='';
  if op='application.withdraw' then next_status:='withdrawn';
  elsif op='application.reply' then
   if a.status<>'needs_information' or jsonb_typeof(d->'message') is distinct from 'string' or length(btrim(d->>'message')) not between 1 and 4000 then raise exception 'intake_invalid_input';end if;next_status:='in_review';msg:=d->>'message';
  elsif op='application.claim' then
   if a.assigned_user_id is not null and a.assigned_user_id<>auth.uid() and private.f4_intake_handler(a.form_id,a.assigned_user_id) then raise exception 'intake_assigned_conflict' using errcode='40001';end if;
   update private.platform_applications set assigned_user_id=auth.uid() where id=a.id;
  elsif op='application.update' then
   if a.assigned_user_id is distinct from auth.uid() or coalesce(d->>'status','') not in('in_review','needs_information','rejected','closed') or jsonb_typeof(d->'own_message') is distinct from 'string' or length(d->>'own_message')>4000 or jsonb_typeof(d->'internal_note') is distinct from 'string' or length(d->>'internal_note')>4000
   or(d->>'status'='needs_information' and length(btrim(d->>'own_message'))<2) then raise exception 'intake_invalid_input';end if;
   next_status:=d->>'status';msg:=d->>'own_message';note:=d->>'internal_note';
  end if;
  update private.platform_applications set status=next_status,version=version+1,updated_at=clock_timestamp() where id=a.id returning id,version into ident,a.version;
  insert into private.application_events(organization_id,application_id,actor,version,kind,status,own_message,internal_note) values(s.organization_id,ident,auth.uid(),a.version,op,next_status,msg,note);
 end if;
 answer:=jsonb_build_object('id',ident);perform private.f1_audit(s.organization_id,ident,'f4.intake.'||op);
 insert into private.f4_receipts values(s.id,auth.uid(),p_request_id,'intake.'||op,d,answer);return answer;
end$function$;
