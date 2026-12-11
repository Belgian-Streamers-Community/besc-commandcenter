-- BESC: dubbele goedkeuring vervalt voor de admin (beslissing Linda, 11/12/2026).
-- Een actieve admin (organization_members.role='admin') mag alles goedkeuren, ook wat hij of zij zelf opstelde,
-- en heeft de websiterollen publication_editor en publication_reviewer (en partnerconcepten opstellen) zonder aparte toewijzing
-- ("website-auteurrollen zijn voor later"). Voor alle andere gebruikers blijft de onafhankelijke controle gelden.
-- Elke functie hieronder is de bestaande definitie met alleen de admin-uitzondering toegevoegd.

create or replace function private.besc_admin(o uuid,u uuid)returns boolean language sql stable security definer set search_path=''as $$
 select o is not null and u is not null and exists(select 1 from public.organization_members m where m.organization_id=o and m.user_id=u and m.status='active' and m.role='admin')
$$;
revoke all on function private.besc_admin(uuid,uuid) from public,anon;
grant execute on function private.besc_admin(uuid,uuid) to authenticated;
-- authenticated nodig: de socialecontroletriggers draaien als de ingelogde gebruiker.

CREATE OR REPLACE FUNCTION private.f1_role(o uuid, r text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$select private.f1_human(o) and ((r='governance_editor' and private.f1_chair(o)) or (r in('publication_editor','publication_reviewer') and private.besc_admin(o,auth.uid())) or exists(select 1 from public.workflow_assignments where organization_id=o and user_id=auth.uid() and role=r and revoked_at is null))$function$;

CREATE OR REPLACE FUNCTION private.guard_social_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare source public.social_posts; snapshot jsonb;
begin
  if tg_op='UPDATE' and old.entity_type='social' and new.entity_type<>'social' then
    raise exception 'social_review_immutable';
  end if;
  if new.entity_type<>'social' then return new; end if;
  select * into source from public.social_posts
    where organization_id=new.organization_id and id=new.entity_id for update;
  if not found or source.deleted_at is not null or source.status='archived' then
    raise exception 'social_review_source_unavailable';
  end if;
  snapshot := private.social_review_snapshot(new.organization_id,new.entity_id);
  if tg_op='INSERT' then
    if not private.is_org_manager(new.organization_id) or new.requested_by is distinct from auth.uid()
      or new.status<>'pending' or new.decided_by is not null or new.decided_at is not null
      or new.decision_note is not null then raise exception 'social_review_submit_denied'; end if;
    new.source_snapshot := snapshot;
    new.title := source.title;
    new.module := 'social';
    new.source_href := '/app/social/' || source.id;
    new.requested_at := greatest(clock_timestamp(),coalesce((
      select max(a.requested_at)+interval '1 microsecond' from public.approval_requests a
      where a.organization_id=new.organization_id and a.entity_type='social' and a.entity_id=new.entity_id
    ),'-infinity'::timestamptz));
    new.updated_at := new.requested_at;
  else
    if old.entity_type<>'social' or old.status<>'pending'
      or (to_jsonb(new)-array['status','decided_by','decision_note','decided_at','updated_at'])
        is distinct from (to_jsonb(old)-array['status','decided_by','decision_note','decided_at','updated_at']) then
      raise exception 'social_review_immutable';
    end if;
    if not private.can_review_approval(new.organization_id,'social')
      or (auth.uid() is not distinct from old.requested_by and not private.besc_admin(new.organization_id,auth.uid()))
      or new.decided_by is distinct from auth.uid()
      or new.status not in ('approved','changes_requested','rejected') then
      raise exception 'social_review_decision_denied';
    end if;
    if snapshot is distinct from old.source_snapshot then raise exception 'social_review_source_changed'; end if;
    if new.status<>'approved' and nullif(btrim(new.decision_note),'') is null then
      raise exception 'social_review_note_required';
    end if;
    new.decided_at := clock_timestamp();
    new.updated_at := new.decided_at;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.guard_social_review_source()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare changed boolean; snapshot jsonb; importing boolean;
begin
  if tg_op='DELETE' then
    if exists(select 1 from public.approval_requests where entity_type='social' and entity_id=old.id
      and organization_id=old.organization_id and status='pending') then raise exception 'social_review_pending'; end if;
    return old;
  end if;
  importing := tg_op='INSERT' and current_user='postgres' and new.import_ref is not null
    and coalesce(current_setting('besc.social_history_import',true),'')='on';
  if importing then
    new.review_version := 0; new.imported_at := coalesce(new.imported_at, clock_timestamp());
    return new;
  end if;
  if tg_op='INSERT' and (new.import_ref is not null or new.imported_at is not null) then raise exception 'social_import_only_via_import'; end if;
  changed := tg_op='INSERT';
  if tg_op='INSERT' then new.review_version := 0; end if;
  if tg_op='UPDATE' then
    if new.id<>old.id or new.organization_id<>old.organization_id then raise exception 'social_review_identity_immutable'; end if;
    if new.import_ref is distinct from old.import_ref or new.imported_at is distinct from old.imported_at then raise exception 'social_import_ref_immutable'; end if;
    changed := (to_jsonb(new)-array['status','updated_at','review_version']) is distinct from (to_jsonb(old)-array['status','updated_at','review_version']);
    if new.review_version<>old.review_version then
      -- Only the nested variant trigger may explicitly advance the version.
      if pg_trigger_depth()<>2 or new.review_version<>old.review_version+1 or changed then
        raise exception 'social_review_version_immutable';
      end if;
      changed := true;
    end if;
    if changed then new.review_version := old.review_version+1; end if;
    if exists(select 1 from public.approval_requests where entity_type='social' and entity_id=old.id
      and organization_id=old.organization_id and status='pending')
      and (changed or new.status<>'review') then raise exception 'social_review_pending'; end if;
    -- A formerly approved version is historical after an edit.
    if changed and old.status in ('approved','scheduled','published') then new.status := 'review'; end if;
  end if;
  -- Ongewijzigde geïmporteerde historiek blijft gepubliceerd zonder goedkeuringsdossier.
  if tg_op='UPDATE' and new.imported_at is not null and not changed and new.status=old.status then return new; end if;
  if new.status in ('approved','scheduled','published') then
    snapshot := private.social_review_snapshot(new.organization_id,new.id);
    if changed or not exists(select 1 from public.approval_requests a where a.entity_type='social'
      and a.entity_id=new.id and a.organization_id=new.organization_id and a.status='approved'
      and a.source_snapshot=snapshot and a.decided_by is not null and (a.decided_by<>a.requested_by or private.besc_admin(a.organization_id,a.decided_by))
      and not exists(select 1 from public.approval_requests newer where newer.entity_type='social'
        and newer.entity_id=a.entity_id and newer.organization_id=a.organization_id and newer.requested_at>a.requested_at)) then
      raise exception 'social_review_approval_required';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.ig_publication_current(j private.ig_publications)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select private.cy_session(j.organization_id,j.requested_by,j.session_id)
 and exists(select 1 from public.organization_members m where m.organization_id=j.organization_id and m.user_id=j.requested_by and m.status='active' and m.role in('admin','board'))
 and exists(select 1 from public.social_posts s where s.id=j.post_id and s.organization_id=j.organization_id and s.deleted_at is null and s.status in('approved','scheduled')
  and private.social_review_snapshot(j.organization_id,j.post_id)=j.snapshot)
 and exists(select 1 from public.approval_requests a where a.id=j.approval_id and a.organization_id=j.organization_id and a.status='approved' and a.source_snapshot=j.snapshot
  and a.decided_by is not null and (a.decided_by<>a.requested_by or private.besc_admin(a.organization_id,a.decided_by)) and not exists(select 1 from public.approval_requests n where n.organization_id=a.organization_id and n.entity_type='social' and n.entity_id=a.entity_id and n.requested_at>a.requested_at))
 and exists(select 1 from public.social_accounts a where a.id=j.account_id and a.organization_id=j.organization_id and a.deleted_at is null and a.status='connected' and a.platform='instagram'
  and a.external_account_id=j.external_account_id and jsonb_build_object('name',a.account_name,'external_id',a.external_account_id)=j.snapshot#>'{post,instagram_target}'
  and a.granted_scopes @> array['instagram_basic','instagram_content_publish','pages_read_engagement']::text[])
$function$;

CREATE OR REPLACE FUNCTION private.ig_publication_owner(o uuid, p uuid, action text, job uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.social_posts; a public.approval_requests; account public.social_accounts; row private.ig_publications;
 snapshot jsonb; text_value text; session uuid;
begin
 session := nullif(auth.jwt()->>'session_id','')::uuid;
 if not private.cy_session(o,auth.uid(),session) or not private.is_org_manager(o) then raise exception 'instagram_access_denied'; end if;
 select * into s from public.social_posts where id=p and organization_id=o and deleted_at is null for update;
 if not found then raise exception 'instagram_source_unavailable'; end if;
 if action='list' then
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at,x.id) from (
   select j.id,j.state,j.scheduled_at,j.created_at,j.container_id,j.media_id,j.permalink,j.published_at,j.reason,
    (select coalesce(jsonb_agg(jsonb_build_object('operation',e.operation,'created_at',e.created_at) order by e.created_at,e.id),'[]'::jsonb) from private.ig_publication_events e where e.job_id=j.id) events
   from private.ig_publications j where j.post_id=p and j.organization_id=o) x),'[]'::jsonb);
 end if;
 if action='cancel' then
  select * into row from private.ig_publications where id=job and post_id=p and organization_id=o for update;
  if not found or row.state<>'scheduled' then raise exception 'instagram_cannot_cancel'; end if;
  update private.ig_publications set state='cancelled',reason='cancelled_by_manager' where id=row.id;
  insert into private.ig_publication_events(job_id,operation,actor_id) values(row.id,'cancelled',auth.uid());
  return jsonb_build_object('id',row.id,'state','cancelled');
 end if;
 if action<>'queue' then raise exception 'instagram_operation_denied'; end if;
 if s.platform is distinct from 'Instagram' or s.bundle_kind<>'single' or s.post_type<>'publication'
  or s.status not in('approved','scheduled') or s.scheduled_at is null or s.instagram_image_url is null or s.instagram_image_sha256 is null
  or exists(select 1 from public.social_post_variants where social_post_id=p) then raise exception 'instagram_image_post_required'; end if;
 snapshot := private.social_review_snapshot(o,p);
 select * into a from public.approval_requests where organization_id=o and entity_type='social' and entity_id=p order by requested_at desc,id desc limit 1;
 if not found or a.status<>'approved' or a.source_snapshot is distinct from snapshot or a.decided_by is null or (a.decided_by=a.requested_by and not private.besc_admin(a.organization_id,a.decided_by)) then raise exception 'instagram_approval_required'; end if;
 select * into account from public.social_accounts where id=s.instagram_account_id and organization_id=o and deleted_at is null for share;
 if not found or account.platform<>'instagram' or account.status<>'connected' or account.external_account_id !~ '^[0-9]+$'
  or not(account.granted_scopes @> array['instagram_basic','instagram_content_publish','pages_read_engagement']::text[]) then raise exception 'instagram_publish_permission_required'; end if;
 if s.instagram_target is distinct from jsonb_build_object('name',account.account_name,'external_id',account.external_account_id) then raise exception 'instagram_target_changed'; end if;
 text_value := concat_ws(E'\n\n',nullif(btrim(s.copy),''),nullif(btrim(s.hashtags),''),nullif(btrim(s.call_to_action),''));
 if char_length(text_value) not between 1 and 2200 then raise exception 'instagram_caption_invalid'; end if;
 select * into row from private.ig_publications where post_id=p and approval_id=a.id;
 if found then return jsonb_build_object('id',row.id,'state',row.state); end if;
 insert into private.ig_publications(organization_id,post_id,account_id,approval_id,requested_by,session_id,snapshot,caption,image_url,image_sha256,external_account_id,scheduled_at)
 values(o,p,account.id,a.id,auth.uid(),session,snapshot,text_value,s.instagram_image_url,s.instagram_image_sha256,account.external_account_id,s.scheduled_at) returning * into row;
 insert into private.ig_publication_events(job_id,operation,actor_id) values(row.id,'queued',auth.uid());
 return jsonb_build_object('id',row.id,'state',row.state);
end $function$;

CREATE OR REPLACE FUNCTION private.crm_review_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j private.crm_outbox;c private.crm_connections;s uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
begin
 select * into j from private.crm_outbox where approval_id=old.id;
 if not found then return new;end if;
 select * into c from private.crm_connections where id=j.connection_id;
 perform pg_advisory_xact_lock(hashtextextended('crm:'||c.id::text,0));
 if j.state='cancelled' and old.status='pending' and new.status='rejected' and new.decision_note='Ingetrokken door opsteller' and new.decided_by=auth.uid() and j.requested_by=auth.uid() and private.crm_access(c.id,auth.uid(),s,'write') then return new;end if;
 if old.status<>'pending' or j.state<>'review' or (to_jsonb(new)-array['status','decided_by','decision_note','decided_at','updated_at']) is distinct from(to_jsonb(old)-array['status','decided_by','decision_note','decided_at','updated_at'])
 or new.status not in('approved','rejected','changes_requested') or new.decided_by is distinct from auth.uid() or (j.requested_by=auth.uid() and not private.besc_admin(c.organization_id,auth.uid()))
 or not private.crm_access(c.id,auth.uid(),s,'approve') or not private.can_review_approval(c.organization_id,'email')
 or j.snapshot is distinct from private.crm_email_snapshot(j.email_id,c.id,j.reply_to) then raise exception 'crm_review_denied';end if;
 update private.crm_outbox set state=case when new.status='approved' then 'approved' else 'cancelled' end where id=j.id;
 insert into private.crm_events(connection_id,object_id,operation,actor_id)values(c.id,j.id,new.status,auth.uid());
 return new;
end $function$;

CREATE OR REPLACE FUNCTION private.crm_server(action text, object_id uuid, d jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c private.crm_connections;r private.crm_runs;j private.crm_outbox;v jsonb;old_payload jsonb;page_digest text;current_revision bigint;
begin
 if jsonb_typeof(d) is distinct from 'object' or pg_column_size(d)>2000000 then raise exception 'crm_invalid_page';end if;
 if action like 'run_%' then
  select * into r from private.crm_runs where id=object_id;
  if not found then raise exception 'crm_unavailable';end if;
  select * into c from private.crm_connections where id=r.connection_id;
  perform pg_advisory_xact_lock(hashtextextended('crm:'||c.id::text,0));
  select * into r from private.crm_runs where id=object_id for update;
  if not private.crm_access(c.id,r.requested_by,r.session_id,'write') then raise exception 'crm_access_denied';end if;
  if action='run_read' then return jsonb_build_object('run',to_jsonb(r)-'session_id','connection',to_jsonb(c));end if;
  if action='run_attention' then update private.crm_runs set state='attention',revision=revision+1 where id=r.id and state='ready' and revision=(d->>'revision')::bigint;return jsonb_build_object('ok',found);end if;
  if action<>'run_commit' or jsonb_typeof(d->'items') is distinct from 'array' or jsonb_array_length(d->'items')>50 then raise exception 'crm_invalid_page';end if;
  page_digest:=md5(d::text);
  if exists(select 1 from private.crm_receipts where run_id=r.id and revision=(d->>'revision')::bigint and crm_receipts.digest=page_digest) then return jsonb_build_object('state',r.state,'revision',r.revision,'replayed',true);end if;
  if r.state<>'ready' or r.revision is distinct from(d->>'revision')::bigint or r.pages>=(case when c.kind='contacts' then(r.selection->>'max_pages')::integer else 5 end) then raise exception 'crm_revision_conflict' using errcode='40001';end if;
  for v in select value from jsonb_array_elements(d->'items')loop
   if jsonb_typeof(v) is distinct from 'object' or nullif(v->>'external_id','') is null or length(v->>'external_id')>256 or (c.kind='gmail' and (v->>'thread_id' is null or v->>'thread_id' not in(select jsonb_array_elements_text(r.selection->'thread_ids')))) then raise exception 'crm_invalid_item';end if;
   select payload into old_payload from private.crm_incoming where connection_id=c.id and external_id=v->>'external_id';
   if found and old_payload is distinct from v and c.kind='gmail' then
    if (old_payload-array['body','format','has_attachments']) is distinct from(v-array['body','format','has_attachments']) then raise exception 'crm_message_conflict';end if;
    if old_payload->>'format'='full' and v->>'format'='metadata' then v:=old_payload;
    elsif old_payload->>'format'='metadata' and v->>'format'='full' then null;
    else raise exception 'crm_message_conflict';end if;
   end if;
   insert into private.crm_incoming(connection_id,external_id,payload)values(c.id,v->>'external_id',v)
   on conflict(connection_id,external_id)do update set payload=excluded.payload,revision=crm_incoming.revision+1 where crm_incoming.payload is distinct from excluded.payload;
  end loop;
  insert into private.crm_receipts values(r.id,r.revision,page_digest);
  update private.crm_runs set revision=revision+1,pages=pages+1,page_token=nullif(d->>'next_page',''),finish_token=case when nullif(d->>'next_page','') is null then d->>'finish_token' else finish_token end,
   state=case when nullif(d->>'next_page','') is null then 'done' when c.kind='contacts' and pages+1>=(r.selection->>'max_pages')::integer then 'attention' else 'ready' end where id=r.id returning revision into current_revision;
  insert into private.crm_events(connection_id,object_id,operation)values(c.id,r.id,'page_committed');return jsonb_build_object('revision',current_revision);
 end if;
 select * into j from private.crm_outbox where id=object_id;
 if not found then raise exception 'crm_unavailable';end if;
 select * into c from private.crm_connections where id=j.connection_id;
 perform pg_advisory_xact_lock(hashtextextended('crm:'||c.id::text,0));
 select * into j from private.crm_outbox where id=object_id for update;
 if action='mail_status' then return jsonb_build_object('state',j.state,'receipt',j.receipt);end if;
 if not private.crm_access(c.id,j.requested_by,j.session_id,'write') then raise exception 'crm_access_denied';end if;
 if action='mail_read' then return jsonb_build_object('job',to_jsonb(j)-array['nonce','session_id'],'connection',to_jsonb(c));end if;
 if action='mail_claim' then
  if j.state<>'approved' then return jsonb_build_object('state',j.state);end if;
  if j.snapshot is distinct from private.crm_email_snapshot(j.email_id,c.id,j.reply_to) or not exists(select 1 from public.approval_requests a where a.id=j.approval_id and a.status='approved' and (a.decided_by<>j.requested_by or private.besc_admin(a.organization_id,a.decided_by))) then
   update private.crm_outbox set state='blocked' where id=j.id;return jsonb_build_object('state','blocked');end if;
  update private.crm_outbox set state='claimed',nonce=gen_random_uuid() where id=j.id returning * into j;
  insert into private.crm_events(connection_id,object_id,operation)values(c.id,j.id,'claimed');return jsonb_build_object('state',j.state,'nonce',j.nonce);
 end if;
 if j.nonce is null or j.nonce is distinct from nullif(d->>'nonce','')::uuid then raise exception 'crm_claim_required';end if;
 if action='mail_block' and j.state='claimed' then update private.crm_outbox set state='blocked' where id=j.id;
 elsif action='mail_dispatch' and j.state='claimed' then
  if j.snapshot is distinct from private.crm_email_snapshot(j.email_id,c.id,j.reply_to) then raise exception 'crm_source_changed';end if;
  update private.crm_outbox set state='dispatched' where id=j.id;
 elsif action='mail_uncertain' and j.state in('claimed','dispatched') then update private.crm_outbox set state='uncertain' where id=j.id;
 elsif action='mail_complete' and j.state='dispatched' and d->'receipt'->>'id' ~ '^[A-Za-z0-9_-]+$' and d->'receipt'->>'thread_id' ~ '^[A-Za-z0-9_-]+$' then
  update private.crm_outbox set state='confirmed',receipt=d->'receipt' where id=j.id;
  update public.email_communications set status='sent',gmail_message_id=d->'receipt'->>'id',gmail_thread_id=d->'receipt'->>'thread_id',sent_by=j.requested_by,sent_at=clock_timestamp() where id=j.email_id;
  if not found then raise exception 'crm_source_unavailable';end if;
 else raise exception 'crm_transition_denied';end if;
 insert into private.crm_events(connection_id,object_id,operation)values(c.id,j.id,action);return jsonb_build_object('state',(select state from private.crm_outbox where id=j.id));
end $function$;

CREATE OR REPLACE FUNCTION public.f3_workflow(p_organization_id uuid, p_campaign_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid:=p_organization_id;c uuid:=p_campaign_id;op text:=p_operation;d jsonb:=p_data;
 result jsonb;answer uuid;prior private.campaign_receipts;measurement private.campaign_measurements;post private.campaign_contributions;pol private.campaign_policies;fields text[];allowed text[];
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'f3_isolation_required';end if;
 -- Row locks serialize this mutation with revocation without modifying Auth tables or triggers.
 perform 1 from auth.users where id=auth.uid() for share;
 perform 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id' for share;
 perform private.f1_lock();
 if not private.f2_account(o) or p_request_id is null or c is null or jsonb_typeof(d)<>'object' or pg_column_size(d)>24000 then raise exception 'f3_not_available' using errcode='42501';end if;
 -- Explicit operation key lists also protect direct RPC callers.
 allowed:=case op
 when 'campaign.open' then array['document_id'] when 'source.assign' then array['participant_id','account_id','document_id','daily_limit'] when 'source.revoke' then array['id'] when 'pilot.open' then array[]::text[] when 'pilot.close' then array[]::text[] when 'report.capture' then array[]::text[]
 when 'access.assign' then array['user_id','role','valid_until'] when 'access.revoke' then array['id']
 when 'policy.set' then array['version','body','retention','fields','document_id']
 when 'participant.select' then array['person_id','policy_id','expires_at']
 when 'participant.accept' then array['id','accepted'] when 'participant.withdraw' then array['id']
 when 'post.submit' then array['participant_id','external_id','platform']
 when 'post.review' then array['id','expected_revision','decision','availability','reason']
 when 'measurement.record' then array['contribution_id','expected_revision','metric','definition','semantics','period_start','period_end','measured_at','value','quality','source_kind','source_reference','source_document_id','source_key']
 else null end;
 if allowed is null or exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) then raise exception 'f3_invalid_input';end if;
 if op='campaign.open' then
  if not private.f1_chair(o) or not private.f1_document_visible(o,(d->>'document_id')::uuid) or not exists(select 1 from public.campaigns where organization_id=o and id=c and deleted_at is null and title not like 'TESTFIXTURE%') then raise exception 'f3_campaign_approval_required' using errcode='42501';end if;
 elsif op='pilot.open' then
  if not private.f1_chair(o) or not exists(select 1 from public.campaigns where organization_id=o and id=c and deleted_at is null and title like 'TESTFIXTURE%') then raise exception 'f3_synthetic_chair_required' using errcode='42501';end if;
 else
  if not private.f3_active(o,c) then raise exception 'f3_not_available' using errcode='42501';end if;
 end if;
 -- Authorization is checked before receipts; a revoked actor cannot replay a write.
 if op in('access.assign','access.revoke','policy.set','pilot.close','source.assign','source.revoke') and not private.f1_chair(o) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 if op in('participant.select','measurement.record') and not private.f3_role(o,c,array['editor']) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 if op='post.review' and not private.f3_role(o,c,array['reviewer']) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 if op='report.capture' and not private.f3_role(o,c,array['editor','reviewer','reader']) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 if op in('participant.accept','participant.withdraw') and not private.f3_own(o,c,(d->>'id')::uuid) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 if op='post.submit' and not(private.f3_own(o,c,(d->>'participant_id')::uuid) or private.f3_role(o,c,array['editor'])) then raise exception 'f3_not_authorized' using errcode='42501';end if;
 select * into prior from private.campaign_receipts where organization_id=o and actor=auth.uid() and request_id=p_request_id;
 if found then
  if prior.campaign_id<>c or prior.operation<>op or prior.payload<>d then raise exception 'f3_request_conflict' using errcode='40001';end if;
  return prior.result;
 end if;
 if op='report.capture' then
  insert into private.campaign_report_revisions(organization_id,campaign_id,snapshot,created_by) values(o,c,public.f3_campaign_state(o,c),auth.uid()) returning id into answer;
 elsif op='campaign.open' then
  insert into private.campaign_pilots(campaign_id,organization_id,synthetic,created_by,opening_document_id) values(c,o,false,auth.uid(),(d->>'document_id')::uuid);answer:=c;
 elsif op='pilot.open' then
  insert into private.campaign_pilots(campaign_id,organization_id,created_by) values(c,o,auth.uid());answer:=c;
 elsif op='pilot.close' then
  update private.campaign_pilots set closed_at=clock_timestamp() where campaign_id=c;update private.campaign_access set revoked_at=clock_timestamp() where campaign_id=c and revoked_at is null;answer:=c;
 elsif op='source.assign' then
  if not exists(select 1 from private.campaign_pilots where campaign_id=c and organization_id=o and not synthetic) then raise exception 'f3_real_campaign_required';end if;
  if not private.f3_participant_valid(o,c,(d->>'participant_id')::uuid) or not private.f1_document_visible(o,(d->>'document_id')::uuid) or (d->>'daily_limit')::int not between 1 and 100 then raise exception 'f3_source_binding_required';end if;
  if not exists(select 1 from public.social_accounts a join private.campaign_participants p on p.id=(d->>'participant_id')::uuid and p.organization_id=a.organization_id and p.campaign_id=c join auth.identities i on i.user_id=p.account_user_id and i.provider='twitch'
    where a.id=(d->>'account_id')::uuid and a.organization_id=o and a.platform='twitch' and a.status='connected' and a.deleted_at is null and a.external_account_id~'^[1-9][0-9]{0,19}$'
    and i.identity_data->>'sub'=a.external_account_id and (i.identity_data->>'provider_id' is null or i.identity_data->>'provider_id'=a.external_account_id)) then raise exception 'f3_source_owner_required';end if;
  insert into private.campaign_sources(organization_id,campaign_id,participant_id,account_id,broadcaster_id,document_id,daily_limit,created_by)
  select o,c,(d->>'participant_id')::uuid,a.id,a.external_account_id,(d->>'document_id')::uuid,(d->>'daily_limit')::int,auth.uid() from public.social_accounts a where a.id=(d->>'account_id')::uuid returning id into answer;
 elsif op='source.revoke' then
  update private.campaign_sources set revoked_at=clock_timestamp() where organization_id=o and campaign_id=c and id=(d->>'id')::uuid returning id into answer;
 elsif op='access.assign' then
  if not exists(select 1 from public.organization_members where organization_id=o and user_id=(d->>'user_id')::uuid and status='active') or (d->>'valid_until')::timestamptz<=clock_timestamp() or (d->>'valid_until')::timestamptz>clock_timestamp()+interval '7 days' then raise exception 'f3_invalid_access';end if;
  insert into private.campaign_access(organization_id,campaign_id,user_id,role,valid_until,created_by) values(o,c,(d->>'user_id')::uuid,d->>'role',(d->>'valid_until')::timestamptz,auth.uid()) returning id into answer;
 elsif op='access.revoke' then
  update private.campaign_access set revoked_at=clock_timestamp() where organization_id=o and campaign_id=c and id=(d->>'id')::uuid returning id into answer;
 elsif op='policy.set' then
  if not private.f1_document_visible(o,(d->>'document_id')::uuid) then raise exception 'f3_evidence_required';end if;
  select array_agg(v) into fields from jsonb_array_elements_text(d->'fields') v;
  if fields is null or not(fields<@array['post_url','views','likes','comments','reach','impressions','engagements','shares','current_viewers']) or not('post_url'=any(fields)) then raise exception 'f3_invalid_scope';end if;
  if (d->>'version')::integer<=coalesce((select max(version) from private.campaign_policies where campaign_id=c),0) then raise exception 'f3_revision_conflict' using errcode='40001';end if;
  update private.campaign_policies set withdrawn_at=clock_timestamp() where campaign_id=c and withdrawn_at is null;
  insert into private.campaign_policies(organization_id,campaign_id,version,body,retention,fields,document_id,created_by) values(o,c,(d->>'version')::integer,d->>'body',d->>'retention',fields,(d->>'document_id')::uuid,auth.uid()) returning id into answer;
 elsif op='participant.select' then
  if not exists(select 1 from public.community_people where organization_id=o and id=(d->>'person_id')::uuid and deleted_at is null and account_user_id is not null) or not exists(select 1 from private.campaign_policies where organization_id=o and campaign_id=c and id=(d->>'policy_id')::uuid and withdrawn_at is null) or (d->>'expires_at')::timestamptz<=clock_timestamp() or (d->>'expires_at')::timestamptz>clock_timestamp()+interval '7 days' then raise exception 'f3_not_available';end if;
  insert into private.campaign_participants(organization_id,campaign_id,person_id,account_user_id,policy_id,expires_at,created_by) values(o,c,(d->>'person_id')::uuid,(select account_user_id from public.community_people where organization_id=o and id=(d->>'person_id')::uuid),(d->>'policy_id')::uuid,(d->>'expires_at')::timestamptz,auth.uid()) returning id into answer;
 elsif op='participant.accept' then
  if d->>'accepted' is distinct from 'true' then raise exception 'f3_confirmation_required';end if;
  update private.campaign_participants a set accepted_at=coalesce(a.accepted_at,clock_timestamp()) where a.organization_id=o and a.campaign_id=c and a.id=(d->>'id')::uuid and a.withdrawn_at is null and a.expires_at>clock_timestamp() and exists(select 1 from private.campaign_policies where id=a.policy_id and withdrawn_at is null) returning id into answer;
 elsif op='participant.withdraw' then
  update private.campaign_participants set withdrawn_at=coalesce(withdrawn_at,clock_timestamp()) where organization_id=o and campaign_id=c and id=(d->>'id')::uuid returning id into answer;
 elsif op='post.submit' then
  if coalesce(d->>'platform','youtube') not in('youtube','twitch') then raise exception 'f3_invalid_platform';end if;
  if not private.f3_participant_valid(o,c,(d->>'participant_id')::uuid) then raise exception 'f3_consent_required';end if;
  if exists(select 1 from private.campaign_contributions x where x.organization_id=o and x.platform=coalesce(d->>'platform','youtube') and x.external_id=d->>'external_id' and x.participant_id<>(d->>'participant_id')::uuid and (select person_id from private.campaign_participants where id=x.participant_id)<>(select person_id from private.campaign_participants where id=(d->>'participant_id')::uuid)) then raise exception 'f3_creator_conflict';end if;
  select * into post from private.campaign_contributions where campaign_id=c and platform=coalesce(d->>'platform','youtube') and external_id=d->>'external_id';
  if post.id is not null then
   answer:=post.id;
   if post.participant_id<>(d->>'participant_id')::uuid then
    update private.campaign_contributions set participant_id=(d->>'participant_id')::uuid,revision=revision+1,status='candidate',availability='unknown',reviewed_by=null,review_reason=null,checked_at=null,submitted_by=auth.uid(),submitted_at=clock_timestamp() where id=post.id;
   end if;
  else
   insert into private.campaign_contributions(organization_id,campaign_id,participant_id,platform,external_id,submitted_by) values(o,c,(d->>'participant_id')::uuid,coalesce(d->>'platform','youtube'),d->>'external_id',auth.uid()) returning id into answer;
  end if;
 elsif op='post.review' then
  select * into post from private.campaign_contributions where organization_id=o and campaign_id=c and id=(d->>'id')::uuid;
  if post.id is null or (d->>'expected_revision')::integer is distinct from post.revision then raise exception 'f3_revision_conflict' using errcode='40001';end if;
  if (post.submitted_by=auth.uid() or private.f3_own(o,c,post.participant_id)) and not private.besc_admin(o,auth.uid()) then raise exception 'f3_independent_review_required' using errcode='42501';end if;
  if not private.f3_participant_valid(o,c,post.participant_id) then raise exception 'f3_consent_required';end if;
  if coalesce(length(btrim(d->>'reason')),0)<2 or d->>'decision' not in('verified','rejected') then raise exception 'f3_reason_required';end if;
  update private.campaign_contributions set revision=revision+1,status=d->>'decision',availability=d->>'availability',review_reason=left(d->>'reason',2000),reviewed_by=auth.uid(),checked_at=clock_timestamp() where id=post.id returning id into answer;
 elsif op='measurement.record' then
  if d->>'source_kind' not in('manual','export') then raise exception 'f3_server_source_required';end if;
  select * into post from private.campaign_contributions where organization_id=o and campaign_id=c and id=(d->>'contribution_id')::uuid;
  if post.id is null or post.status<>'verified' or (d->>'expected_revision')::integer is distinct from post.revision or not private.f3_participant_valid(o,c,post.participant_id) then raise exception 'f3_consent_or_revision_required';end if;
  select s.* into pol from private.campaign_participants a join private.campaign_policies s on s.id=a.policy_id where a.id=post.participant_id;
  if not(d->>'metric'=any(pol.fields)) or not private.f1_document_visible(o,(d->>'source_document_id')::uuid) then raise exception 'f3_scope_or_evidence_required';end if;
  if (d->>'measured_at')::timestamptz>clock_timestamp() then raise exception 'f3_invalid_time';end if;
  select * into measurement from private.campaign_measurements where campaign_id=c and source_key=d->>'source_key';
  if measurement.id is not null then
   if measurement.input<>d then raise exception 'f3_source_conflict' using errcode='40001';end if;
   result:=jsonb_build_object('id',measurement.id);
   insert into private.campaign_receipts values(o,c,auth.uid(),p_request_id,op,d,result,clock_timestamp());
   return result;
  end if;
  insert into private.campaign_measurements(organization_id,campaign_id,contribution_id,contribution_revision,metric,definition,unit,semantics,period_start,period_end,measured_at,value,quality,source_kind,source_reference,source_document_id,source_key,input,created_by)
  values(o,c,post.id,post.revision,d->>'metric',d->>'definition','count',d->>'semantics',(d->>'period_start')::timestamptz,(d->>'period_end')::timestamptz,(d->>'measured_at')::timestamptz,(d->>'value')::numeric,d->>'quality',d->>'source_kind',d->>'source_reference',(d->>'source_document_id')::uuid,d->>'source_key',d,auth.uid()) returning id into answer;
 end if;
 if answer is null then raise exception 'f3_not_available';end if;
 result:=jsonb_build_object('id',answer);
 insert into private.campaign_events(organization_id,campaign_id,actor,operation,entity_id) values(o,c,auth.uid(),op,answer);
 insert into private.campaign_receipts values(o,c,auth.uid(),p_request_id,op,d,result,clock_timestamp());
 return result;
end$function$;

CREATE OR REPLACE FUNCTION public.f4_content_workflow(p_site_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.publication_sites;d private.site_content_dossiers;r private.site_content_revisions;e private.site_content_entries;m private.content_migration_records;prior private.f4_receipts;op text:=p_operation;j jsonb:=p_data;allowed text[];ident uuid;v integer;h text;k text;start_at timestamptz;end_at timestamptz;answer jsonb;begin
 perform private.f4_read_gate();select * into s from public.publication_sites where id=p_site_id;if s.id is null or p_request_id is null or jsonb_typeof(j)is distinct from'object'or pg_column_size(j)>70000 then raise exception'content_not_available'using errcode='42501';end if;
 allowed:=case op when'site.configure'then array['pages_enabled','redirects_enabled','reason']when'migration.stage'then array['record']when'migration.resolve'then array['id','expected_reviews','decision','reason','proof_document_id']when'content.draft'then array['kind','dossier_id','expected_revision','payload','proof_document_id','migration_record_id']when'content.submit'then array['id','expected_hash']when'content.review'then array['id','expected_hash','decision','reason','rights_confirmed','facts_confirmed']when'content.release'then array['id','expected_hash','expected_epoch','reason','published_at','valid_until']when'content.withdraw'then array['dossier_id','reason']else null end;
 if allowed is null or not(j?&allowed)or exists(select 1 from jsonb_object_keys(j)x where not(x=any(allowed)))then raise exception'content_invalid_input';end if;
 if not private.f2_account(s.organization_id)or not(case when op='site.configure'then private.f1_chair(s.organization_id)when op in('content.review','migration.resolve')then private.f1_role(s.organization_id,'publication_reviewer')else private.f1_role(s.organization_id,'publication_editor')end)then raise exception'content_not_authorized'using errcode='42501';end if;
 if op in('content.submit','content.review','content.release')then select * into r from private.site_content_revisions where id=(j->>'id')::uuid and organization_id=s.organization_id for update;select * into d from private.site_content_dossiers where id=r.dossier_id and site_id=s.id;if d.id is null or not private.f4_content_proof_access(r)then raise exception'content_not_authorized'using errcode='42501';end if;
 elsif op='content.withdraw'then select * into d from private.site_content_dossiers where id=(j->>'dossier_id')::uuid and site_id=s.id for update;if d.id is null then raise exception'content_not_authorized'using errcode='42501';end if;
 elsif op='migration.resolve'then select * into m from private.content_migration_records where id=(j->>'id')::uuid and site_id=s.id for update;if m.id is null then raise exception'content_not_authorized'using errcode='42501';end if;end if;
 select * into prior from private.f4_receipts where site_id=s.id and actor=auth.uid()and request_id=p_request_id;if found then if prior.operation<>'content.'||op or prior.input<>j then raise exception'content_request_conflict'using errcode='40001';end if;return prior.result;end if;perform private.f4_limit(s.id,'content_write',30);
 if op='site.configure'then
  if jsonb_typeof(j->'pages_enabled')is distinct from'boolean'or jsonb_typeof(j->'redirects_enabled')is distinct from'boolean'or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception'content_invalid_input';end if;insert into private.site_content_settings values(s.id,s.organization_id,(j->>'pages_enabled')::boolean,(j->>'redirects_enabled')::boolean)on conflict(site_id)do update set pages_enabled=excluded.pages_enabled,redirects_enabled=excluded.redirects_enabled;ident:=s.id;
 elsif op='migration.stage'then
  if not private.f4_content_migration_input(j->'record')then raise exception'content_invalid_input';end if;
  select * into m from private.content_migration_records where site_id=s.id and record->>'batch_id'=j->'record'->>'batch_id'and record->>'record_id'=j->'record'->>'record_id';
  h:=encode(sha256(convert_to((j->'record')::text,'UTF8')),'hex');if m.id is not null then if m.record_hash<>h then raise exception'content_source_conflict'using errcode='40001';end if;ident:=m.id;else if(select count(*)from private.content_migration_records where site_id=s.id)>=500 then raise exception'content_capacity';end if;insert into private.content_migration_records(organization_id,site_id,record,record_hash,created_by)values(s.organization_id,s.id,j->'record',h,auth.uid())returning id into ident;end if;
 elsif op='migration.resolve'then
  if m.created_by=auth.uid()and not private.besc_admin(s.organization_id,auth.uid())then raise exception'content_independent_review_required'using errcode='42501';end if;
  if coalesce(j->>'decision','')not in('mapped','retain_reference','archive','needs_review')or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 or not private.f1_document_visible(s.organization_id,(j->>'proof_document_id')::uuid)or private.f4_partner_document(s.organization_id,(j->>'proof_document_id')::uuid)is null then raise exception'content_invalid_input';end if;
  if jsonb_typeof(j->'expected_reviews')is distinct from'number'or coalesce(j->>'expected_reviews','')!~'^(0|[1-9][0-9]*)$'or(select count(*)from private.content_migration_reviews where record_id=m.id)<>(j->>'expected_reviews')::integer then raise exception'content_review_conflict'using errcode='40001';end if;if(select count(*)from private.content_migration_reviews where record_id=m.id)>=50 then raise exception'content_history_limit';end if;insert into private.content_migration_reviews(organization_id,record_id,reviewed_by,decision,reason,proof_document_id)values(s.organization_id,m.id,auth.uid(),j->>'decision',j->>'reason',(j->>'proof_document_id')::uuid);
  update private.content_migration_records set decision=j->>'decision',review_reason=j->>'reason',proof_document_id=(j->>'proof_document_id')::uuid,reviewed_by=auth.uid(),reviewed_at=clock_timestamp()where id=m.id;ident:=m.id;
 elsif op='content.draft'then
  k:=j->>'kind';if k not in('page','redirect')or not coalesce(private.f4_content_payload(k,j->'payload'),false)or jsonb_typeof(j->'expected_revision')is distinct from'number'or coalesce(j->>'expected_revision','')!~'^(0|[1-9][0-9]*)$'then raise exception'content_invalid_input';end if;
  if j->'dossier_id'='null'::jsonb then
   if(j->>'expected_revision')::integer<>0 then raise exception'content_version_conflict'using errcode='40001';end if;
   if(select count(*)from private.site_content_dossiers where site_id=s.id)>=350 or(k='page'and(select count(*)from private.site_content_dossiers where site_id=s.id and kind='page'and left(route_key,length(j->'payload'->>'locale')+1)=(j->'payload'->>'locale')||':')>=50)then raise exception'content_capacity';end if;
   insert into private.site_content_dossiers(organization_id,site_id,kind,route_key,route_hash,created_by)values(s.organization_id,s.id,k,private.f4_content_key(k,j->'payload'),encode(sha256(convert_to(private.f4_content_key(k,j->'payload'),'UTF8')),'hex'),auth.uid())returning * into d;
  else select * into d from private.site_content_dossiers where id=(j->>'dossier_id')::uuid and site_id=s.id and kind=k for update;if d.id is null or d.route_key<>private.f4_content_key(k,j->'payload')then raise exception'content_route_conflict'using errcode='40001';end if;end if;
  select coalesce(max(revision),0)into v from private.site_content_revisions where dossier_id=d.id;if v<>(j->>'expected_revision')::integer then raise exception'content_version_conflict'using errcode='40001';end if;if(select count(*)from private.site_content_revisions where organization_id=s.organization_id)>=2000 then raise exception'content_capacity';end if;
  if j->'migration_record_id'<>'null'::jsonb and not exists(select 1 from private.content_migration_records where id=(j->>'migration_record_id')::uuid and site_id=s.id)then raise exception'content_source_required';end if;
  r.organization_id:=s.organization_id;r.dossier_id:=d.id;r.payload:=j->'payload';r.proof_document_id:=(j->>'proof_document_id')::uuid;r.proof_hash:=private.f4_partner_evidence(s.organization_id,s.id,r.proof_document_id,coalesce(r.payload->'hero','null'::jsonb));
  if not coalesce(private.f4_content_current(r),false)or not private.f4_content_proof_access(r)then raise exception'content_evidence_invalid';end if;
  insert into private.site_content_revisions(organization_id,dossier_id,revision,payload,payload_sha256,proof_document_id,proof_hash,migration_record_id,created_by)values(s.organization_id,d.id,v+1,r.payload,encode(sha256(convert_to(r.payload::text,'UTF8')),'hex'),r.proof_document_id,r.proof_hash,(j->>'migration_record_id')::uuid,auth.uid())returning id into ident;
 elsif op in('content.submit','content.review','content.release')then
  if j->>'expected_hash'is distinct from r.payload_sha256 then raise exception'content_hash_conflict'using errcode='40001';end if;ident:=r.id;
  if op='content.submit'then if(r.created_by<>auth.uid()and not private.besc_admin(s.organization_id,auth.uid()))or r.status<>'draft'or not coalesce(private.f4_content_current(r),false)then raise exception'content_source_or_version_invalid';end if;update private.site_content_revisions set status='submitted'where id=r.id;
  elsif op='content.review'then
   if r.status<>'submitted'or(r.created_by=auth.uid()and not private.besc_admin(s.organization_id,auth.uid()))then raise exception'content_independent_review_required'using errcode='42501';end if;
   if j->'rights_confirmed'is distinct from'true'::jsonb or j->'facts_confirmed'is distinct from'true'::jsonb or coalesce(j->>'decision','')not in('approved','changes_requested')or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 or(j->>'decision'='approved'and not coalesce(private.f4_content_current(r),false))then raise exception'content_evidence_invalid';end if;
   update private.site_content_revisions set status=j->>'decision',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_note=j->>'reason'where id=r.id;
  else
   if r.status<>'approved'or not coalesce(private.f4_content_current(r),false)or jsonb_typeof(j->'expected_epoch')is distinct from'number'or coalesce(j->>'expected_epoch','')!~'^(0|[1-9][0-9]*)$'or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception'content_source_or_version_invalid';end if;
   if d.kind='redirect'and not coalesce(private.f4_content_redirect_safe(s.id,r.payload),false)then raise exception'content_target_or_chain_invalid';end if;
   if d.kind='page'and exists(select 1 from private.site_content_entries x join private.site_content_dossiers y on y.id=x.dossier_id join private.site_content_revisions z on z.id=x.selected_revision_id where x.site_id=s.id and y.kind='redirect'and x.withdrawn_at is null and z.payload->>'old_path'='/'||(r.payload->>'slug'))then raise exception'content_route_conflict'using errcode='40001';end if;
   select * into e from private.site_content_entries where dossier_id=d.id for update;if coalesce(e.epoch,0)<>(j->>'expected_epoch')::bigint then raise exception'content_release_conflict'using errcode='40001';end if;
   start_at:=coalesce((j->>'published_at')::timestamptz,clock_timestamp());end_at:=(j->>'valid_until')::timestamptz;if end_at is not null and end_at<=start_at then raise exception'content_invalid_window';end if;
   if e.public_id is null then insert into private.site_content_entries(organization_id,site_id,dossier_id,selected_revision_id,published_at,valid_until)values(s.organization_id,s.id,d.id,r.id,start_at,end_at)returning public_id into ident;else update private.site_content_entries set selected_revision_id=r.id,epoch=epoch+1,published_at=start_at,valid_until=end_at,withdrawn_at=null where public_id=e.public_id;ident:=e.public_id;end if;
  end if;
 else
  if jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception'content_invalid_input';end if;update private.site_content_entries set withdrawn_at=coalesce(withdrawn_at,clock_timestamp())where dossier_id=d.id;update private.site_content_revisions set status='withdrawn'where dossier_id=d.id and status in('submitted','approved');ident:=d.id;
 end if;answer:=jsonb_build_object('id',ident);perform private.f1_audit(s.organization_id,ident,'f4.content.'||op);insert into private.f4_receipts values(s.id,auth.uid(),p_request_id,'content.'||op,j,answer);return answer;
end$function$;

CREATE OR REPLACE FUNCTION public.f4_partner_workflow(p_site_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.publication_sites;r private.partner_publication_revisions;e private.partner_publication_entries;prior private.f4_receipts;op text:=p_operation;d jsonb:=p_data;allowed text[];ids uuid[];ident uuid;p uuid;v integer;hash text;answer jsonb;start_at timestamptz;end_at timestamptz;begin
 perform private.f4_read_gate();select * into s from public.publication_sites where id=p_site_id;
 if s.id is null or p_request_id is null or d is null or jsonb_typeof(d)<>'object' or pg_column_size(d)>18000 then raise exception 'partner_not_available' using errcode='42501';end if;
 allowed:=case op when 'site.configure' then array['enabled','reason'] when 'partner.draft' then array['partner_id','expected_revision','payload','role_ids','proof_document_id'] when 'partner.submit' then array['id','expected_hash'] when 'partner.review' then array['id','expected_hash','decision','reason','rights_confirmed'] when 'partner.release' then array['id','expected_hash','expected_epoch','reason','published_at','valid_until'] when 'partner.withdraw' then array['partner_id','reason'] else null end;
 if allowed is null or not(d?&allowed) or exists(select 1 from jsonb_object_keys(d) k where not(k=any(allowed))) then raise exception 'partner_invalid_input';end if;
 if op='site.configure' then if not private.f1_chair(s.organization_id) or not private.f2_account(s.organization_id) then raise exception 'partner_not_authorized' using errcode='42501';end if;
 elsif op='partner.review' then if not private.f1_role(s.organization_id,'publication_reviewer') or not private.f2_account(s.organization_id) then raise exception 'partner_not_authorized' using errcode='42501';end if;
 else if not private.f1_role(s.organization_id,'publication_editor') or not private.f2_account(s.organization_id) or(op in('partner.draft','partner.submit') and not private.f1_role(s.organization_id,'partner_editor') and not private.besc_admin(s.organization_id,auth.uid())) then raise exception 'partner_not_authorized' using errcode='42501';end if;end if;
 if op in('partner.submit','partner.review','partner.release') then select * into r from private.partner_publication_revisions where id=(d->>'id')::uuid and site_id=s.id for update;if r.id is null or not private.f4_partner_proof_access(r) then raise exception 'partner_not_authorized' using errcode='42501';end if;end if;
 if op in('partner.draft','partner.withdraw') and not exists(select 1 from public.partners where id=(d->>'partner_id')::uuid and organization_id=s.organization_id) then raise exception 'partner_not_authorized' using errcode='42501';end if;
 select * into prior from private.f4_receipts where site_id=s.id and actor=auth.uid() and request_id=p_request_id;
 if found then if prior.operation<>'partner.'||op or prior.input<>d then raise exception 'partner_request_conflict' using errcode='40001';end if;return prior.result;end if;
 perform private.f4_limit(s.id,'partner_write',30);
 if op='site.configure' then
  if jsonb_typeof(d->'enabled') is distinct from 'boolean' or jsonb_typeof(d->'reason') is distinct from 'string' or length(btrim(d->>'reason')) not between 2 and 2000 then raise exception 'partner_invalid_input';end if;
  insert into private.partner_publication_settings values(s.id,s.organization_id,(d->>'enabled')::boolean) on conflict(site_id) do update set enabled=excluded.enabled;ident:=s.id;
 elsif op='partner.draft' then
  if not private.f4_partner_payload(d->'payload') or jsonb_typeof(d->'role_ids') is distinct from 'array' or jsonb_typeof(d->'expected_revision') is distinct from 'number' or coalesce(d->>'expected_revision','')!~'^(0|[1-9][0-9]*)$' then raise exception 'partner_invalid_input';end if;
  select array_agg(value::uuid order by value) into ids from jsonb_array_elements_text(d->'role_ids');p:=(d->>'partner_id')::uuid;select coalesce(max(revision),0) into v from private.partner_publication_revisions where site_id=s.id and partner_id=p;
  if v<>(d->>'expected_revision')::integer then raise exception 'partner_version_conflict' using errcode='40001';end if;
  if(select count(*) from private.partner_publication_revisions where site_id=s.id)>=1000 then raise exception 'partner_capacity';end if;
  r.organization_id:=s.organization_id;r.site_id:=s.id;r.partner_id:=p;r.payload:=d->'payload';r.source_hash:=private.f4_partner_source(s.organization_id,p,ids);r.role_ids:=ids;r.proof_document_id:=(d->>'proof_document_id')::uuid;r.proof_hash:=private.f4_partner_evidence(s.organization_id,s.id,r.proof_document_id,r.payload->'logo');
  if r.source_hash is null or not coalesce(private.f4_partner_current(r),false) or not coalesce(private.f4_partner_proof_access(r),false) then raise exception 'partner_source_or_proof_invalid';end if;
  hash:=encode(sha256(convert_to((d->'payload')::text,'UTF8')),'hex');
  insert into private.partner_publication_revisions(organization_id,site_id,partner_id,revision,payload,payload_sha256,source_hash,proof_hash,role_ids,proof_document_id,created_by) values(s.organization_id,s.id,p,v+1,r.payload,hash,r.source_hash,r.proof_hash,ids,r.proof_document_id,auth.uid()) returning id into ident;
 elsif op in('partner.submit','partner.review','partner.release') then
  if d->>'expected_hash' is distinct from r.payload_sha256 then raise exception 'partner_hash_conflict' using errcode='40001';end if;ident:=r.id;
  if op='partner.submit' then
   if r.status<>'draft' or (r.created_by<>auth.uid() and not private.besc_admin(s.organization_id,auth.uid())) or not coalesce(private.f4_partner_current(r),false) then raise exception 'partner_source_or_version_invalid';end if;update private.partner_publication_revisions set status='submitted' where id=r.id;
  elsif op='partner.review' then
   if r.status<>'submitted' or (r.created_by=auth.uid() and not private.besc_admin(s.organization_id,auth.uid())) then raise exception 'partner_independent_review_required' using errcode='42501';end if;
   if d->'rights_confirmed' is distinct from 'true'::jsonb or coalesce(d->>'decision','') not in('approved','changes_requested') or jsonb_typeof(d->'reason') is distinct from 'string' or length(btrim(d->>'reason')) not between 2 and 2000 then raise exception 'partner_invalid_input';end if;
   if d->>'decision'='approved' and not coalesce(private.f4_partner_current(r),false) then raise exception 'partner_source_invalid';end if;
   update private.partner_publication_revisions set status=d->>'decision',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_note=d->>'reason' where id=r.id;
  else
   if r.status<>'approved' or not coalesce(private.f4_partner_current(r),false) or jsonb_typeof(d->'expected_epoch') is distinct from 'number' or coalesce(d->>'expected_epoch','')!~'^(0|[1-9][0-9]*)$' or jsonb_typeof(d->'reason') is distinct from 'string' or length(btrim(d->>'reason')) not between 2 and 2000 then raise exception 'partner_source_or_version_invalid';end if;
   select * into e from private.partner_publication_entries where site_id=s.id and partner_id=r.partner_id and locale=r.payload->>'locale' for update;
   if coalesce(e.epoch,0)<>(d->>'expected_epoch')::bigint or(e.public_id is not null and e.slug<>r.payload->>'slug') then raise exception 'partner_release_conflict' using errcode='40001';end if;
   start_at:=coalesce((d->>'published_at')::timestamptz,clock_timestamp());end_at:=(d->>'valid_until')::timestamptz;if end_at is not null and end_at<=start_at then raise exception 'partner_invalid_window';end if;
   if e.public_id is null then insert into private.partner_publication_entries(organization_id,site_id,partner_id,selected_revision_id,locale,slug,published_at,valid_until) values(s.organization_id,s.id,r.partner_id,r.id,r.payload->>'locale',r.payload->>'slug',start_at,end_at) returning public_id into ident;
   else update private.partner_publication_entries set selected_revision_id=r.id,epoch=epoch+1,published_at=start_at,valid_until=end_at,withdrawn_at=null where public_id=e.public_id;ident:=e.public_id;end if;
  end if;
 else
  if jsonb_typeof(d->'reason') is distinct from 'string' or length(btrim(d->>'reason')) not between 2 and 2000 then raise exception 'partner_invalid_input';end if;p:=(d->>'partner_id')::uuid;
  update private.partner_publication_entries set withdrawn_at=coalesce(withdrawn_at,clock_timestamp()) where site_id=s.id and partner_id=p;
  update private.partner_publication_revisions set status='withdrawn' where site_id=s.id and partner_id=p and status in('submitted','approved');ident:=p;
 end if;
 answer:=jsonb_build_object('id',ident);perform private.f1_audit(s.organization_id,ident,'f4.partner.'||op);insert into private.f4_receipts values(s.id,auth.uid(),p_request_id,'partner.'||op,d,answer);return answer;
end$function$;

CREATE OR REPLACE FUNCTION public.f4_vacancy_workflow(p_site_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.publication_sites;d private.vacancy_dossiers;r private.vacancy_revisions;e private.vacancy_entries;f private.intake_forms;prior private.f4_receipts;op text:=p_operation;j jsonb:=p_data;allowed text[];ident uuid;v integer;h text;start_at timestamptz;end_at timestamptz;answer jsonb;begin
 perform private.f4_read_gate();select * into s from public.publication_sites where id=p_site_id;
 if s.id is null or p_request_id is null or j is null or jsonb_typeof(j)<>'object' or pg_column_size(j)>23000 then raise exception 'vacancy_not_available' using errcode='42501';end if;
 allowed:=case op when 'site.configure' then array['enabled','reason'] when 'vacancy.draft' then array['dossier_id','form_id','expected_revision','payload','proof_document_id'] when 'vacancy.submit' then array['id','expected_hash'] when 'vacancy.review' then array['id','expected_hash','decision','reason','rights_confirmed'] when 'vacancy.release' then array['id','expected_hash','expected_epoch','reason','published_at','valid_until'] when 'vacancy.close' then array['dossier_id','reason'] else null end;
 if allowed is null or not(j?&allowed) or exists(select 1 from jsonb_object_keys(j) k where not(k=any(allowed))) then raise exception 'vacancy_invalid_input';end if;
 if not private.f2_account(s.organization_id) or not(case when op='site.configure' then private.f1_chair(s.organization_id) when op='vacancy.review' then private.f1_role(s.organization_id,'publication_reviewer') else private.f1_role(s.organization_id,'publication_editor')end) then raise exception 'vacancy_not_authorized' using errcode='42501';end if;
 if op in('vacancy.submit','vacancy.review','vacancy.release') then
  select * into r from private.vacancy_revisions where id=(j->>'id')::uuid and organization_id=s.organization_id for update;select * into d from private.vacancy_dossiers where id=r.dossier_id and site_id=s.id;
  if d.id is null or not private.f1_document_visible(s.organization_id,r.proof_document_id) then raise exception 'vacancy_not_authorized' using errcode='42501';end if;
 elsif op='vacancy.close' then select * into d from private.vacancy_dossiers where id=(j->>'dossier_id')::uuid and site_id=s.id for update;if d.id is null then raise exception 'vacancy_not_authorized' using errcode='42501';end if;end if;
 select * into prior from private.f4_receipts where site_id=s.id and actor=auth.uid() and request_id=p_request_id;if found then if prior.operation<>'vacancy.'||op or prior.input<>j then raise exception 'vacancy_request_conflict' using errcode='40001';end if;return prior.result;end if;perform private.f4_limit(s.id,'vacancy_write',30);
 if op='site.configure' then
  if jsonb_typeof(j->'enabled') is distinct from 'boolean' or jsonb_typeof(j->'reason') is distinct from 'string' or length(btrim(j->>'reason')) not between 2 and 2000 then raise exception 'vacancy_invalid_input';end if;insert into private.vacancy_settings values(s.id,s.organization_id,(j->>'enabled')::boolean)on conflict(site_id)do update set enabled=excluded.enabled;ident:=s.id;
 elsif op='vacancy.draft' then
  if jsonb_typeof(j->'expected_revision') is distinct from 'number' or coalesce(j->>'expected_revision','')!~'^(0|[1-9][0-9]*)$' or not private.f4_vacancy_payload(j->'payload') then raise exception 'vacancy_invalid_input';end if;
  select * into f from private.intake_forms where id=(j->>'form_id')::uuid and site_id=s.id and category='volunteer_application';if f.id is null or not private.f1_document_visible(s.organization_id,f.policy_document_id) then raise exception 'vacancy_form_required';end if;
  if j->'dossier_id'='null'::jsonb then
   if(j->>'expected_revision')::integer<>0 then raise exception 'vacancy_version_conflict' using errcode='40001';end if;
   if(select count(*) from private.vacancy_dossiers where site_id=s.id)>=200 then raise exception 'vacancy_capacity';end if;
   insert into private.vacancy_dossiers(organization_id,site_id,form_id,created_by)values(s.organization_id,s.id,f.id,auth.uid())returning * into d;
  else select * into d from private.vacancy_dossiers where id=(j->>'dossier_id')::uuid and site_id=s.id and form_id=f.id and closed_at is null for update;if d.id is null then raise exception 'vacancy_not_authorized' using errcode='42501';end if;end if;
  select coalesce(max(revision),0) into v from private.vacancy_revisions where dossier_id=d.id;if v<>(j->>'expected_revision')::integer then raise exception 'vacancy_version_conflict' using errcode='40001';end if;
  if(select count(*)from private.vacancy_revisions where organization_id=s.organization_id)>=1000 then raise exception 'vacancy_capacity';end if;
  r.organization_id:=s.organization_id;r.dossier_id:=d.id;r.payload:=j->'payload';r.proof_document_id:=(j->>'proof_document_id')::uuid;r.evidence_hash:=private.f4_vacancy_evidence(s.organization_id,r.proof_document_id,f.id);
  if r.evidence_hash is null or not coalesce(private.f4_vacancy_current(r),false) or not private.f1_document_visible(s.organization_id,r.proof_document_id) then raise exception 'vacancy_evidence_invalid';end if;
  h:=encode(sha256(convert_to(r.payload::text,'UTF8')),'hex');insert into private.vacancy_revisions(organization_id,dossier_id,revision,payload,payload_sha256,proof_document_id,evidence_hash,created_by)values(s.organization_id,d.id,v+1,r.payload,h,r.proof_document_id,r.evidence_hash,auth.uid())returning id into ident;
 elsif op in('vacancy.submit','vacancy.review','vacancy.release') then
  if j->>'expected_hash' is distinct from r.payload_sha256 then raise exception 'vacancy_hash_conflict' using errcode='40001';end if;select * into f from private.intake_forms where id=d.form_id;if not private.f1_document_visible(s.organization_id,f.policy_document_id) then raise exception 'vacancy_not_authorized' using errcode='42501';end if;ident:=r.id;
  if op='vacancy.submit' then if(r.created_by<>auth.uid()and not private.besc_admin(s.organization_id,auth.uid()))or r.status<>'draft'or not coalesce(private.f4_vacancy_current(r),false)then raise exception 'vacancy_source_or_version_invalid';end if;update private.vacancy_revisions set status='submitted'where id=r.id;
  elsif op='vacancy.review' then
   if r.status<>'submitted'or(r.created_by=auth.uid()and not private.besc_admin(s.organization_id,auth.uid()))then raise exception 'vacancy_independent_review_required'using errcode='42501';end if;
   if j->'rights_confirmed'is distinct from'true'::jsonb or coalesce(j->>'decision','')not in('approved','changes_requested')or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception 'vacancy_invalid_input';end if;
   if j->>'decision'='approved'and not coalesce(private.f4_vacancy_current(r),false)then raise exception 'vacancy_source_invalid';end if;update private.vacancy_revisions set status=j->>'decision',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_note=j->>'reason'where id=r.id;
  else
   if r.status<>'approved'or not coalesce(private.f4_vacancy_current(r),false)or jsonb_typeof(j->'expected_epoch')is distinct from'number'or coalesce(j->>'expected_epoch','')!~'^(0|[1-9][0-9]*)$'or jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception 'vacancy_source_or_version_invalid';end if;
   select * into e from private.vacancy_entries where site_id=s.id and dossier_id=d.id and locale=r.payload->>'locale'for update;if coalesce(e.epoch,0)<>(j->>'expected_epoch')::bigint or(e.public_id is not null and e.slug<>r.payload->>'slug')then raise exception 'vacancy_release_conflict'using errcode='40001';end if;
   start_at:=coalesce((j->>'published_at')::timestamptz,clock_timestamp());end_at:=(j->>'valid_until')::timestamptz;if start_at>=(r.payload->>'closes_at')::timestamptz or(end_at is not null and end_at<=start_at)then raise exception 'vacancy_invalid_window';end if;
   if e.public_id is null then insert into private.vacancy_entries(organization_id,site_id,dossier_id,selected_revision_id,locale,slug,published_at,valid_until)values(s.organization_id,s.id,d.id,r.id,r.payload->>'locale',r.payload->>'slug',start_at,end_at)returning public_id into ident;
   else update private.vacancy_entries set selected_revision_id=r.id,epoch=epoch+1,published_at=start_at,valid_until=end_at,withdrawn_at=null where public_id=e.public_id;ident:=e.public_id;end if;
  end if;
 else
  if jsonb_typeof(j->'reason')is distinct from'string'or length(btrim(j->>'reason'))not between 2 and 2000 then raise exception 'vacancy_invalid_input';end if;update private.vacancy_dossiers set closed_at=coalesce(closed_at,clock_timestamp())where id=d.id;update private.vacancy_entries set withdrawn_at=coalesce(withdrawn_at,clock_timestamp())where dossier_id=d.id;update private.vacancy_revisions set status='withdrawn'where dossier_id=d.id and status in('submitted','approved');ident:=d.id;
 end if;answer:=jsonb_build_object('id',ident);perform private.f1_audit(s.organization_id,ident,'f4.vacancy.'||op);insert into private.f4_receipts values(s.id,auth.uid(),p_request_id,'vacancy.'||op,j,answer);return answer;
end$function$;

CREATE OR REPLACE FUNCTION public.f4_workflow(p_site_id uuid, p_operation text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.publication_sites;o uuid;op text:=p_operation;d jsonb:=p_data;aid uuid;a private.platform_access;prof private.creator_profiles;r private.creator_revisions;e private.creator_entries;prior private.f4_receipts;
 allowed text[];answer jsonb;ident uuid;cons public.consent_records;projected jsonb;fields jsonb;k text;target_user uuid;begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'f4_isolation_required';end if;
 perform 1 from auth.users where id=auth.uid() for share;perform 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id' for share;
 perform private.f1_lock();
 select * into s from public.publication_sites where id=p_site_id;
 o:=s.organization_id;
 if s.id is null or not private.f4_identity() or p_request_id is null or d is null or jsonb_typeof(d)<>'object' or pg_column_size(d)>18000 then raise exception 'f4_not_available' using errcode='42501';end if;
 allowed:=case op when 'site.configure' then array['own_enabled','read_enabled','reason'] when 'access.assign' then array['person_id','valid_until','may_view','proof_document_id'] when 'access.revoke' then array['id','reason']
 when 'profile.save' then array['expected_revision','payload'] when 'profile.submit' then array['id','expected_hash','consent_id'] when 'consent.give' then array['purpose_id','scope','accepted'] when 'consent.withdraw' then array['id','reason']
 when 'profile.review' then array['id','expected_hash','decision','reason','rights_confirmed'] when 'profile.release' then array['id','expected_hash','expected_epoch','reason','published_at','valid_until'] when 'profile.withdraw' then array['profile_id','reason'] else null end;
 if allowed is null or exists(select 1 from jsonb_object_keys(d) t where not(t=any(allowed))) then raise exception 'f4_invalid_input';end if;
 if op in('site.configure','access.assign','access.revoke') then
  if not private.f2_account(o) or not private.f1_chair(o) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 elsif op='profile.review' then
  if not private.f2_account(o) or not private.f1_role(o,'publication_reviewer') then raise exception 'f4_not_authorized' using errcode='42501';end if;
 elsif op='profile.release' then
  if not private.f2_account(o) or not private.f1_role(o,'publication_editor') then raise exception 'f4_not_authorized' using errcode='42501';end if;
 else
  aid:=private.f4_own(s.id);
  if aid is null then
   if op<>'profile.withdraw' or not private.f2_account(o) or not private.f1_role(o,'publication_editor') then raise exception 'f4_not_authorized' using errcode='42501';end if;
  else select * into a from private.platform_access where id=aid;end if;
 end if;
 -- Never return a previous receipt to an actor whose current object rights ended.
 if op in('profile.submit','profile.review','profile.release') then
  select * into r from private.creator_revisions where id=(d->>'id')::uuid and organization_id=o;
  select * into prof from private.creator_profiles where id=r.profile_id and site_id=s.id;
  if prof.id is null or(op='profile.submit' and(r.access_id<>aid or r.created_by<>auth.uid())) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 end if;
 if op='profile.withdraw' then
  select * into prof from private.creator_profiles where id=(d->>'profile_id')::uuid and site_id=s.id;
  if prof.id is null or not((aid is not null and prof.person_id=a.person_id) or(private.f2_account(o) and private.f1_role(o,'publication_editor'))) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 end if;
 if op='consent.withdraw' and not exists(select 1 from public.consent_records where id=(d->>'id')::uuid and organization_id=o and account_user_id=auth.uid() and person_id=a.person_id) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 select * into prior from private.f4_receipts where site_id=s.id and actor=auth.uid() and request_id=p_request_id;
 if found then if prior.operation<>op or prior.input<>d then raise exception 'f4_request_conflict' using errcode='40001';end if;return prior.result;end if;
 perform private.f4_limit(s.id,'write',30);
 if op='site.configure' then
  if jsonb_typeof(d->'own_enabled') is distinct from 'boolean' or jsonb_typeof(d->'read_enabled') is distinct from 'boolean' or length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'f4_invalid_input';end if;
  insert into private.platform_settings values(s.id,o,(d->>'own_enabled')::boolean,(d->>'read_enabled')::boolean) on conflict(site_id) do update set own_enabled=excluded.own_enabled,read_enabled=excluded.read_enabled;ident:=s.id;
 elsif op='access.assign' then
  select account_user_id into target_user from public.community_people where id=(d->>'person_id')::uuid and organization_id=o and deleted_at is null for share;
  if target_user is null or not exists(select 1 from auth.users where id=target_user and deleted_at is null and email_confirmed_at is not null and(banned_until is null or banned_until<=clock_timestamp())) or not private.f1_document_visible(o,(d->>'proof_document_id')::uuid)
   or jsonb_typeof(d->'may_view') is distinct from 'boolean' or(d->>'valid_until')::timestamptz<=clock_timestamp() or(d->>'valid_until')::timestamptz>clock_timestamp()+interval '7 days' then raise exception 'f4_access_evidence_required';end if;
  insert into private.platform_access(site_id,organization_id,user_id,person_id,proof_document_id,may_view,valid_until,created_by) values(s.id,o,target_user,(d->>'person_id')::uuid,(d->>'proof_document_id')::uuid,(d->>'may_view')::boolean,(d->>'valid_until')::timestamptz,auth.uid()) returning id into ident;
 elsif op='access.revoke' then
  if length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'f4_invalid_input';end if;
  update private.platform_access set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=(d->>'id')::uuid and site_id=s.id returning id into ident;
 elsif op='profile.save' then
  if not private.f4_payload(d->'payload') then raise exception 'f4_invalid_profile';end if;
  select * into prof from private.creator_profiles where site_id=s.id and person_id=a.person_id for update;
  if not found then
   if(d->>'expected_revision')::integer is distinct from 0 then raise exception 'f4_revision_conflict' using errcode='40001';end if;
   insert into private.creator_profiles(organization_id,site_id,person_id) values(o,s.id,a.person_id) returning * into prof;
  end if;
  if(d->>'expected_revision')::integer is distinct from prof.revision then raise exception 'f4_revision_conflict' using errcode='40001';end if;
  update private.creator_profiles set revision=revision+1 where id=prof.id returning * into prof;
  insert into private.creator_revisions(organization_id,profile_id,access_id,revision,payload,payload_sha256,created_by)
   values(o,prof.id,aid,prof.revision,d->'payload',encode(sha256(convert_to((d->'payload')::text,'UTF8')),'hex'),auth.uid()) returning id into ident;
 elsif op='consent.give' then
  if not private.f4_purpose(o,(d->>'purpose_id')::uuid) or d->>'accepted' is distinct from 'true' or jsonb_typeof(d->'scope') is distinct from 'object' or jsonb_typeof(d->'scope'->'fields') is distinct from 'array' or jsonb_array_length(d->'scope'->'fields') not between 1 and 6 or (select count(distinct x) from jsonb_array_elements(d->'scope'->'fields') x)<>jsonb_array_length(d->'scope'->'fields') or not(d->'scope'->'fields' @> '["display_name"]'::jsonb) then raise exception 'f4_personal_confirmation_required';end if;
  answer:=private.f1_consent(o,'consent.give',d);ident:=(answer->>'id')::uuid;
 elsif op='consent.withdraw' then
  answer:=private.f1_consent(o,'consent.withdraw',d);ident:=(answer->>'id')::uuid;
 elsif op='profile.submit' then
  if r.status<>'draft' or r.payload_sha256 is distinct from d->>'expected_hash' or not private.f4_consent(aid,(d->>'consent_id')::uuid) then raise exception 'f4_consent_or_revision_required';end if;
  select * into cons from public.consent_records where id=(d->>'consent_id')::uuid;
  fields:=cons.scope->'fields';projected:=r.payload-'bio'-'platform_links'-'disciplines'-'languages'-'avatar';
  foreach k in array array['bio','platform_links','disciplines','languages','avatar'] loop if fields ? k and r.payload?k then projected:=projected||jsonb_build_object(k,r.payload->k);end if;end loop;
  if not private.f4_payload(projected) or not private.f4_avatar(o,s.id,projected) then raise exception 'f4_profile_or_media_unavailable';end if;
  update private.creator_revisions set payload=projected,payload_sha256=encode(sha256(convert_to(projected::text,'UTF8')),'hex'),status='submitted',consent_id=cons.id where id=r.id returning id into ident;
 elsif op='profile.review' then
  if r.status<>'submitted' or r.payload_sha256 is distinct from d->>'expected_hash' or d->>'decision' is null or d->>'decision' not in('approved','changes_requested') or d->>'rights_confirmed' is distinct from 'true' or length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'f4_review_required';end if;
  if (r.created_by=auth.uid() or exists(select 1 from private.platform_access where id=r.access_id and user_id=auth.uid())) and not private.besc_admin(o,auth.uid()) then raise exception 'f4_independent_review_required' using errcode='42501';end if;
  if d->>'decision'='approved' and(not private.f4_consent(r.access_id,r.consent_id) or not private.f4_avatar(o,s.id,r.payload)) then raise exception 'f4_consent_or_media_unavailable';end if;
  if d->>'decision'='approved' and r.payload?'avatar' and r.payload->'avatar'<>'null'::jsonb and not exists(select 1 from public.publication_media m where m.public_media_id::text=r.payload->'avatar'->>'public_media_id' and m.site_id=s.id and private.f1_document_visible(o,m.document_id)) then raise exception 'f4_media_review_access_required' using errcode='42501';end if;
  update private.creator_revisions set status=d->>'decision',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_note=d->>'reason' where id=r.id returning id into ident;
 elsif op='profile.release' then
  if not s.active or not exists(select 1 from private.platform_settings where site_id=s.id and read_enabled) or r.payload_sha256 is distinct from d->>'expected_hash' or not private.f4_revision_valid(r) or length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'f4_release_required';end if;
  select * into e from private.creator_entries where site_id=s.id and profile_id=prof.id and locale=r.payload->>'locale' for update;
  if found then
   if e.epoch is distinct from (d->>'expected_epoch')::bigint or e.slug<>r.payload->>'slug' then raise exception 'f4_revision_conflict' using errcode='40001';end if;
   update private.creator_entries set selected_revision_id=r.id,epoch=epoch+1,published_at=coalesce((d->>'published_at')::timestamptz,clock_timestamp()),valid_until=(d->>'valid_until')::timestamptz,withdrawn_at=null where public_id=e.public_id returning public_id into ident;
  else
   if(d->>'expected_epoch')::bigint is distinct from 0::bigint then raise exception 'f4_revision_conflict' using errcode='40001';end if;
   insert into private.creator_entries(organization_id,site_id,profile_id,selected_revision_id,locale,slug,published_at,valid_until) values(o,s.id,prof.id,r.id,r.payload->>'locale',r.payload->>'slug',coalesce((d->>'published_at')::timestamptz,clock_timestamp()),(d->>'valid_until')::timestamptz) returning public_id into ident;
  end if;
 elsif op='profile.withdraw' then
  if length(btrim(coalesce(d->>'reason',''))) not between 2 and 2000 then raise exception 'f4_invalid_input';end if;
  update private.creator_entries set withdrawn_at=coalesce(withdrawn_at,clock_timestamp()),epoch=epoch+1 where site_id=s.id and profile_id=(d->>'profile_id')::uuid;
  update private.creator_revisions set status='withdrawn' where organization_id=o and profile_id=(d->>'profile_id')::uuid and status in('submitted','approved');ident:=(d->>'profile_id')::uuid;
 end if;
 if ident is null then raise exception 'f4_not_available';end if;
 answer:=jsonb_build_object('id',ident);perform private.f1_audit(o,ident,'f4.'||op);
 insert into private.f4_receipts values(s.id,auth.uid(),p_request_id,op,d,answer);return answer;
end$function$;

CREATE OR REPLACE FUNCTION private.f4_delegation_review_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if new.delegated_proposal_id is not null and new.status='approved'and exists(select 1 from private.partner_profile_proposals p where p.id=new.delegated_proposal_id and p.created_by=auth.uid()and not private.besc_admin(p.organization_id,auth.uid()))then raise exception'delegation_independent_review_required'using errcode='42501';end if;return new;
end$function$;
