-- Discordrollen stap 1: de bot meldt de rollen van de server aan het Command Center.
-- Alleen een catalogus (naam, positie, kleur, beheerd door integratie); nog geen effect op CC-toegang.
create table public.discord_bot_roles(
 organization_id uuid not null,
 server_id uuid not null,
 role_id text not null check(role_id~'^[1-9][0-9]{16,19}$'),
 name text not null check(length(name) between 1 and 100),
 position integer not null check(position between 0 and 1000),
 color integer not null default 0 check(color between 0 and 16777215),
 managed boolean not null default false,
 reported_at timestamptz not null default now(),
 primary key(organization_id,server_id,role_id),
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id) on delete cascade);
alter table public.discord_bot_roles enable row level security;
revoke all on public.discord_bot_roles from public,anon,authenticated;
grant all on public.discord_bot_roles to service_role;
grant select on public.discord_bot_roles to authenticated;
create policy bot_manager_read on public.discord_bot_roles for select to authenticated using(private.can_manage_discord_bot(organization_id));

-- Volledige vervanging van de catalogus per melding; alleen via de bot-API (service_role).
create function public.discord_bot_role_report(p_org uuid,p_client text,p_guild text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; item jsonb; total integer;
begin
 select * into s from public.discord_bot_servers where organization_id=p_org and guild_id=p_guild for update;
 if s.id is null or s.client_id is distinct from p_client then return jsonb_build_object('error','server_unavailable'); end if;
 if jsonb_typeof(p_data->'roles')<>'array' then return jsonb_build_object('error','invalid_config'); end if;
 total:=jsonb_array_length(p_data->'roles');
 if total>250 then return jsonb_build_object('error','invalid_config'); end if;
 for item in select value from jsonb_array_elements(p_data->'roles') loop
  if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'id')<>'string' or item->>'id'!~'^[1-9][0-9]{16,19}$' or item->>'id'=p_guild
   or jsonb_typeof(item->'name')<>'string' or length(item->>'name') not between 1 and 100
   or jsonb_typeof(item->'position')<>'number' or jsonb_typeof(item->'color')<>'number' or jsonb_typeof(item->'managed')<>'boolean' then
   return jsonb_build_object('error','invalid_config'); end if;
 end loop;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_data->'roles'))<>total then return jsonb_build_object('error','invalid_config'); end if;
 delete from public.discord_bot_roles r where r.organization_id=p_org and r.server_id=s.id
  and not exists(select 1 from jsonb_array_elements(p_data->'roles') x where x.value->>'id'=r.role_id);
 insert into public.discord_bot_roles(organization_id,server_id,role_id,name,position,color,managed,reported_at)
  select p_org,s.id,x.value->>'id',x.value->>'name',(x.value->>'position')::integer,(x.value->>'color')::integer,(x.value->>'managed')::boolean,now()
  from jsonb_array_elements(p_data->'roles') x
 on conflict(organization_id,server_id,role_id) do update set name=excluded.name,position=excluded.position,color=excluded.color,managed=excluded.managed,reported_at=excluded.reported_at;
 return jsonb_build_object('recorded',true,'roles',total);
exception when invalid_text_representation or check_violation or numeric_value_out_of_range then return jsonb_build_object('error','invalid_config');
end $$;
revoke all on function public.discord_bot_role_report(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.discord_bot_role_report(uuid,text,text,jsonb) to service_role;
