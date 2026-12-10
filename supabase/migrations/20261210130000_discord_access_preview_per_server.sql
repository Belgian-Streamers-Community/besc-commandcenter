-- Rechtencontrole met meerdere Discordservers (testserver + echte BESC-server tijdens de DEV-fase).
-- De voorvertoning "Toegang via Discord" krijgt een optionele server; zonder server blijft het gedrag gelijk (oudste server).
-- Alleen de voorvertoning wijzigt; koppelingen, ledensync en rolgebaseerde toegang werkten al per server.
drop function public.discord_access_preview(uuid);
create function public.discord_access_preview(p_org uuid, p_server uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.discord_bot_servers;
begin
 if auth.uid() is null or not private.is_org_admin(p_org) then raise exception 'role_mapping_forbidden'; end if;
 if p_server is null then
  select * into s from public.discord_bot_servers where organization_id=p_org order by created_at limit 1;
 else
  select * into s from public.discord_bot_servers where organization_id=p_org and id=p_server;
  if s.id is null then return '[]'::jsonb; end if;
 end if;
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
revoke all on function public.discord_access_preview(uuid,uuid) from public,anon;
grant execute on function public.discord_access_preview(uuid,uuid) to authenticated;
