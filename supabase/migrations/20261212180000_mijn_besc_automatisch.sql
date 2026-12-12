-- Mijn BESC automatisch (Linda 12/12/2026): wie inlogt met een Discord-gekoppeld account dat aan precies
-- één persoonsfiche hangt, krijgt zelf een eigen websitetoegang van 7 dagen. Elk bezoek aan Mijn BESC
-- vernieuwt die toegang zodra er minder dan een dag over is. Een admin zet dit per site aan of uit, met
-- een bewijsdocument. Een toegang die een admin ooit introk, wordt nooit automatisch hersteld.
-- Geen interne CC-rol of lidmaatschap: de toegang geeft alleen eigen profiel en eigen aanvragen.
create table private.platform_auto_access(
 site_id uuid primary key references public.publication_sites(id) on delete cascade,
 organization_id uuid not null,
 enabled boolean not null,
 may_view boolean not null default true,
 proof_document_id uuid not null,
 reason text not null check(length(btrim(reason)) between 2 and 2000),
 configured_by uuid not null,
 configured_at timestamptz not null default clock_timestamp()
);
alter table private.platform_auto_access enable row level security;
revoke all on table private.platform_auto_access from public,anon,authenticated;

create or replace function public.f4_auto_access_configure(p_site_id uuid,p_enabled boolean,p_proof_document_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$declare s public.publication_sites;begin
 select * into s from public.publication_sites where id=p_site_id;
 if s.id is null or not private.f4_identity() or not private.f2_account(s.organization_id) or not private.f1_chair(s.organization_id) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 if p_enabled is null or length(btrim(coalesce(p_reason,''))) not between 2 and 2000 or p_proof_document_id is null or not private.f1_document_visible(s.organization_id,p_proof_document_id) then raise exception 'f4_access_evidence_required';end if;
 insert into private.platform_auto_access(site_id,organization_id,enabled,may_view,proof_document_id,reason,configured_by,configured_at)
 values(s.id,s.organization_id,p_enabled,true,p_proof_document_id,btrim(p_reason),auth.uid(),clock_timestamp())
 on conflict(site_id) do update set enabled=excluded.enabled,proof_document_id=excluded.proof_document_id,reason=excluded.reason,configured_by=excluded.configured_by,configured_at=excluded.configured_at;
 perform private.f1_audit(s.organization_id,s.id,'f4.auto_access.configure');
 return jsonb_build_object('id',s.id,'enabled',p_enabled);
end$$;

create or replace function public.f4_auto_access_state(p_site_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$declare s public.publication_sites;c private.platform_auto_access;begin
 select * into s from public.publication_sites where id=p_site_id;
 if s.id is null or not private.f4_identity() or not private.f2_account(s.organization_id) or not private.f1_chair(s.organization_id) then raise exception 'f4_not_authorized' using errcode='42501';end if;
 select * into c from private.platform_auto_access where site_id=s.id and organization_id=s.organization_id;
 return jsonb_build_object('enabled',coalesce(c.enabled,false),'configured_at',c.configured_at,'proof_document_id',c.proof_document_id,
  'active_leases',(select count(*) from private.platform_access a where a.site_id=s.id and a.revoked_at is null and a.valid_until>clock_timestamp()));
end$$;

create or replace function public.f4_access_ensure(p_site_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$declare s public.publication_sites;c private.platform_auto_access;pid uuid;n integer;begin
 if not private.f4_identity() then return false;end if;
 select * into s from public.publication_sites where id=p_site_id and active;
 if s.id is null then return false;end if;
 select * into c from private.platform_auto_access where site_id=s.id and organization_id=s.organization_id and enabled;
 if c.site_id is null or not exists(select 1 from auth.identities where user_id=auth.uid() and provider='discord') then return false;end if;
 select count(*),min(id::text)::uuid into n,pid from public.community_people where organization_id=s.organization_id and account_user_id=auth.uid() and deleted_at is null;
 if n<>1 then return false;end if;
 if exists(select 1 from private.platform_access where site_id=s.id and user_id=auth.uid() and revoked_at is not null) then return false;end if;
 if exists(select 1 from private.platform_access where site_id=s.id and user_id=auth.uid() and person_id=pid and revoked_at is null and valid_until>clock_timestamp()+interval '1 day') then return true;end if;
 perform private.f4_limit(s.id,'auto_access',10);
 insert into private.platform_access(site_id,organization_id,user_id,person_id,proof_document_id,may_view,valid_until,created_by)
 values(s.id,s.organization_id,auth.uid(),pid,c.proof_document_id,c.may_view,clock_timestamp()+interval '7 days',c.configured_by);
 return true;
end$$;

revoke all on function public.f4_auto_access_configure(uuid,boolean,uuid,text) from public,anon;
revoke all on function public.f4_auto_access_state(uuid) from public,anon;
revoke all on function public.f4_access_ensure(uuid) from public,anon;
grant execute on function public.f4_auto_access_configure(uuid,boolean,uuid,text) to authenticated;
grant execute on function public.f4_auto_access_state(uuid) to authenticated;
grant execute on function public.f4_access_ensure(uuid) to authenticated;
