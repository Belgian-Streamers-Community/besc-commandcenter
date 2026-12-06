-- Streamkit fase 1: fundament voor de BESC mobiele streamkit (kits, status, gepubliceerde instellingen, opdrachtenwachtrij).
-- Standaard zonder effect: de kit-API staat achter BESC_STREAMKIT_ENABLED (standaard uit) en een eigen clientregister
-- (BESC_STREAMKIT_CLIENTS_JSON, sleutelprefix bsk_). Geen kijkerstoegang. Lezen alleen voor admins (RLS);
-- de kit-agent schrijft uitsluitend via public.streamkit_agent_operation (service_role).
-- Fase 1 kent één soort opdracht: 'ping' (verbindingstest). Instellingen publiceren volgt in fase 2, controleborden in fase 3.
create table public.streamkit_kits(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 name text not null check(length(btrim(name)) between 1 and 80),
 archived boolean not null default false,
 created_by uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id));
create table public.streamkit_status(
 organization_id uuid not null,
 kit_id uuid not null,
 client_id text not null check(client_id~'^[a-z0-9-]{3,64}$'),
 agent_version text check(length(agent_version)<=40),
 last_seen_at timestamptz not null,
 obs_connected boolean,
 streamerbot_connected boolean,
 live boolean,
 scene text check(length(scene)<=100),
 settings_version integer not null default 0 check(settings_version>=0),
 details jsonb not null default '{}' check(jsonb_typeof(details)='object' and pg_column_size(details)<=4096),
 primary key(organization_id,kit_id),
 foreign key(organization_id,kit_id) references public.streamkit_kits(organization_id,id) on delete cascade);
create table public.streamkit_settings(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 kit_id uuid not null,
 version integer not null check(version>0),
 data jsonb not null check(jsonb_typeof(data)='object'),
 published_by uuid,
 published_at timestamptz not null default now(),
 unique(organization_id,kit_id,version),
 foreign key(organization_id,kit_id) references public.streamkit_kits(organization_id,id) on delete cascade);
create table public.streamkit_commands(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 kit_id uuid not null,
 kind text not null check(kind in ('ping')),
 payload jsonb not null default '{}' check(jsonb_typeof(payload)='object'),
 state text not null default 'pending' check(state in ('pending','delivered','done','failed','expired')),
 requested_by uuid,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 delivered_at timestamptz,
 completed_at timestamptz,
 result jsonb check(result is null or (jsonb_typeof(result)='object' and pg_column_size(result)<=2048)),
 foreign key(organization_id,kit_id) references public.streamkit_kits(organization_id,id) on delete cascade);
create index streamkit_commands_kit on public.streamkit_commands(kit_id,created_at desc);
create index streamkit_commands_pending on public.streamkit_commands(kit_id,created_at) where state='pending';

do $$ declare tab text; begin
 foreach tab in array array['streamkit_kits','streamkit_status','streamkit_settings','streamkit_commands'] loop
  execute format('alter table public.%I enable row level security',tab);
  execute format('revoke all on public.%I from public,anon,authenticated',tab);
  execute format('grant all on public.%I to service_role',tab);
  execute format('grant select on public.%I to authenticated',tab);
  execute format('create policy org_admin_read on public.%I for select to authenticated using(private.is_org_admin(organization_id))',tab);
 end loop;
end $$;

-- Admin: kit toevoegen, hernoemen of archiveren. Een kit zonder geregistreerde sleutel kan niets.
create function public.streamkit_kit_save(p_org uuid,p_kit uuid,p_name text,p_archived boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.streamkit_kits; n text:=btrim(coalesce(p_name,''));
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'streamkit_forbidden'; end if;
 if length(n) not between 1 and 80 then return jsonb_build_object('error','invalid_name'); end if;
 if p_kit is null then
  insert into public.streamkit_kits(organization_id,name,created_by) values(p_org,n,auth.uid()) returning * into k;
  return jsonb_build_object('saved',true,'id',k.id,'created',true);
 end if;
 update public.streamkit_kits set name=n,archived=coalesce(p_archived,archived),updated_at=now()
  where organization_id=p_org and id=p_kit returning * into k;
 if k.id is null then return jsonb_build_object('error','kit_unavailable'); end if;
 if k.archived then update public.streamkit_commands set state='expired',completed_at=now()
  where organization_id=p_org and kit_id=p_kit and state in ('pending','delivered'); end if;
 return jsonb_build_object('saved',true,'id',k.id,'created',false);
end $$;
revoke all on function public.streamkit_kit_save(uuid,uuid,text,boolean) from public,anon;
grant execute on function public.streamkit_kit_save(uuid,uuid,text,boolean) to authenticated;

-- Admin: verbindingstest. De agent beantwoordt 'ping' zonder iets aan OBS of Streamer.bot te veranderen.
create function public.streamkit_command_request(p_org uuid,p_kit uuid,p_kind text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.streamkit_kits; open_count integer; cid uuid;
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'streamkit_forbidden'; end if;
 if p_kind is distinct from 'ping' then return jsonb_build_object('error','unsupported_command'); end if;
 select * into k from public.streamkit_kits where organization_id=p_org and id=p_kit for update;
 if k.id is null or k.archived then return jsonb_build_object('error','kit_unavailable'); end if;
 update public.streamkit_commands set state='expired',completed_at=now()
  where organization_id=p_org and kit_id=p_kit and state in ('pending','delivered') and expires_at<=now();
 select count(*) into open_count from public.streamkit_commands where organization_id=p_org and kit_id=p_kit and state in ('pending','delivered');
 if open_count>=10 then return jsonb_build_object('error','too_many_open_commands'); end if;
 insert into public.streamkit_commands(organization_id,kit_id,kind,requested_by,expires_at)
  values(p_org,p_kit,'ping',auth.uid(),now()+interval '2 minutes') returning id into cid;
 return jsonb_build_object('queued',true,'id',cid);
end $$;
revoke all on function public.streamkit_command_request(uuid,uuid,text) from public,anon;
grant execute on function public.streamkit_command_request(uuid,uuid,text) to authenticated;

-- Kit-agent (alleen via de server-API met service_role): status melden, instellingen ophalen, opdracht bevestigen.
create function public.streamkit_agent_operation(p_org uuid,p_kit uuid,p_client text,p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.streamkit_kits; s jsonb; latest integer; cmds jsonb; c public.streamkit_commands; ok boolean;
begin
 if p_client is null or p_client!~'^[a-z0-9-]{3,64}$' or jsonb_typeof(p_data) is distinct from 'object' then return jsonb_build_object('error','invalid_fields'); end if;
 select * into k from public.streamkit_kits where organization_id=p_org and id=p_kit;
 if k.id is null or k.archived then return jsonb_build_object('error','kit_unavailable'); end if;
 select coalesce(max(version),0) into latest from public.streamkit_settings where organization_id=p_org and kit_id=p_kit;
 if p_op='status' then
  s:=p_data->'status';
  if jsonb_typeof(s) is distinct from 'object'
   or (s ? 'agent_version' and (jsonb_typeof(s->'agent_version')<>'string' or length(s->>'agent_version')>40))
   or (s ? 'scene' and jsonb_typeof(s->'scene') not in ('string','null'))
   or (s ? 'scene' and length(s->>'scene')>100)
   or (s ? 'obs_connected' and jsonb_typeof(s->'obs_connected') not in ('boolean','null'))
   or (s ? 'streamerbot_connected' and jsonb_typeof(s->'streamerbot_connected') not in ('boolean','null'))
   or (s ? 'live' and jsonb_typeof(s->'live') not in ('boolean','null'))
   or (s ? 'settings_version' and (jsonb_typeof(s->'settings_version')<>'number' or (s->>'settings_version')::numeric<0 or (s->>'settings_version')::numeric>2147483647))
   or (s ? 'details' and (jsonb_typeof(s->'details')<>'object' or pg_column_size(s->'details')>4096))
  then return jsonb_build_object('error','invalid_fields'); end if;
  insert into public.streamkit_status(organization_id,kit_id,client_id,agent_version,last_seen_at,obs_connected,streamerbot_connected,live,scene,settings_version,details)
  values(p_org,p_kit,p_client,s->>'agent_version',now(),(s->>'obs_connected')::boolean,(s->>'streamerbot_connected')::boolean,(s->>'live')::boolean,
   s->>'scene',coalesce(floor((s->>'settings_version')::numeric)::integer,0),coalesce(s->'details','{}'))
  on conflict(organization_id,kit_id) do update set client_id=excluded.client_id,agent_version=excluded.agent_version,last_seen_at=excluded.last_seen_at,
   obs_connected=excluded.obs_connected,streamerbot_connected=excluded.streamerbot_connected,live=excluded.live,scene=excluded.scene,
   settings_version=excluded.settings_version,details=excluded.details;
  update public.streamkit_commands set state='expired',completed_at=now()
   where organization_id=p_org and kit_id=p_kit and state in ('pending','delivered') and expires_at<=now();
  if coalesce((p_data->>'receive_commands')::boolean,false) then
   with picked as (
    update public.streamkit_commands set state='delivered',delivered_at=now()
    where id in (select id from public.streamkit_commands where organization_id=p_org and kit_id=p_kit and state='pending' order by created_at limit 10 for update skip locked)
    returning id,kind,payload,created_at,expires_at)
   select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'payload',payload,'created_at',created_at,'expires_at',expires_at) order by created_at),'[]') into cmds from picked;
  else cmds:='[]'; end if;
  return jsonb_build_object('recorded',true,'settings_version',latest,'commands',cmds);
 elsif p_op='settings' then
  if latest=0 then return jsonb_build_object('version',0,'data',null); end if;
  return (select jsonb_build_object('version',version,'data',data,'published_at',published_at) from public.streamkit_settings
   where organization_id=p_org and kit_id=p_kit and version=latest);
 elsif p_op='ack' then
  if jsonb_typeof(p_data->'ok')<>'boolean' or (p_data ? 'result' and (jsonb_typeof(p_data->'result')<>'object' or pg_column_size(p_data->'result')>2048))
   or coalesce(p_data->>'command_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return jsonb_build_object('error','invalid_fields'); end if;
  ok:=(p_data->>'ok')::boolean;
  select * into c from public.streamkit_commands where organization_id=p_org and kit_id=p_kit and id=(p_data->>'command_id')::uuid for update;
  if c.id is null then return jsonb_build_object('error','command_unavailable'); end if;
  if c.state in ('done','failed') then return jsonb_build_object('recorded',true,'replay',true,'state',c.state); end if;
  if c.state<>'delivered' then return jsonb_build_object('error','command_unavailable'); end if;
  update public.streamkit_commands set state=case when ok then 'done' else 'failed' end,completed_at=now(),result=coalesce(p_data->'result','{}')
   where id=c.id returning * into c;
  return jsonb_build_object('recorded',true,'replay',false,'state',c.state);
 end if;
 return jsonb_build_object('error','invalid_fields');
end $$;
revoke all on function public.streamkit_agent_operation(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.streamkit_agent_operation(uuid,uuid,text,text,jsonb) to service_role;
