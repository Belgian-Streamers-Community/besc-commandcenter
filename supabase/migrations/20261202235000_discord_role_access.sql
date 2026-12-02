-- Discordrollen stap 4: rolgebaseerde CC-toegang, aan te zetten met een schakelaar per server (standaard UIT).
-- Regels (beslist 2 december 2026):
--  * Admins en gebruikers zonder Discord-login worden nooit gewijzigd; financiële rollen ook niet.
--  * Lid met gekoppelde functierol(len): hoogste basisrol (of rolprofiel) en actief.
--  * Geen functierol (of enkel 'Geen CC-toegang'), Discord verlaten, of terugkeer die nog wacht op goedkeuring:
--    een actief account wordt non-actief (suspended); wachtende en al non-actieve accounts blijven zo.
--  * Nog nooit gezien door de bot: ongewijzigd.
-- Elke wijziging komt in public.discord_access_audit. Uitzetten bevriest de huidige toegang.
alter table public.discord_bot_servers add column role_access_enabled boolean not null default false,
 add column role_access_changed_by uuid, add column role_access_changed_at timestamptz;
create table public.discord_access_audit(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 server_id uuid not null,
 user_id uuid not null,
 before jsonb not null,
 after jsonb not null,
 reason text not null check(reason in ('role','no_role','left','rejoin_pending','enabled','disabled')),
 created_at timestamptz not null default now(),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade);
create index discord_access_audit_server on public.discord_access_audit(server_id,created_at desc);
alter table public.discord_access_audit enable row level security;
revoke all on public.discord_access_audit from public,anon,authenticated;
grant all on public.discord_access_audit to service_role;
grant select on public.discord_access_audit to authenticated;
create policy org_admin_read on public.discord_access_audit for select to authenticated using(private.is_org_admin(organization_id));

-- Toegang van één gebruiker afleiden en toepassen. Doet niets als de schakelaar uit staat.
create function private.discord_access_apply_user(p_org uuid,p_server uuid,p_user uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; om public.organization_members; did text; dm public.discord_members;
 target text; profile uuid; reason text; new_role text; new_status text; new_profile uuid;
begin
 select * into s from public.discord_bot_servers where id=p_server and organization_id=p_org;
 if s.id is null or not s.role_access_enabled then return false; end if;
 select * into om from public.organization_members where organization_id=p_org and user_id=p_user for update;
 if om.user_id is null or om.role::text='admin' then return false; end if;
 did:=private.web_ticket_requester_discord(p_user);
 if did is null then return false; end if;
 select * into dm from public.discord_members where organization_id=p_org and server_id=p_server and discord_user_id=did;
 if dm.discord_user_id is null then return false; end if;
 if not dm.in_guild then reason:='left';
 elsif dm.rejoin_pending then reason:='rejoin_pending';
 else
  select coalesce(ar.base_role::text,mp.base_role),ar.id into target,profile
  from public.discord_role_mappings mp
  left join public.organization_access_roles ar on ar.id=mp.access_role_id and ar.deleted_at is null and ar.organization_id=p_org
   and ar.base_role::text<>'admin' and ar.finance_role='none' and not (ar.capabilities && array['manageUsers','manageIntegrations','manageFinance'])
  left join public.discord_bot_roles br on br.organization_id=mp.organization_id and br.server_id=mp.server_id and br.role_id=mp.role_id
  where mp.organization_id=p_org and mp.server_id=p_server and mp.role_id=any(dm.role_ids)
   and coalesce(ar.base_role::text,mp.base_role) in ('volunteer','member','board')
  order by case coalesce(ar.base_role::text,mp.base_role) when 'board' then 3 when 'member' then 2 else 1 end desc,
   (ar.id is not null) desc,br.position desc nulls last limit 1;
  reason:=case when target is null then 'no_role' else 'role' end;
 end if;
 if reason='role' then new_role:=target; new_status:='active'; new_profile:=profile;
 else new_role:=om.role::text; new_profile:=om.access_role_id; new_status:=case when om.status::text='active' then 'suspended' else om.status::text end;
 end if;
 if new_role=om.role::text and new_status=om.status::text and new_profile is not distinct from om.access_role_id then return false; end if;
 update public.organization_members set role=new_role::public.member_role,status=new_status::public.member_status,access_role_id=new_profile
  where organization_id=p_org and user_id=p_user;
 insert into public.discord_access_audit(organization_id,server_id,user_id,before,after,reason) values(p_org,p_server,p_user,
  jsonb_build_object('role',om.role,'status',om.status,'access_role_id',om.access_role_id),
  jsonb_build_object('role',new_role,'status',new_status,'access_role_id',new_profile),reason);
 return true;
end $$;
revoke all on function private.discord_access_apply_user(uuid,uuid,uuid) from public,anon,authenticated;

create function private.discord_access_apply_all(p_org uuid,p_server uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare u uuid; changed integer:=0;
begin
 for u in select user_id from public.organization_members where organization_id=p_org order by user_id loop
  if private.discord_access_apply_user(p_org,p_server,u) then changed:=changed+1; end if;
 end loop;
 return changed;
end $$;
revoke all on function private.discord_access_apply_all(uuid,uuid) from public,anon,authenticated;

-- Automatisch bijwerken bij elke wijziging van een gevolgd lid (gebeurtenis, synchronisatie, goedkeuring terugkeer).
create function private.discord_members_access_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
declare u uuid;
begin
 for u in select i.user_id from auth.identities i join public.organization_members om on om.user_id=i.user_id and om.organization_id=new.organization_id
  where i.provider='discord' and i.provider_id=new.discord_user_id loop
  perform private.discord_access_apply_user(new.organization_id,new.server_id,u);
 end loop;
 return null;
end $$;
revoke all on function private.discord_members_access_trigger() from public,anon,authenticated;
create trigger discord_members_access after insert or update on public.discord_members for each row execute function private.discord_members_access_trigger();

-- Bij een gewijzigde koppeling: iedereen opnieuw afleiden.
create function private.discord_mappings_access_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
declare r record;
begin
 for r in select distinct organization_id,server_id from (select organization_id,server_id from new_rows union all select organization_id,server_id from old_rows) x loop
  perform private.discord_access_apply_all(r.organization_id,r.server_id);
 end loop;
 return null;
end $$;
revoke all on function private.discord_mappings_access_trigger() from public,anon,authenticated;
create function private.discord_mappings_access_trigger_ins() returns trigger
language plpgsql security definer set search_path='' as $$
declare r record;
begin
 for r in select distinct organization_id,server_id from new_rows loop perform private.discord_access_apply_all(r.organization_id,r.server_id); end loop;
 return null;
end $$;
create function private.discord_mappings_access_trigger_del() returns trigger
language plpgsql security definer set search_path='' as $$
declare r record;
begin
 for r in select distinct organization_id,server_id from old_rows loop perform private.discord_access_apply_all(r.organization_id,r.server_id); end loop;
 return null;
end $$;
revoke all on function private.discord_mappings_access_trigger_ins(),private.discord_mappings_access_trigger_del() from public,anon,authenticated;
create trigger discord_mappings_access_upd after update on public.discord_role_mappings referencing new table as new_rows old table as old_rows for each statement execute function private.discord_mappings_access_trigger();
create trigger discord_mappings_access_ins after insert on public.discord_role_mappings referencing new table as new_rows for each statement execute function private.discord_mappings_access_trigger_ins();
create trigger discord_mappings_access_del after delete on public.discord_role_mappings referencing old table as old_rows for each statement execute function private.discord_mappings_access_trigger_del();

-- Admin: schakelaar. Aanzetten vereist een volledige ledensynchronisatie van de laatste 26 uur en de bevestiging INSCHAKELEN.
create function public.discord_role_access_set(p_org uuid,p_server uuid,p_enabled boolean,p_confirm text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; changed integer:=0;
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'role_mapping_forbidden'; end if;
 select * into s from public.discord_bot_servers where id=p_server and organization_id=p_org for update;
 if s.id is null then return jsonb_build_object('error','server_unavailable'); end if;
 if p_enabled then
  if p_confirm is distinct from 'INSCHAKELEN' then return jsonb_build_object('error','confirmation_required'); end if;
  if s.member_synced_at is null or s.member_synced_at<now()-interval '26 hours' then return jsonb_build_object('error','sync_required'); end if;
 end if;
 update public.discord_bot_servers set role_access_enabled=p_enabled,role_access_changed_by=auth.uid(),role_access_changed_at=now() where id=s.id;
 insert into public.discord_access_audit(organization_id,server_id,user_id,before,after,reason) values(p_org,s.id,auth.uid(),
  jsonb_build_object('role_access_enabled',s.role_access_enabled),jsonb_build_object('role_access_enabled',p_enabled),case when p_enabled then 'enabled' else 'disabled' end);
 if p_enabled then changed:=private.discord_access_apply_all(p_org,s.id); end if;
 return jsonb_build_object('saved',true,'enabled',p_enabled,'changed',changed);
end $$;
revoke all on function public.discord_role_access_set(uuid,uuid,boolean,text) from public,anon;
grant execute on function public.discord_role_access_set(uuid,uuid,boolean,text) to authenticated;

-- Na het inloggen: eigen toegang meteen afleiden (bv. nieuw crewlid), zonder te wachten op de volgende synchronisatie.
create function public.discord_access_refresh_self() returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; changed boolean:=false;
begin
 if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 for r in select om.organization_id,s.id server_id from public.organization_members om
  join public.discord_bot_servers s on s.organization_id=om.organization_id and s.role_access_enabled where om.user_id=auth.uid() loop
  if private.discord_access_apply_user(r.organization_id,r.server_id,auth.uid()) then changed:=true; end if;
 end loop;
 return jsonb_build_object('changed',changed);
end $$;
revoke all on function public.discord_access_refresh_self() from public,anon;
grant execute on function public.discord_access_refresh_self() to authenticated;
