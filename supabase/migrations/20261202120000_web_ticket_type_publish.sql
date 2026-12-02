-- Webtickets: een tickettype publiceren voor het webformulier zonder Discordpaneel.
-- Maakt alleen een onveranderlijke typerevisie van het huidige concept; geen Discordlevering.
create function private.ticket_type_publish_web(p_org uuid,p_server uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; t public.discord_ticket_types; rid uuid;
begin
 if auth.uid() is null or not private.can_manage_discord_bot(p_org) then raise exception 'discord_bot_forbidden'; end if;
 select * into s from public.discord_bot_servers where id=p_server and organization_id=p_org;
 if s.id is null then return jsonb_build_object('error','server_unavailable'); end if;
 select * into t from public.discord_ticket_types where id=nullif(p_data->>'id','')::uuid and server_id=s.id and organization_id=p_org for update;
 if t.id is null then return jsonb_build_object('error','invalid_config'); end if;
 if t.version<>(p_data->>'version')::integer then return jsonb_build_object('error','version_conflict'); end if;
 if t.archived or not t.active or coalesce((t.draft->>'active')::boolean,false) is not true or not coalesce(private.discord_type_valid(t.draft),false) then
  return jsonb_build_object('error','invalid_config'); end if;
 select id into rid from public.discord_ticket_type_revisions where type_id=t.id and version=t.version order by created_at desc limit 1;
 if rid is null then
  insert into public.discord_ticket_type_revisions(organization_id,server_id,type_id,version,payload) values(p_org,s.id,t.id,t.version,t.draft) returning id into rid;
 end if;
 insert into public.discord_bot_config_audit(organization_id,server_id,actor_user_id,action,version) values(p_org,s.id,auth.uid(),'type_publish_web',t.version);
 return jsonb_build_object('saved',true,'serverId',s.id,'id',t.id,'revisionId',rid,'version',t.version);
exception when invalid_text_representation or check_violation then return jsonb_build_object('error','invalid_config');
end $$;
revoke all on function private.ticket_type_publish_web(uuid,uuid,jsonb) from public,anon;
grant execute on function private.ticket_type_publish_web(uuid,uuid,jsonb) to authenticated;

create or replace function public.discord_bot_staff_action(p_org uuid,p_server uuid,p_op text,p_data jsonb) returns jsonb
language sql security invoker set search_path='' as $$
select case when p_op='type_publish_web' then private.ticket_type_publish_web(p_org,p_server,p_data)
 else private.discord_staff_action(p_org,p_server,p_op,p_data) end$$;
revoke all on function public.discord_bot_staff_action(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.discord_bot_staff_action(uuid,uuid,text,jsonb) to authenticated;
