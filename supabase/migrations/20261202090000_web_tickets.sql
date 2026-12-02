-- Webtickets: tickets worden ingediend en behandeld in het Command Center, zonder Discord-thread.
-- De melder logt in (Discord gekoppeld) en ziet uitsluitend eigen tickets. Discord wordt enkel nog
-- gebruikt voor een DM aan de melder (antwoord nodig / afgesloten) en een korte melding in één vast
-- staff-kanaal. Bestaande Discord-tickets (channel='discord') werken ongewijzigd verder.
begin;

-- 1. Tickets: kanaal web of discord.
alter table public.support_tickets
 add column channel text not null default 'discord' check(channel in ('discord','web')),
 add column requester_user_id uuid references public.profiles(id) on delete set null,
 add column server_id uuid,
 add column web_request_id uuid;
alter table public.support_tickets alter column client_id drop not null, alter column parent_channel_id drop not null;
alter table public.support_tickets drop constraint support_tickets_link_status_check;
alter table public.support_tickets add constraint support_tickets_link_status_check check(link_status in ('pending','linked','failed','uncertain','none'));
alter table public.support_tickets add constraint support_tickets_channel_shape check(
 (channel='discord' and client_id is not null and parent_channel_id is not null and link_status<>'none' and web_request_id is null)
 or (channel='web' and link_status='none' and thread_id is null and parent_channel_id is null and server_id is not null));
alter table public.support_tickets add constraint support_tickets_server_org foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id);
create unique index support_tickets_web_request on public.support_tickets(requester_user_id,web_request_id) where web_request_id is not null;
create index support_tickets_web_requester on public.support_tickets(requester_user_id,created_at desc) where channel='web';

-- 2. Vast staff-kanaal per Discordserver voor ticketmeldingen (geen kanaal per ticket).
alter table public.discord_bot_servers add column ticket_notice_channel_id text check(ticket_notice_channel_id ~ '^[1-9][0-9]{16,19}$');

-- 3. Wachtrij voor meldingen die de bot verstuurt.
create table public.support_ticket_notifications(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 ticket_id uuid not null,
 server_id uuid not null,
 guild_id text not null check(guild_id ~ '^[1-9][0-9]{16,19}$'),
 kind text not null check(kind in ('requester_dm','staff_notice')),
 reason text not null check(reason in ('new_ticket','requester_reply','awaiting_requester','closed')),
 recipient_discord_id text check(recipient_discord_id ~ '^[1-9][0-9]{16,19}$'),
 channel_id text check(channel_id ~ '^[1-9][0-9]{16,19}$'),
 subject text not null check(length(subject) between 1 and 160),
 sequence bigint generated always as identity,
 state text not null default 'pending' check(state in ('pending','leased','delivered','failed')),
 lease_token uuid, worker_id text, leased_until timestamptz,
 attempts integer not null default 0, next_attempt_at timestamptz not null default now(),
 last_error text check(length(last_error)<=120), created_at timestamptz not null default now(), delivered_at timestamptz,
 check((kind='requester_dm' and recipient_discord_id is not null and channel_id is null) or (kind='staff_notice' and channel_id is not null and recipient_discord_id is null)),
 foreign key(organization_id,ticket_id) references public.support_tickets(organization_id,id) on delete cascade,
 foreign key(organization_id,server_id) references public.discord_bot_servers(organization_id,id)
);
create index support_ticket_notifications_claim on public.support_ticket_notifications(organization_id,guild_id,sequence) where state in ('pending','leased');
create index support_ticket_notifications_ticket on public.support_ticket_notifications(organization_id,ticket_id);
alter table public.support_ticket_notifications enable row level security;
revoke all on public.support_ticket_notifications from public,anon,authenticated;
grant select on public.support_ticket_notifications to authenticated;
create policy "ticket staff read notifications" on public.support_ticket_notifications for select to authenticated
 using (private.ticket_staff(organization_id,auth.uid()));
grant select,insert,update on public.support_ticket_notifications to service_role;

create function private.enqueue_ticket_notification(p_ticket public.support_tickets,p_kind text,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare s public.discord_bot_servers;
begin
 if p_ticket.channel<>'web' or p_ticket.server_id is null then return; end if;
 select * into s from public.discord_bot_servers where organization_id=p_ticket.organization_id and id=p_ticket.server_id;
 if s.id is null then return; end if;
 if p_kind='requester_dm' then
  insert into public.support_ticket_notifications(organization_id,ticket_id,server_id,guild_id,kind,reason,recipient_discord_id,subject)
   values(p_ticket.organization_id,p_ticket.id,s.id,s.guild_id,'requester_dm',p_reason,p_ticket.requester_discord_id,p_ticket.subject);
 elsif s.ticket_notice_channel_id is not null then
  insert into public.support_ticket_notifications(organization_id,ticket_id,server_id,guild_id,kind,reason,channel_id,subject)
   values(p_ticket.organization_id,p_ticket.id,s.id,s.guild_id,'staff_notice',p_reason,s.ticket_notice_channel_id,p_ticket.subject);
 end if;
end $$;
revoke all on function private.enqueue_ticket_notification(public.support_tickets,text,text) from public,anon,authenticated;

-- 4. Melder: Discord-ID uitsluitend uit de echte Discord-login (auth.identities), nooit uit het profiel,
--    want het profielveld discord_user_id kan de gebruiker zelf wijzigen.
create function private.web_ticket_requester_discord(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
 select i.provider_id from auth.identities i where i.user_id=p_user and i.provider='discord'
  and i.provider_id ~ '^[1-9][0-9]{16,19}$' order by i.provider_id limit 1
$$;
revoke all on function private.web_ticket_requester_discord(uuid) from public,anon,authenticated;

create function public.web_ticket_types() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'revisionId',r.id,'typeId',t.id,'name',r.payload->>'name','description',r.payload->>'description',
   'formTitle',r.payload->>'formTitle','subjectQuestionId',r.payload->>'subjectQuestionId','questions',r.payload->'questions')
   order by (r.payload->>'sortOrder')::integer,r.payload->>'name')
  from public.discord_ticket_types t
  join lateral (select * from public.discord_ticket_type_revisions rv where rv.type_id=t.id order by rv.version desc limit 1) r on true
  where t.active and not t.archived and coalesce((r.payload->>'active')::boolean,true)),'[]'::jsonb);
end $$;

create function public.web_ticket_create(p_revision uuid,p_answers jsonb,p_message text,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); discord text; r public.discord_ticket_type_revisions; s public.discord_bot_servers;
 answers jsonb; subject text; msg text:=nullif(btrim(coalesce(p_message,'')),''); t public.support_tickets; existing uuid;
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 discord:=private.web_ticket_requester_discord(uid);
 if discord is null then return jsonb_build_object('error','discord_required'); end if;
 if p_request is null then return jsonb_build_object('error','invalid_request'); end if;
 select id into existing from public.support_tickets where requester_user_id=uid and web_request_id=p_request;
 if existing is not null then return jsonb_build_object('ticketId',existing); end if;
 select rv.* into r from public.discord_ticket_type_revisions rv join public.discord_ticket_types tt on tt.id=rv.type_id
  where rv.id=p_revision and tt.active and not tt.archived
   and rv.version=(select max(x.version) from public.discord_ticket_type_revisions x where x.type_id=rv.type_id);
 if r.id is null then return jsonb_build_object('error','type_unavailable'); end if;
 select * into s from public.discord_bot_servers where organization_id=r.organization_id and id=r.server_id;
 begin answers:=private.discord_answers(r.payload,coalesce(p_answers,'{}'::jsonb));
 exception when others then return jsonb_build_object('error','invalid_answers'); end;
 if msg is not null and length(msg)>4000 then return jsonb_build_object('error','invalid_content'); end if;
 if (select count(*) from public.support_tickets where requester_user_id=uid and channel='web' and status<>'closed')>=5 then return jsonb_build_object('error','too_many_open'); end if;
 if (select count(*) from public.support_tickets where requester_user_id=uid and channel='web' and created_at>now()-interval '1 hour')>=5 then return jsonb_build_object('error','rate_limited'); end if;
 subject:=left(nullif(btrim(coalesce(answers->>(r.payload->>'subjectQuestionId'),'')),''),160);
 subject:=coalesce(subject,left(r.payload->>'name',160));
 insert into public.support_tickets(organization_id,client_id,guild_id,requester_discord_id,subject,parent_channel_id,link_status,channel,requester_user_id,server_id,web_request_id,type_id,type_revision_id,intake_snapshot,intake_answers)
  values(r.organization_id,s.client_id,s.guild_id,discord,subject,null,'none','web',uid,s.id,p_request,r.type_id,r.id,r.payload,answers) returning * into t;
 if msg is not null then
  insert into public.support_ticket_messages(organization_id,ticket_id,direction,author_discord_id,author_user_id,content,source_message_id)
   values(t.organization_id,t.id,'requester',discord,uid,msg,'web:'||p_request::text);
 end if;
 insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(t.organization_id,t.id,uid,'created');
 perform private.enqueue_ticket_notification(t,'staff_notice','new_ticket');
 return jsonb_build_object('ticketId',t.id);
end $$;

create function public.web_ticket_reply(p_ticket uuid,p_content text,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t public.support_tickets; msg text:=btrim(coalesce(p_content,'')); message uuid;
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 if p_request is null or length(msg) not between 1 and 4000 then return jsonb_build_object('error','invalid_content'); end if;
 select * into t from public.support_tickets where id=p_ticket and requester_user_id=uid and channel='web' for update;
 if t.id is null then return jsonb_build_object('error','ticket_unavailable'); end if;
 if t.status='closed' then return jsonb_build_object('error','ticket_closed'); end if;
 if (select count(*) from public.support_ticket_messages where ticket_id=t.id and author_user_id=uid and created_at>now()-interval '10 minutes')>=20 then return jsonb_build_object('error','rate_limited'); end if;
 insert into public.support_ticket_messages(organization_id,ticket_id,direction,author_discord_id,author_user_id,content,source_message_id)
  values(t.organization_id,t.id,'requester',t.requester_discord_id,uid,msg,'web:'||p_request::text)
  on conflict(ticket_id,source_message_id) do nothing returning id into message;
 if message is null then return jsonb_build_object('ticketId',t.id); end if;
 update public.support_tickets set status=case when status='waiting_requester' then 'in_progress' else status end,version=version+1 where id=t.id returning * into t;
 insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(t.organization_id,t.id,uid,'requester_message');
 perform private.enqueue_ticket_notification(t,'staff_notice','requester_reply');
 return jsonb_build_object('ticketId',t.id,'messageId',message);
end $$;

create function public.web_ticket_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 return jsonb_build_object('discordLinked',private.web_ticket_requester_discord(uid) is not null,
  'tickets',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'typeName',t.intake_snapshot->>'name','createdAt',t.created_at,'closedAt',t.closed_at,
   'lastMessageAt',(select max(m.created_at) from public.support_ticket_messages m where m.ticket_id=t.id and m.direction<>'internal')) order by t.created_at desc)
   from public.support_tickets t where t.requester_user_id=uid and t.channel='web'),'[]'::jsonb));
end $$;

create function public.web_ticket_get(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t public.support_tickets;
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501'; end if;
 select * into t from public.support_tickets where id=p_ticket and requester_user_id=uid and channel='web';
 if t.id is null then return jsonb_build_object('error','ticket_unavailable'); end if;
 -- Interne notities en de identiteit van medewerkers blijven afgeschermd.
 return jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'createdAt',t.created_at,'closedAt',t.closed_at,
  'typeName',t.intake_snapshot->>'name',
  'intake',coalesce((select jsonb_agg(jsonb_build_object('label',q->>'label','value',
     case when jsonb_typeof(t.intake_answers->(q->>'id'))='array'
      then (select string_agg(coalesce((select o->>'label' from jsonb_array_elements(q->'options') o where o->>'value'=v),v),', ') from jsonb_array_elements_text(t.intake_answers->(q->>'id')) v)
      else t.intake_answers->>(q->>'id') end))
    from jsonb_array_elements(t.intake_snapshot->'questions') q),'[]'::jsonb),
  'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'from',case when m.direction='requester' then 'requester' else 'team' end,'content',m.content,'createdAt',m.created_at) order by m.created_at,m.id)
    from public.support_ticket_messages m where m.ticket_id=t.id and m.direction<>'internal'),'[]'::jsonb));
end $$;

revoke all on function public.web_ticket_types(),public.web_ticket_create(uuid,jsonb,text,uuid),public.web_ticket_reply(uuid,text,uuid),public.web_ticket_list(),public.web_ticket_get(uuid) from public,anon;
grant execute on function public.web_ticket_types(),public.web_ticket_create(uuid,jsonb,text,uuid),public.web_ticket_reply(uuid,text,uuid),public.web_ticket_list(),public.web_ticket_get(uuid) to authenticated;

-- 5. Medewerkers: webtickets zonder thread; DM bij "wacht op melder" en bij afsluiten.
create or replace function private.ticket_staff_action(p_org uuid,p_ticket uuid,p_version integer,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.support_tickets; message uuid; actor uuid:=auth.uid(); new_status text; old_status text;
begin
 if actor is null or not private.ticket_staff(p_org,actor) then raise exception 'ticket_forbidden' using errcode='42501'; end if;
 select * into t from public.support_tickets where organization_id=p_org and id=p_ticket for update;
 if t.id is null then return jsonb_build_object('error','ticket_unavailable'); end if;
 if t.version<>p_version then return jsonb_build_object('error','version_conflict'); end if;
 if t.status='closed' and p_action<>'recover' then return jsonb_build_object('error','ticket_closed'); end if;
 old_status:=t.status;
 if p_action='assign' then
  if p_data->>'assigned_to' is not null and not private.ticket_staff(p_org,(p_data->>'assigned_to')::uuid) then return jsonb_build_object('error','assignee_forbidden'); end if;
  update public.support_tickets set assigned_to=(p_data->>'assigned_to')::uuid where id=t.id;
 elsif p_action in ('internal','reply') then
  if length(p_data->>'content') not between 1 and 4000 or p_data->>'content' is null then return jsonb_build_object('error','invalid_content'); end if;
  if p_action='reply' and t.channel='discord' and t.link_status<>'linked' then return jsonb_build_object('error','thread_unavailable'); end if;
  insert into public.support_ticket_messages(organization_id,ticket_id,direction,author_user_id,content)
   values(p_org,t.id,case when p_action='internal' then 'internal' else 'staff' end,actor,p_data->>'content') returning id into message;
  if p_action='reply' and t.channel='discord' then
   insert into public.support_ticket_deliveries(organization_id,ticket_id,message_id,client_id,guild_id,parent_channel_id,kind,payload)
    values(p_org,t.id,message,t.client_id,t.guild_id,t.parent_channel_id,'send_message',jsonb_build_object('message_id',message,'content',p_data->>'content'));
  elsif p_action='reply' and t.channel='web' and coalesce(p_data->>'await_requester','false')='true' then
   update public.support_tickets set status='waiting_requester' where id=t.id;
  end if;
 elsif p_action='status' then
  new_status:=p_data->>'status';
  if new_status is null or new_status not in ('open','in_progress','waiting_requester','closed') then return jsonb_build_object('error','invalid_status'); end if;
  if new_status='closed' and t.channel='discord' then
   -- Pending replies retain their order. Closure is delivered only after them.
   insert into public.support_ticket_deliveries(organization_id,ticket_id,client_id,guild_id,parent_channel_id,kind)
    values(p_org,t.id,t.client_id,t.guild_id,t.parent_channel_id,'close_thread');
  end if;
  update public.support_tickets set status=new_status,closed_at=case when new_status='closed' then now() else null end where id=t.id;
 elsif p_action='recover' then
  -- A human requests reconciliation, never a blind resend.
  update public.support_ticket_deliveries set state='uncertain',attempts=0,next_attempt_at=now(),lease_token=null,worker_id=null,leased_until=null
   where ticket_id=t.id and state in ('failed','uncertain');
 else return jsonb_build_object('error','invalid_action'); end if;
 update public.support_tickets set version=version+1 where id=t.id returning * into t;
 if t.channel='web' and t.status is distinct from old_status and t.status in ('waiting_requester','closed') then
  perform private.enqueue_ticket_notification(t,'requester_dm',case when t.status='closed' then 'closed' else 'awaiting_requester' end);
 end if;
 insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(p_org,t.id,actor,p_action);
 return jsonb_build_object('ticketId',t.id,'version',t.version);
end $$;

create function public.set_ticket_notice_channel(p_org uuid,p_server uuid,p_channel text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.can_manage_discord_bot(p_org) then raise exception 'ticket_forbidden' using errcode='42501'; end if;
 if p_channel is not null and not exists(select 1 from public.discord_bot_channels c where c.organization_id=p_org and c.server_id=p_server and c.channel_id=p_channel) then
  return jsonb_build_object('error','channel_unknown');
 end if;
 update public.discord_bot_servers set ticket_notice_channel_id=p_channel where organization_id=p_org and id=p_server;
 if not found then return jsonb_build_object('error','server_unknown'); end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.set_ticket_notice_channel(uuid,uuid,text) from public,anon;
grant execute on function public.set_ticket_notice_channel(uuid,uuid,text) to authenticated;

-- 6. Bot: meldingen ophalen en bevestigen (alleen service_role via de geauthenticeerde bot-API).
create function public.ticket_notification_operation(p_org uuid,p_guild text,p_op text,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare n public.support_ticket_notifications; item record; claimed jsonb:='[]';
begin
 if p_op not in ('claim','complete','fail') then raise exception 'invalid_operation'; end if;
 if p_op='claim' then
  update public.support_ticket_notifications set state='pending',lease_token=null,worker_id=null,leased_until=null,last_error='lease_expired'
   where organization_id=p_org and guild_id=p_guild and state='leased' and leased_until<=now();
  for item in select q.* from public.support_ticket_notifications q
   where q.organization_id=p_org and q.guild_id=p_guild and q.state='pending' and q.next_attempt_at<=now() and q.attempts<6
   order by q.sequence for update skip locked limit 10 loop
   update public.support_ticket_notifications set state='leased',lease_token=gen_random_uuid(),worker_id=p_data->>'worker_id',leased_until=now()+interval '60 seconds',attempts=attempts+1
    where id=item.id returning * into n;
   claimed:=claimed||jsonb_build_array(jsonb_build_object('id',n.id,'ticketId',n.ticket_id,'kind',n.kind,'reason',n.reason,
    'recipientDiscordId',n.recipient_discord_id,'channelId',n.channel_id,'subject',n.subject,'leaseToken',n.lease_token,'leasedUntil',n.leased_until));
  end loop;
  return jsonb_build_object('notifications',claimed);
 end if;
 select * into n from public.support_ticket_notifications where id=(p_data->>'notification_id')::uuid and organization_id=p_org and guild_id=p_guild for update;
 if n.id is null then return jsonb_build_object('error','notification_unavailable'); end if;
 if n.state<>'leased' or n.lease_token is distinct from (p_data->>'lease_token')::uuid or n.worker_id is distinct from p_data->>'worker_id' then return jsonb_build_object('error','lease_conflict'); end if;
 if p_op='complete' then
  update public.support_ticket_notifications set state='delivered',delivered_at=now(),lease_token=null,leased_until=null,last_error=null where id=n.id;
 else
  -- Een geweigerde DM (melder blokkeert DM's) is definitief; herhalen helpt niet.
  update public.support_ticket_notifications set state=case when coalesce((p_data->>'permanent')::boolean,false) or n.attempts>=6 then 'failed' else 'pending' end,
   last_error=left(p_data->>'error_code',120),next_attempt_at=now()+make_interval(secs=>least(3600,power(2,n.attempts)::integer*30)),
   lease_token=null,worker_id=null,leased_until=null where id=n.id;
 end if;
 return jsonb_build_object('recorded',true);
end $$;
revoke all on function public.ticket_notification_operation(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ticket_notification_operation(uuid,text,text,jsonb) to service_role;

-- 7. Werkoverzicht: kanaal tonen (kolom achteraan toegevoegd; rechten blijven).
create or replace view public.support_tickets_workspace with(security_invoker=true) as
 select t.id,t.organization_id,t.subject,t.status,t.link_status,t.created_at,
  a.archived_at,coalesce(a.version,0::bigint) as archive_version,t.channel
 from public.support_tickets t left join public.workspace_record_archives a
 on a.organization_id=t.organization_id and a.entity_type='ticket' and a.record_id=t.id;

notify pgrst,'reload schema';
commit;
