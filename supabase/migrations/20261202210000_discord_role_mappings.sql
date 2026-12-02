-- Discordrollen stap 2: koppeltabel Discordrol -> CC-toegang. Nog ZONDER effect op toegang (dat is stap 4).
-- Per rol: geen CC-toegang, een basisrol (Vrijwilliger/Crew/Bestuur) of een rechtenprofiel.
-- Admin en financiële rollen worden nooit via Discord gegeven. Alleen admins beheren de koppelingen.
create table public.discord_role_mappings(
 organization_id uuid not null,
 server_id uuid not null,
 role_id text not null check(role_id~'^[1-9][0-9]{16,19}$'),
 base_role text check(base_role in ('none','volunteer','member','board')),
 access_role_id uuid references public.organization_access_roles(id),
 version integer not null default 1,
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 primary key(organization_id,server_id,role_id),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade,
 constraint discord_role_mappings_one_target check((base_role is null)<>(access_role_id is null)));
create table public.discord_role_mapping_audit(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 server_id uuid not null,
 role_id text not null,
 action text not null check(action in ('save','clear')),
 base_role text,
 access_role_id uuid,
 actor_user_id uuid not null,
 created_at timestamptz not null default now(),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade);
create index discord_role_mapping_audit_server on public.discord_role_mapping_audit(server_id,created_at desc);
do $$ declare tab text; begin
 foreach tab in array array['discord_role_mappings','discord_role_mapping_audit'] loop
  execute format('alter table public.%I enable row level security',tab);
  execute format('revoke all on public.%I from public,anon,authenticated',tab);
  execute format('grant all on public.%I to service_role',tab);
  execute format('grant select on public.%I to authenticated',tab);
  execute format('create policy org_admin_read on public.%I for select to authenticated using(private.is_org_admin(organization_id))',tab);
 end loop;
end $$;

create function public.discord_role_mapping_save(p_org uuid,p_server uuid,p_role text,p_target text,p_version integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.discord_role_mappings; r public.discord_bot_roles; a public.organization_access_roles; base text; profile uuid;
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'role_mapping_forbidden'; end if;
 if p_role is null or p_role!~'^[1-9][0-9]{16,19}$' then return jsonb_build_object('error','invalid_mapping'); end if;
 select * into m from public.discord_role_mappings where organization_id=p_org and server_id=p_server and role_id=p_role for update;
 if coalesce(m.version,0)<>coalesce(p_version,0) then return jsonb_build_object('error','version_conflict'); end if;
 if p_target is null or p_target='' then
  if m.role_id is null then return jsonb_build_object('saved',true,'version',0); end if;
  delete from public.discord_role_mappings where organization_id=p_org and server_id=p_server and role_id=p_role;
  insert into public.discord_role_mapping_audit(organization_id,server_id,role_id,action,actor_user_id) values(p_org,p_server,p_role,'clear',auth.uid());
  return jsonb_build_object('saved',true,'version',0);
 end if;
 select * into r from public.discord_bot_roles where organization_id=p_org and server_id=p_server and role_id=p_role;
 if r.role_id is null then return jsonb_build_object('error','role_unknown'); end if;
 if r.managed then return jsonb_build_object('error','role_managed'); end if;
 if p_target in ('none','volunteer','member','board') then base:=p_target;
 elsif p_target~'^profile:[0-9a-f-]{36}$' then
  select * into a from public.organization_access_roles where id=substr(p_target,9)::uuid and organization_id=p_org and deleted_at is null;
  if a.id is null then return jsonb_build_object('error','profile_unavailable'); end if;
  if a.base_role::text='admin' or a.finance_role<>'none' or a.capabilities && array['manageUsers','manageIntegrations','manageFinance'] then return jsonb_build_object('error','profile_not_allowed'); end if;
  profile:=a.id;
 else return jsonb_build_object('error','invalid_mapping'); end if;
 insert into public.discord_role_mappings(organization_id,server_id,role_id,base_role,access_role_id,updated_by)
  values(p_org,p_server,p_role,base,profile,auth.uid())
 on conflict(organization_id,server_id,role_id) do update set base_role=excluded.base_role,access_role_id=excluded.access_role_id,
  version=public.discord_role_mappings.version+1,updated_by=excluded.updated_by,updated_at=now()
 returning * into m;
 insert into public.discord_role_mapping_audit(organization_id,server_id,role_id,action,base_role,access_role_id,actor_user_id) values(p_org,p_server,p_role,'save',base,profile,auth.uid());
 return jsonb_build_object('saved',true,'version',m.version);
exception when invalid_text_representation then return jsonb_build_object('error','invalid_mapping');
end $$;
revoke all on function public.discord_role_mapping_save(uuid,uuid,text,text,integer) from public,anon;
grant execute on function public.discord_role_mapping_save(uuid,uuid,text,text,integer) to authenticated;
