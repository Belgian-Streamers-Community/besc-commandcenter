begin;
-- Publieke website (spoor 3), voorbereiding lancering:
-- 1. De vrijgegeven doorverwijzingen van de oude site en blog zijn leesbaar via het publieke kanaal.
--    Alleen als doorverwijzingen voor de site aan staan én het doel zelf publiek zichtbaar is.
-- 2. De voorzitter kan alle geldige versies van één soort in één handeling toelaten (grant.sync).
-- Geen tabellen, rijen, rollen of schakelaars gewijzigd.

create function private.f6_public_sources(p_organization_id uuid,p_site_id uuid,p_kind text)
returns table(kind text,entry_id uuid,revision_id uuid,entry_epoch bigint,published_at timestamptz)
language sql stable security definer set search_path='' as $$
 select e.source_type::text,e.public_id,e.selected_revision_id,e.epoch::bigint,e.published_at from public.publication_entries e
  where p_kind in('news','event') and e.source_type=p_kind and e.organization_id=p_organization_id and e.site_id=p_site_id and private.f2_valid(e)
 union all
 select 'page',e.public_id,e.selected_revision_id,e.epoch::bigint,e.published_at from private.site_content_entries e join private.site_content_dossiers d on d.id=e.dossier_id
  where p_kind='page' and d.kind='page' and e.organization_id=p_organization_id and e.site_id=p_site_id and private.f4_content_entry(e)
 union all
 select 'creator',e.public_id,e.selected_revision_id,e.epoch::bigint,e.published_at from private.creator_entries e
  where p_kind='creator' and e.organization_id=p_organization_id and e.site_id=p_site_id and private.f4_entry_valid(e)
$$;

create function public.f6_public_redirects(p_channel_id uuid,p_server_key text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c private.public_website_channels;result jsonb;begin
 c:=private.f6_public_channel(p_channel_id,p_server_key);
 if not exists(select 1 from private.site_content_settings where site_id=c.site_id and organization_id=c.organization_id and redirects_enabled) then return '[]'::jsonb;end if;
 with zichtbaar as materialized (
  select case g.kind when 'news' then '/nieuws/' when 'event' then '/events/' when 'creator' then '/creators/' else '/' end||(q.payload->>'slug') pad,q.payload->>'locale' locale
  from private.public_website_grants g cross join lateral(select private.f6_public_projection(g) as payload)q
  where g.channel_id=c.id and g.organization_id=c.organization_id and g.revoked_at is null and q.payload is not null
 ), bron as (
  select e.public_id,r.payload from private.site_content_entries e
  join private.site_content_dossiers d on d.id=e.dossier_id and d.kind='redirect'
  join private.site_content_revisions r on r.id=e.selected_revision_id
  where e.site_id=c.site_id and e.organization_id=c.organization_id and private.f4_content_entry(e) and private.f4_content_redirect_safe(c.site_id,r.payload)
 )
 select coalesce(jsonb_agg(jsonb_build_object('host',b.payload->>'old_host','path',b.payload->>'old_path','query',b.payload->>'old_query',
   'status',case b.payload->>'mode' when 'gone' then 410 else 307 end,'target_path',b.payload->'target_path') order by b.payload->>'old_host',b.payload->>'old_path',b.payload->>'old_query'),'[]'::jsonb)
 into result from (select * from bron b0 where b0.payload->>'mode'='gone'
   or split_part(b0.payload->>'target_path','?',1) in('/','/nieuws','/events','/creators','/samenwerkingen','/esports','/vrijwilligers','/mijn-besc')
   or exists(select 1 from zichtbaar z where z.pad=split_part(b0.payload->>'target_path','?',1)
     and z.locale=case when position('?locale=' in b0.payload->>'target_path')>0 then split_part(b0.payload->>'target_path','?locale=',2) else 'nl-BE' end)
   order by b0.payload->>'old_host',b0.payload->>'old_path',b0.payload->>'old_query' limit 1000)b;
 return result;
end$$;

create or replace function public.f6_public_workflow(p_organization_id uuid,p_operation text,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.public_website_channels; g private.public_website_grants; receipt private.f2_receipts;
 result jsonb; ident uuid; snapshot jsonb; added integer:=0; withdrawn integer:=0;
begin
 if not private.f2_account(p_organization_id) or not private.f1_chair(p_organization_id) then raise exception 'f6_not_authorized' using errcode='42501';end if;
 if p_request_id is null or p_data is null or jsonb_typeof(p_data)<>'object' or length(p_data::text)>16000 then raise exception 'f6_invalid_input' using errcode='22023';end if;
 -- Reuse bounded receipts with a separate operation namespace.
 perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||auth.uid()::text||p_request_id::text,0));
 select * into receipt from private.f2_receipts where organization_id=p_organization_id and actor=auth.uid() and request_id=p_request_id;
 if found then
  if receipt.operation is distinct from 'f6.public.'||p_operation or receipt.payload is distinct from p_data then raise exception 'f6_request_conflict' using errcode='40001';end if;
  return receipt.result;
 end if;
 if length(btrim(coalesce(p_data->>'reason',''))) not between 2 and 2000 then raise exception 'f6_reason_required' using errcode='22023';end if;
 if p_operation='channel.create' then
  if not exists(select 1 from public.publication_sites where id=(p_data->>'site_id')::uuid and organization_id=p_organization_id) then raise exception 'f6_not_available' using errcode='42501';end if;
  insert into private.public_website_channels(organization_id,site_id,origin,key_sha256,created_by)
   values(p_organization_id,(p_data->>'site_id')::uuid,p_data->>'origin',p_data->>'key_sha256',auth.uid()) returning id into ident;
 else
  select * into c from private.public_website_channels where id=(p_data->>'channel_id')::uuid and organization_id=p_organization_id for update;
  if not found then raise exception 'f6_not_available' using errcode='42501';end if;
  if c.version is distinct from (p_data->>'expected_version')::bigint then raise exception 'f6_revision_conflict' using errcode='40001';end if;
  if p_operation='channel.state' then
   if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'f6_invalid_input' using errcode='22023';end if;
   update private.public_website_channels set enabled=(p_data->>'enabled')::boolean,version=version+1 where id=c.id;ident:=c.id;
  elsif p_operation='channel.key' then
   update private.public_website_channels set key_sha256=p_data->>'key_sha256',version=version+1 where id=c.id;ident:=c.id;
  elsif p_operation='grant.add' then
   g.id:=gen_random_uuid();g.organization_id:=p_organization_id;g.channel_id:=c.id;g.kind:=p_data->>'kind';
   g.entry_id:=(p_data->>'entry_id')::uuid;g.revision_id:=(p_data->>'revision_id')::uuid;g.entry_epoch:=(p_data->>'entry_epoch')::bigint;
   if g.kind is null or g.kind not in('news','event','page','creator') then raise exception 'f6_invalid_input' using errcode='22023';end if;
   snapshot:=private.f6_public_projection(g);if snapshot is null then raise exception 'f6_source_unavailable' using errcode='42501';end if;
   insert into private.public_website_grants(id,organization_id,channel_id,kind,entry_id,revision_id,entry_epoch,granted_by,reason)
    values(g.id,g.organization_id,g.channel_id,g.kind,g.entry_id,g.revision_id,g.entry_epoch,auth.uid(),p_data->>'reason');ident:=g.id;
   update private.public_website_channels set version=version+1 where id=c.id;
  elsif p_operation='grant.sync' then
   -- Eén bewuste handeling van de voorzitter: alle nu geldige versies van één soort toelaten.
   -- Toelatingen waarvan de bronversie vervallen of vervangen is, worden ingetrokken.
   if p_data->>'kind' is null or p_data->>'kind' not in('news','event','page','creator') then raise exception 'f6_invalid_input' using errcode='22023';end if;
   update private.public_website_grants x set revoked_at=clock_timestamp()
    where x.channel_id=c.id and x.organization_id=p_organization_id and x.kind=p_data->>'kind' and x.revoked_at is null and private.f6_public_projection(x) is null;
   get diagnostics withdrawn=row_count;
   for g in select gen_random_uuid(),p_organization_id,c.id,s.kind,s.entry_id,s.revision_id,s.entry_epoch,auth.uid(),p_data->>'reason',clock_timestamp(),null::timestamptz
     from private.f6_public_sources(p_organization_id,c.site_id,p_data->>'kind') s
     where not exists(select 1 from private.public_website_grants y where y.channel_id=c.id and y.kind=s.kind and y.entry_id=s.entry_id and y.revoked_at is null)
     order by s.published_at desc,s.entry_id limit 1000
   loop
    continue when private.f6_public_projection(g) is null;
    insert into private.public_website_grants select g.*;added:=added+1;
   end loop;
   if added+withdrawn>0 then update private.public_website_channels set version=version+1 where id=c.id;end if;
   ident:=c.id;
  elsif p_operation='grant.withdraw' then
   update private.public_website_grants set revoked_at=clock_timestamp() where id=(p_data->>'grant_id')::uuid and channel_id=c.id and organization_id=p_organization_id and revoked_at is null returning id into ident;
   if ident is null then raise exception 'f6_revision_conflict' using errcode='40001';end if;
   update private.public_website_channels set version=version+1 where id=c.id;
  else raise exception 'f6_invalid_operation' using errcode='22023';end if;
 end if;
 result:=jsonb_build_object('id',ident)||case when p_operation='grant.sync' then jsonb_build_object('added',added,'withdrawn',withdrawn) else '{}'::jsonb end;
 perform private.f1_audit(p_organization_id,ident,'f6.public.'||p_operation);
 insert into private.f2_receipts values(p_organization_id,auth.uid(),p_request_id,'f6.public.'||p_operation,p_data,result);
 return result;
end$$;

create or replace function public.f6_public_status(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 if not private.f2_account(p_organization_id) or not private.f1_chair(p_organization_id) then raise exception 'f6_not_authorized' using errcode='42501';end if;
 return jsonb_build_object(
  'channels',(select coalesce(jsonb_agg(to_jsonb(c)-'key_sha256'),'[]')from(select * from private.public_website_channels where organization_id=p_organization_id order by created_at,id limit 100)c),
  'grants',(select coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object('available',private.f6_public_projection(g)is not null)),'[]')from(select * from private.public_website_grants where organization_id=p_organization_id and revoked_at is null order by created_at desc,id limit 1000)g),
  'candidates',(select coalesce(jsonb_agg(x.item),'[]')from(
   (select jsonb_build_object('entry_id',e.public_id,'site_id',e.site_id,'kind',e.source_type,'revision_id',e.selected_revision_id,'entry_epoch',e.epoch,'title',r.payload->>'title')item from public.publication_entries e join public.publication_revisions r on r.id=e.selected_revision_id where e.organization_id=p_organization_id and private.f2_valid(e) order by e.published_at desc,e.public_id limit 100)
   union all
   (select jsonb_build_object('entry_id',e.public_id,'site_id',e.site_id,'kind','page','revision_id',e.selected_revision_id,'entry_epoch',e.epoch,'title',r.payload->>'title')item from private.site_content_entries e join private.site_content_revisions r on r.id=e.selected_revision_id join private.site_content_dossiers d on d.id=e.dossier_id where e.organization_id=p_organization_id and d.kind='page'and private.f4_content_entry(e) order by e.published_at desc,e.public_id limit 100)
   union all
   (select jsonb_build_object('entry_id',e.public_id,'site_id',e.site_id,'kind','creator','revision_id',e.selected_revision_id,'entry_epoch',e.epoch,'title',r.payload->>'display_name')item from private.creator_entries e join private.creator_revisions r on r.id=e.selected_revision_id where e.organization_id=p_organization_id and private.f4_entry_valid(e) order by e.published_at desc,e.public_id limit 100)
  )x)
 );
end$$;

revoke all on function private.f6_public_sources(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.f6_public_redirects(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.f6_public_redirects(uuid,text) to service_role;

commit;
