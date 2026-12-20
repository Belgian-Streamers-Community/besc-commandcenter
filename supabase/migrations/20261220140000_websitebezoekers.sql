begin;
-- Eerst de F1-werkstroomvergrendeling nemen (zelfde volgorde als lopende aanvragen), anders deadlock
-- tussen de ALTER op organization_members en de F1-trigger.
select private.f1_lock();
-- Websitebezoekers (bouwplan spoor 3, Linda 20/12/2026).
--
-- 1. Iedereen die met Discord inlogt (website, ticketportaal of CC) en geen actief CC-lidmaatschap
--    heeft, krijgt automatisch één persoonsfiche van het type "website_visitor" (alleen Discord-naam
--    en -gebruikersnaam), gekoppeld aan het eigen account. Daardoor werkt "Mijn BESC automatisch"
--    (12/12) zonder tussenkomst. Geen rollen, geen lidmaatschap, geen CC-rechten.
-- 2. Het wachtende lidmaatschap dat bij elk nieuw account ontstaat, blijft bestaan (Discord-rollen
--    zetten het om naar actief), maar telt pas als toegangsaanvraag wanneer de gebruiker zelf
--    "Toegang tot het Command Center aanvragen" kiest. Bestaande wachtende leden gelden als aanvraag.

alter table public.community_people drop constraint community_people_person_type_check;
alter table public.community_people add constraint community_people_person_type_check
 check(person_type in('crew','streamer','creator','volunteer','moderator','guest','external','functional_account','website_visitor'));

alter table public.organization_members add column access_requested_at timestamptz;
update public.organization_members set access_requested_at=joined_at where status='pending';

create function private.ensure_website_visitor(p_user uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare o uuid; pid uuid; n integer; idata jsonb; nm text; handle text;
begin
 if p_user is null then return null; end if;
 select id into o from public.organizations where slug='besc';
 if o is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('website_visitor:'||p_user::text,0));
 select count(*),min(id::text)::uuid into n,pid from public.community_people
  where organization_id=o and account_user_id=p_user and deleted_at is null;
 if n>0 then return case when n=1 then pid end; end if;
 -- Crew met een actief lidmaatschap krijgt een gewone contactfiche via Gebruikers (geen bezoekersfiche).
 if exists(select 1 from public.organization_members where organization_id=o and user_id=p_user and status='active') then return null; end if;
 if not exists(select 1 from public.profiles where id=p_user) then return null; end if;
 select identity_data into idata from auth.identities where user_id=p_user and provider='discord' limit 1;
 if not found then return null; end if;
 handle:=left(nullif(btrim(coalesce(idata->>'name',idata->>'user_name','')),''),100);
 nm:=left(btrim(coalesce(nullif(btrim(idata->>'full_name'),''),nullif(btrim(idata->'custom_claims'->>'global_name'),''),handle,'')),180);
 if nm is null or length(nm)<2 then nm:='Discordgebruiker'; end if;
 insert into public.community_people(organization_id,display_name,discord_handle,person_type,status,onboarding_status,created_by,account_user_id)
 values(o,nm,handle,'website_visitor','active','not_required',p_user,p_user)
 returning id into pid;
 return pid;
end$$;
revoke all on function private.ensure_website_visitor(uuid) from public,anon,authenticated;

create function private.website_visitor_on_identity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.provider='discord' then perform private.ensure_website_visitor(new.user_id); end if;
 return new;
end$$;
revoke all on function private.website_visitor_on_identity() from public,anon,authenticated;
create trigger besc_website_visitor after insert on auth.identities
 for each row execute function private.website_visitor_on_identity();

-- Toegang tot het CC aanvragen: alleen het eigen wachtende lidmaatschap, eenmalig.
create function public.cc_access_request() returns boolean
language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then
  raise exception 'not_authorized' using errcode='42501';
 end if;
 update public.organization_members set access_requested_at=clock_timestamp()
  where user_id=auth.uid() and status='pending' and access_requested_at is null;
 get diagnostics changed=row_count;
 return changed>0 or exists(select 1 from public.organization_members where user_id=auth.uid() and status='pending' and access_requested_at is not null);
end$$;
revoke all on function public.cc_access_request() from public,anon;
grant execute on function public.cc_access_request() to authenticated;

-- Bestaande Discord-accounts zonder actief lidmaatschap en zonder fiche (bv. ticketindieners).
select private.ensure_website_visitor(u.user_id)
from (select distinct i.user_id from auth.identities i where i.provider='discord') u;

commit;
