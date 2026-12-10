-- Tickets lopen volledig via het Command Center (webtickets). De vroegere Discord-ticketwerking verdwijnt:
-- V1-intake met privéthreads, berichtsynchronisatie en thread-leveringen, en V2 met panelen, intake-intenties
-- en configuratieleveringen. Bestaande (gesloten) Discordtickets blijven als historiek leesbaar.
-- Blijft: tickettypes en -revisies (webformulier), runtimemelding (installatie + tekstkanalen), rollen, leden,
-- meldingenwachtrij (DM's en teammeldingen) en de bewaartermijn van gesloten tickets.

-- 1. Triggers die alleen de oude Discordwerking bedienden.
drop trigger if exists discord_intents_ticket_purge on public.support_tickets;
drop trigger if exists discord_intake_transcript on public.support_tickets;
drop trigger if exists discord_type_configuration_revision on public.discord_ticket_types;
drop trigger if exists discord_server_configuration_revision on public.discord_bot_servers;
drop function private.discord_cleanup_intents();
drop function private.enqueue_discord_intake_transcript();
drop function private.discord_server_configuration_revision();

-- 2. Oude bot-API's voor tickets (V1) en herstel van thread-leveringen.
drop function public.ticket_bot_operation(uuid,text,text,text,jsonb);
drop function public.ticket_bot_operation_v1(uuid,text,text,text,jsonb);
drop function public.ticket_retry_cleanup(uuid);
drop function private.ticket_retry_cleanup(uuid);

-- 3. Bewaartermijn: gesloten tickets na purge_at verwijderen (berichten, audit en meldingen volgen via cascade).
drop function public.purge_support_tickets_v1();
create or replace function public.purge_support_tickets() returns integer language plpgsql security invoker set search_path='' as $$
declare removed integer;
begin
 with gone as (delete from public.support_tickets where id in (
   select id from public.support_tickets where purge_at<=now() and status='closed' order by purge_at limit 100 for update skip locked) returning 1)
 select count(*) into removed from gone;
 return removed;
end $$;
revoke all on function public.purge_support_tickets() from public,anon,authenticated;
grant execute on function public.purge_support_tickets() to service_role;

-- 4. Bot-runtime: alleen nog de melding van installatie en tekstkanalen (kanaalcatalogus voor het meldingskanaal).
create or replace function public.discord_bot_operation(p_org uuid,p_client text,p_guild text,p_op text,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare s public.discord_bot_servers; item record;
begin
 select * into s from public.discord_bot_servers where organization_id=p_org and guild_id=p_guild for update;
 if s.id is null then return jsonb_build_object('error','server_unavailable'); end if;
 if p_op<>'report' then return jsonb_build_object('error','invalid_config'); end if;
 if s.application_id is null or p_data->>'application_id' is distinct from s.application_id or p_data->>'installed'<>'true' then return jsonb_build_object('error','server_unavailable'); end if;
 update public.discord_bot_servers set runtime_version=p_data->>'runtime_version',features=array(select jsonb_array_elements_text(coalesce(p_data->'features','[]'))),last_report_at=now(),client_id=p_client where id=s.id;
 delete from public.discord_bot_channels where server_id=s.id and not(channel_id in(select value->>'id' from jsonb_array_elements(p_data->'channels')));
 for item in select value from jsonb_array_elements(p_data->'channels') loop
  insert into public.discord_bot_channels(organization_id,server_id,channel_id,name,channel_type) values(p_org,s.id,item.value->>'id',item.value->>'name',0)
   on conflict(organization_id,server_id,channel_id) do update set name=excluded.name;
 end loop;
 return jsonb_build_object('recorded',true);
end $$;
revoke all on function public.discord_bot_operation(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.discord_bot_operation(uuid,text,text,text,jsonb) to service_role;

-- 5. Botbeheer: alleen nog servers en tickettypes (publiceren op het webformulier blijft via type_publish_web).
create or replace function private.discord_staff_action(p_org uuid,p_server uuid,p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers; t public.discord_ticket_types; payload jsonb; target uuid;
begin
 if auth.uid() is null or not private.can_manage_discord_bot(p_org) then raise exception 'discord_bot_forbidden'; end if;
 if p_op='server_create' then
  if length(p_data->>'name') not between 1 and 80 or p_data->>'guildId'!~'^[1-9][0-9]{16,19}$' or p_data->>'applicationId'!~'^[1-9][0-9]{16,19}$' then return jsonb_build_object('error','invalid_config'); end if;
  if exists(select 1 from public.discord_bot_servers where guild_id=p_data->>'guildId') then return jsonb_build_object('error','guild_conflict'); end if;
  insert into public.discord_bot_servers(organization_id,guild_id,application_id,name) values(p_org,p_data->>'guildId',p_data->>'applicationId',p_data->>'name') returning * into s;
 else
  select * into s from public.discord_bot_servers where id=p_server and organization_id=p_org for update;
  if s.id is null then return jsonb_build_object('error','server_unavailable'); end if;
  if p_op='server_save' then
   if s.version<>(p_data->>'version')::integer then return jsonb_build_object('error','version_conflict'); end if;
   if length(p_data->>'name') not between 1 and 80 or p_data->>'applicationId'!~'^[1-9][0-9]{16,19}$' then return jsonb_build_object('error','invalid_config'); end if;
   if s.application_id is not null and s.application_id<>p_data->>'applicationId' then return jsonb_build_object('error','invalid_config'); end if;
   update public.discord_bot_servers set name=p_data->>'name',application_id=p_data->>'applicationId',version=version+1 where id=s.id returning * into s;
  elsif p_op in ('type_save','type_archive','type_duplicate') then
   target:=nullif(p_data->>'id','')::uuid;
   if target is not null then
    select * into t from public.discord_ticket_types where id=target and server_id=s.id and organization_id=p_org for update;
    if t.id is null then return jsonb_build_object('error','invalid_config'); end if;
    if t.version<>(p_data->>'version')::integer then return jsonb_build_object('error','version_conflict'); end if;
   end if;
   if p_op='type_archive' then
    if t.legacy then return jsonb_build_object('error','legacy_required'); end if;
    update public.discord_ticket_types set archived=true,active=false,version=version+1 where id=t.id;
   elsif p_op='type_duplicate' then
    payload:=t.draft||jsonb_build_object('active',false,'name',left(t.draft->>'name',70)||' (kopie)');
    insert into public.discord_ticket_types(organization_id,server_id,draft) values(p_org,s.id,payload) returning id into target;
   else
    payload:=p_data->'draft'; if not coalesce(private.discord_type_valid(payload),false) then return jsonb_build_object('error','invalid_config'); end if;
    if t.legacy and (payload->>'active'<>'true' or payload->>'eligibility'<>'everyone' or payload->>'parentChannelId'<>s.legacy_parent_channel_id) then return jsonb_build_object('error','legacy_required'); end if;
    if target is null then insert into public.discord_ticket_types(organization_id,server_id,draft,active) values(p_org,s.id,payload,(payload->>'active')::boolean) returning id into target;
    else update public.discord_ticket_types set draft=payload,active=(payload->>'active')::boolean,version=version+1 where id=target; end if;
   end if;
  else return jsonb_build_object('error','invalid_config'); end if;
 end if;
 insert into public.discord_bot_config_audit(organization_id,server_id,actor_user_id,action,version) values(p_org,s.id,auth.uid(),p_op,s.version);
 return jsonb_build_object('saved',true,'serverId',s.id,'id',target,'version',s.version);
exception when unique_violation then return jsonb_build_object('error','guild_conflict'); when invalid_text_representation or check_violation then return jsonb_build_object('error','invalid_config');
end $$;

-- 6. Ticketbehandeling: oude Discordtickets zijn historiek (alleen lezen); geen thread-leveringen meer.
create or replace function private.ticket_staff_action(p_org uuid,p_ticket uuid,p_version integer,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.support_tickets; actor uuid:=auth.uid(); new_status text; old_status text;
begin
 if actor is null or not private.ticket_staff(p_org,actor) then raise exception 'ticket_forbidden' using errcode='42501'; end if;
 select * into t from public.support_tickets where organization_id=p_org and id=p_ticket for update;
 if t.id is null then return jsonb_build_object('error','ticket_unavailable'); end if;
 if t.version<>p_version then return jsonb_build_object('error','version_conflict'); end if;
 if t.channel<>'web' then return jsonb_build_object('error','legacy_read_only'); end if;
 if t.status='closed' then return jsonb_build_object('error','ticket_closed'); end if;
 old_status:=t.status;
 if p_action='assign' then
  if p_data->>'assigned_to' is not null and not private.ticket_staff(p_org,(p_data->>'assigned_to')::uuid) then return jsonb_build_object('error','assignee_forbidden'); end if;
  update public.support_tickets set assigned_to=(p_data->>'assigned_to')::uuid where id=t.id;
 elsif p_action in ('internal','reply') then
  if length(p_data->>'content') not between 1 and 4000 or p_data->>'content' is null then return jsonb_build_object('error','invalid_content'); end if;
  insert into public.support_ticket_messages(organization_id,ticket_id,direction,author_user_id,content)
   values(p_org,t.id,case when p_action='internal' then 'internal' else 'staff' end,actor,p_data->>'content');
  if p_action='reply' and coalesce(p_data->>'await_requester','false')='true' then
   update public.support_tickets set status='waiting_requester' where id=t.id;
  end if;
 elsif p_action='status' then
  new_status:=p_data->>'status';
  if new_status is null or new_status not in ('open','in_progress','waiting_requester','closed') then return jsonb_build_object('error','invalid_status'); end if;
  update public.support_tickets set status=new_status,closed_at=case when new_status='closed' then now() else null end where id=t.id;
 else return jsonb_build_object('error','invalid_action'); end if;
 update public.support_tickets set version=version+1 where id=t.id returning * into t;
 if t.status is distinct from old_status and t.status in ('waiting_requester','closed') then
  perform private.enqueue_ticket_notification(t,'requester_dm',case when t.status='closed' then 'closed' else 'awaiting_requester' end);
 end if;
 insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(p_org,t.id,actor,p_action);
 return jsonb_build_object('ticketId',t.id,'version',t.version);
end $$;

-- 7. Tabellen van de oude Discordwerking (de inhoud is vooraf geëxporteerd).
alter table public.discord_ticket_panels drop constraint panel_current_revision_binding;
drop table public.discord_bot_config_deliveries;
drop table public.discord_ticket_intents;
drop table public.discord_ticket_panel_revisions;
drop table public.discord_ticket_panels;
drop table public.support_ticket_deliveries;
drop table public.support_ticket_idempotency;
drop table public.support_ticket_rate_limits;
-- Pas na het paneeltabel: de configuratierevisietrigger hing ook aan de panelen.
drop function private.discord_child_configuration_revision();

-- 8. Herstel: het team kon de meldingen bij een webticket niet lezen (de leesregel riep private.ticket_staff aan,
--    die alleen voor service_role uitvoerbaar is). private.can_manage_tickets doet dezelfde controle voor de ingelogde gebruiker.
drop policy "ticket staff read notifications" on public.support_ticket_notifications;
create policy "ticket staff read notifications" on public.support_ticket_notifications for select to authenticated
 using (private.can_manage_tickets(organization_id));
