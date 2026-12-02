-- Discordrollen stap 3: de bot synchroniseert leden en hun rollen. Nog ZONDER effect op toegang (stap 4).
-- Dataminimalisatie: het CC bewaart alleen leden met een CC-account (Discord-login) of met een gekoppelde
-- functierol, plus leden die al gevolgd werden (om vertrek te zien). Bots worden door de bot overgeslagen.
create table public.discord_members(
 organization_id uuid not null,
 server_id uuid not null,
 discord_user_id text not null check(discord_user_id~'^[1-9][0-9]{16,19}$'),
 username text not null check(length(username) between 1 and 40),
 display_name text check(display_name is null or length(display_name) between 1 and 100),
 role_ids text[] not null default '{}',
 in_guild boolean not null default true,
 joined_at timestamptz,
 left_at timestamptz,
 rejoin_pending boolean not null default false,
 rejoin_approved_by uuid,
 rejoin_approved_at timestamptz,
 last_sync_id uuid,
 updated_at timestamptz not null default now(),
 primary key(organization_id,server_id,discord_user_id),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade,
 constraint discord_members_roles_bounded check(cardinality(role_ids)<=250));
create table public.discord_member_events(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 server_id uuid not null,
 discord_user_id text not null,
 kind text not null check(kind in ('tracked','left','rejoined','roles_changed','rejoin_approved')),
 role_ids_before text[],
 role_ids_after text[],
 actor_user_id uuid,
 created_at timestamptz not null default now(),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade);
create index discord_member_events_server on public.discord_member_events(server_id,created_at desc);
alter table public.discord_bot_servers add column member_sync_id uuid, add column member_sync_pages integer not null default 0, add column member_synced_at timestamptz;
do $$ declare tab text; begin
 foreach tab in array array['discord_members','discord_member_events'] loop
  execute format('alter table public.%I enable row level security',tab);
  execute format('revoke all on public.%I from public,anon,authenticated',tab);
  execute format('grant all on public.%I to service_role',tab);
  execute format('grant select on public.%I to authenticated',tab);
  execute format('create policy org_admin_read on public.%I for select to authenticated using(private.is_org_admin(organization_id))',tab);
 end loop;
end $$;

-- Eén lid verwerken (gebeurtenis of synchronisatiepagina). Geeft true als het lid gevolgd wordt.
create function private.discord_member_apply(p_org uuid,p_server uuid,p_member jsonb,p_present boolean,p_sync uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare m public.discord_members; uid text:=p_member->>'id'; roles text[]; relevant boolean;
begin
 if uid is null or uid!~'^[1-9][0-9]{16,19}$' then raise exception 'invalid_member'; end if;
 select * into m from public.discord_members where organization_id=p_org and server_id=p_server and discord_user_id=uid for update;
 if not p_present then
  if m.discord_user_id is not null and m.in_guild then
   update public.discord_members set in_guild=false,left_at=now(),role_ids='{}',rejoin_pending=false,updated_at=now()
    where organization_id=p_org and server_id=p_server and discord_user_id=uid;
   insert into public.discord_member_events(organization_id,server_id,discord_user_id,kind,role_ids_before,role_ids_after) values(p_org,p_server,uid,'left',m.role_ids,'{}');
  end if;
  return m.discord_user_id is not null;
 end if;
 if jsonb_typeof(p_member->'role_ids')<>'array' or jsonb_array_length(p_member->'role_ids')>250
  or exists(select 1 from jsonb_array_elements(p_member->'role_ids') x where jsonb_typeof(x.value)<>'string' or x.value#>>'{}'!~'^[1-9][0-9]{16,19}$')
  or jsonb_typeof(p_member->'username')<>'string' or length(p_member->>'username') not between 1 and 40
  or (p_member ? 'display_name' and jsonb_typeof(p_member->'display_name') not in ('string','null'))
  or length(p_member->>'display_name')>100 then raise exception 'invalid_member'; end if;
 select coalesce(array_agg(distinct x.value#>>'{}' order by x.value#>>'{}'),'{}') into roles from jsonb_array_elements(p_member->'role_ids') x;
 relevant:=m.discord_user_id is not null
  or exists(select 1 from auth.identities i where i.provider='discord' and i.provider_id=uid)
  or exists(select 1 from public.discord_role_mappings dm where dm.organization_id=p_org and dm.server_id=p_server and dm.role_id=any(roles) and (dm.access_role_id is not null or dm.base_role<>'none'));
 if not relevant then return false; end if;
 if m.discord_user_id is null then
  insert into public.discord_members(organization_id,server_id,discord_user_id,username,display_name,role_ids,joined_at,last_sync_id)
   values(p_org,p_server,uid,p_member->>'username',nullif(p_member->>'display_name',''),roles,(p_member->>'joined_at')::timestamptz,p_sync);
  insert into public.discord_member_events(organization_id,server_id,discord_user_id,kind,role_ids_after) values(p_org,p_server,uid,'tracked',roles);
  return true;
 end if;
 update public.discord_members set username=p_member->>'username',display_name=nullif(p_member->>'display_name',''),role_ids=roles,
  joined_at=coalesce((p_member->>'joined_at')::timestamptz,joined_at),in_guild=true,
  rejoin_pending=case when not m.in_guild then true else rejoin_pending end,
  rejoin_approved_by=case when not m.in_guild then null else rejoin_approved_by end,
  rejoin_approved_at=case when not m.in_guild then null else rejoin_approved_at end,
  last_sync_id=coalesce(p_sync,last_sync_id),updated_at=now()
  where organization_id=p_org and server_id=p_server and discord_user_id=uid;
 if not m.in_guild then
  insert into public.discord_member_events(organization_id,server_id,discord_user_id,kind,role_ids_before,role_ids_after) values(p_org,p_server,uid,'rejoined',m.role_ids,roles);
 elsif m.role_ids is distinct from roles then
  insert into public.discord_member_events(organization_id,server_id,discord_user_id,kind,role_ids_before,role_ids_after) values(p_org,p_server,uid,'roles_changed',m.role_ids,roles);
 end if;
 return true;
end $$;
revoke all on function private.discord_member_apply(uuid,uuid,jsonb,boolean,uuid) from public,anon,authenticated;

-- Bot-API (service_role): 'member' = één gebeurtenis; 'sync' = genummerde pagina's van een volledige ledenlijst.
create function public.discord_member_operation(p_org uuid,p_client text,p_guild text,p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; sync uuid; page integer; item jsonb; tracked integer:=0; departed integer:=0;
begin
 select * into s from public.discord_bot_servers where organization_id=p_org and guild_id=p_guild for update;
 if s.id is null or s.client_id is distinct from p_client then return jsonb_build_object('error','server_unavailable'); end if;
 if p_op='member' then
  if jsonb_typeof(p_data->'present')<>'boolean' or jsonb_typeof(p_data->'member')<>'object' then return jsonb_build_object('error','invalid_config'); end if;
  return jsonb_build_object('recorded',true,'tracked',private.discord_member_apply(p_org,s.id,p_data->'member',(p_data->>'present')::boolean,null));
 elsif p_op='sync' then
  sync:=(p_data->>'sync_id')::uuid; page:=(p_data->>'page')::integer;
  if sync is null or page is null or page<0 or jsonb_typeof(p_data->'final')<>'boolean' or jsonb_typeof(p_data->'members')<>'array' or jsonb_array_length(p_data->'members')>200 then
   return jsonb_build_object('error','invalid_config'); end if;
  if page=0 then update public.discord_bot_servers set member_sync_id=sync,member_sync_pages=0 where id=s.id;
  elsif s.member_sync_id is distinct from sync or s.member_sync_pages<>page then return jsonb_build_object('error','sync_out_of_order'); end if;
  for item in select value from jsonb_array_elements(p_data->'members') loop
   if private.discord_member_apply(p_org,s.id,item,true,sync) then tracked:=tracked+1; end if;
  end loop;
  update public.discord_bot_servers set member_sync_pages=page+1 where id=s.id;
  if (p_data->>'final')::boolean then
   -- Alleen na een volledige, ononderbroken reeks pagina's: wie niet meer voorkwam, heeft de server verlaten.
   for item in select to_jsonb(m) from public.discord_members m where m.organization_id=p_org and m.server_id=s.id and m.in_guild and m.last_sync_id is distinct from sync loop
    perform private.discord_member_apply(p_org,s.id,jsonb_build_object('id',item->>'discord_user_id'),false,null); departed:=departed+1;
   end loop;
   update public.discord_bot_servers set member_sync_id=null,member_sync_pages=0,member_synced_at=now() where id=s.id;
  end if;
  return jsonb_build_object('recorded',true,'tracked',tracked,'departed',departed);
 end if;
 return jsonb_build_object('error','invalid_config');
exception when invalid_text_representation or check_violation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then return jsonb_build_object('error','invalid_config');
 when raise_exception then if sqlerrm='invalid_member' then return jsonb_build_object('error','invalid_config'); end if; raise;
end $$;
revoke all on function public.discord_member_operation(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.discord_member_operation(uuid,text,text,text,jsonb) to service_role;

-- Admin: terugkeer na vertrek goedkeuren (pas in stap 4 relevant voor toegang).
create function public.discord_member_rejoin_approve(p_org uuid,p_server uuid,p_user text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'role_mapping_forbidden'; end if;
 update public.discord_members set rejoin_pending=false,rejoin_approved_by=auth.uid(),rejoin_approved_at=now(),updated_at=now()
  where organization_id=p_org and server_id=p_server and discord_user_id=p_user and rejoin_pending and in_guild;
 if not found then return jsonb_build_object('error','not_pending'); end if;
 insert into public.discord_member_events(organization_id,server_id,discord_user_id,kind,actor_user_id) values(p_org,p_server,p_user,'rejoin_approved',auth.uid());
 return jsonb_build_object('saved',true);
end $$;
revoke all on function public.discord_member_rejoin_approve(uuid,uuid,text) from public,anon;
grant execute on function public.discord_member_rejoin_approve(uuid,uuid,text) to authenticated;

-- Admin: voorvertoning per CC-gebruiker. Toont wat de Discordrollen ZOUDEN geven; wijzigt niets.
create function public.discord_access_preview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.discord_bot_servers;
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'role_mapping_forbidden'; end if;
 select * into s from public.discord_bot_servers where organization_id=p_org order by created_at limit 1;
 return coalesce((select jsonb_agg(r order by r->>'name') from (
  select jsonb_build_object('userId',om.user_id,'name',coalesce(p.display_name,'Onbekend'),'currentRole',om.role,'status',om.status,
   'discordLinked',d.id is not null,'inGuild',dm.in_guild,'rejoinPending',coalesce(dm.rejoin_pending,false),
   'discordName',coalesce(dm.display_name,dm.username),
   'derived',case when om.role='admin' then 'admin_manual'
     when d.id is null then 'not_linked' when dm.discord_user_id is null then 'not_seen'
     when not dm.in_guild then 'left' when dm.rejoin_pending then 'rejoin_pending'
     else coalesce(best.target,'none') end,
   'profileName',best.profile_name,'sourceRole',best.role_name) r
  from public.organization_members om
  left join public.profiles p on p.id=om.user_id
  left join lateral (select private.web_ticket_requester_discord(om.user_id) id) d on true
  left join public.discord_members dm on dm.organization_id=p_org and dm.server_id=s.id and dm.discord_user_id=d.id
  left join lateral (
   select coalesce(ar.base_role::text,mp.base_role) target,ar.name profile_name,br.name role_name
   from public.discord_role_mappings mp
   left join public.organization_access_roles ar on ar.id=mp.access_role_id and ar.deleted_at is null
   left join public.discord_bot_roles br on br.organization_id=mp.organization_id and br.server_id=mp.server_id and br.role_id=mp.role_id
   where mp.organization_id=p_org and mp.server_id=s.id and mp.role_id=any(coalesce(dm.role_ids,'{}'))
    and coalesce(ar.base_role::text,mp.base_role) in ('volunteer','member','board')
   order by case coalesce(ar.base_role::text,mp.base_role) when 'board' then 3 when 'member' then 2 else 1 end desc,
    (mp.access_role_id is not null) desc,br.position desc nulls last limit 1) best on true
  where om.organization_id=p_org) x),'[]'::jsonb);
end $$;
revoke all on function public.discord_access_preview(uuid) from public,anon;
grant execute on function public.discord_access_preview(uuid) to authenticated;
