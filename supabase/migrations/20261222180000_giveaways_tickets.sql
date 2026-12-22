-- Give-aways stap C: de winnaar meldt zich via een webticket (besluit Linda 22/12/2026).
-- Een ticket maakt nooit vanzelf iemand winnaar: het team koppelt, bestuur/admin geeft de code vrij, de winnaar opent ze zelf.
begin;
select private.f1_lock();

-- 1. Melden tot: alleen een herinnering voor het team, er vervalt niets automatisch.
alter table public.giveaway_awards add column claim_until date;

-- 2. Koppeling ticket–uitreiking. Lezen mag het ticketteam en het bestuur; wijzigen kan alleen via de functies hieronder.
create table public.giveaway_award_tickets(
 award_id uuid primary key references public.giveaway_awards(id) on delete cascade,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 ticket_id uuid not null,
 linked_by uuid references public.profiles(id) on delete set null,
 linked_at timestamptz not null default now(),
 released_by uuid references public.profiles(id) on delete set null,
 released_at timestamptz,
 opened_at timestamptz,
 check(opened_at is null or released_at is not null),
 foreign key(organization_id,ticket_id) references public.support_tickets(organization_id,id) on delete cascade
);
create index giveaway_award_tickets_ticket_idx on public.giveaway_award_tickets(organization_id,ticket_id);
alter table public.giveaway_award_tickets enable row level security;
revoke all on public.giveaway_award_tickets from public,anon,authenticated;
grant select on public.giveaway_award_tickets to authenticated;
create policy "ticket team and managers read giveaway tickets" on public.giveaway_award_tickets for select to authenticated
 using(private.can_manage_tickets(organization_id) or private.is_org_manager(organization_id));

-- 3. Een gekoppelde uitreiking houdt haar item en winnaar; eerst ontkoppelen.
create function private.guard_giveaway_award_ticket() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.item_id<>old.item_id or new.winner_person_id is distinct from old.winner_person_id or new.status in ('reserved','distributed','cancelled'))
  and exists(select 1 from public.giveaway_award_tickets where award_id=old.id)
  -- Een verwijderde persoonsfiche maakt de winnaar leeg; dat mag de verwijdering niet blokkeren.
  and not (new.winner_person_id is null and old.winner_person_id is not null and new.item_id=old.item_id and new.status=old.status and not exists(select 1 from public.community_people where id=old.winner_person_id))
 then raise exception 'giveaway_ticket_linked' using errcode='23514';end if;
 return new;
end $$;
revoke all on function private.guard_giveaway_award_ticket() from public,anon,authenticated;
create trigger guard_giveaway_award_ticket before update on public.giveaway_awards for each row execute function private.guard_giveaway_award_ticket();

-- Een vrijgegeven of geopende code mag niet terug in de voorraad.
create function private.guard_giveaway_code_release() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.award_id is not null and new.award_id is distinct from old.award_id
  and exists(select 1 from public.giveaway_award_tickets where award_id=old.award_id and released_at is not null) then
  raise exception 'giveaway_code_released' using errcode='23514';end if;
 return new;
end $$;
revoke all on function private.guard_giveaway_code_release() from public,anon,authenticated;
create trigger guard_giveaway_code_release before update of award_id on private.giveaway_codes for each row execute function private.guard_giveaway_code_release();

-- Codes vast toewijzen aan een uitreiking (zonder ze te tonen). Alleen intern gebruikt; item en uitreiking zijn al vergrendeld.
create function private.assign_giveaway_codes(p_item uuid,p_award uuid,p_quantity integer) returns void
language plpgsql security definer set search_path='' as $$
declare need bigint;
begin
 select p_quantity-count(*) into need from private.giveaway_codes where award_id=p_award;
 if need<=0 then return;end if;
 if (select count(*) from private.giveaway_codes where item_id=p_item and award_id is null)<need then raise exception 'giveaway_codes_insufficient' using errcode='23514';end if;
 update private.giveaway_codes set award_id=p_award,assigned_at=clock_timestamp()
  where id in (select id from private.giveaway_codes where item_id=p_item and award_id is null order by position limit need);
end $$;
revoke all on function private.assign_giveaway_codes(uuid,uuid,integer) from public,anon,authenticated;

-- Herstel van stap B: een persoonsfiche met een toegewezen code kon niet definitief verwijderd worden.
create or replace function private.guard_giveaway_award() returns trigger language plpgsql security definer set search_path='' as $$
declare item public.giveaway_items; used bigint; assigned bigint:=0;
begin
 if tg_op='DELETE' then
  if exists(select 1 from private.giveaway_codes where award_id=old.id) then raise exception 'giveaway_codes_assigned' using errcode='23514';end if;
  return old;
 end if;
 if tg_op='UPDATE' then
  if new.organization_id<>old.organization_id or new.created_by<>old.created_by then raise exception 'giveaway_identity_changed' using errcode='42501';end if;
  new.created_at:=old.created_at;
  select count(*) into assigned from private.giveaway_codes where award_id=old.id;
  if assigned>0 and (new.item_id<>old.item_id or new.quantity<assigned or new.status in ('reserved','distributed','cancelled')
   -- Een definitief verwijderde persoonsfiche maakt de winnaar leeg; toegewezen codes mogen dat niet blokkeren.
   or (new.winner_person_id is distinct from old.winner_person_id and not (new.winner_person_id is null and not exists(select 1 from public.community_people where id=old.winner_person_id)))) then raise exception 'giveaway_codes_assigned' using errcode='23514';end if;
 end if;
 new.updated_at:=clock_timestamp();
 -- Eerst het item vergrendelen: twee gelijktijdige reservaties kunnen de voorraad niet samen overschrijden.
 select * into item from public.giveaway_items where id=new.item_id and organization_id=new.organization_id for update;
 if not found then raise exception 'giveaway_item_unavailable' using errcode='23503';end if;
 if (tg_op='INSERT' or new.item_id<>old.item_id) and (item.deleted_at is not null or item.status='archived') then raise exception 'giveaway_item_unavailable' using errcode='23514';end if;
 if new.winner_person_id is not null and (tg_op='INSERT' or new.winner_person_id is distinct from old.winner_person_id)
  and not exists(select 1 from public.community_people where id=new.winner_person_id and organization_id=new.organization_id and deleted_at is null) then raise exception 'giveaway_person_unavailable' using errcode='23503';end if;
 if (new.event_id is not null and (tg_op='INSERT' or new.event_id is distinct from old.event_id) and not exists(select 1 from public.events where id=new.event_id and organization_id=new.organization_id and deleted_at is null))
  or (new.campaign_id is not null and (tg_op='INSERT' or new.campaign_id is distinct from old.campaign_id) and not exists(select 1 from public.campaigns where id=new.campaign_id and organization_id=new.organization_id and deleted_at is null))
  or (new.project_id is not null and (tg_op='INSERT' or new.project_id is distinct from old.project_id) and not exists(select 1 from public.projects where id=new.project_id and organization_id=new.organization_id and deleted_at is null))
  or (new.content_id is not null and (tg_op='INSERT' or new.content_id is distinct from old.content_id) and not exists(select 1 from public.content_items where id=new.content_id and organization_id=new.organization_id and deleted_at is null))
 then raise exception 'giveaway_activity_unavailable' using errcode='23503';end if;
 if new.status in ('winner_known','handed_over','shipped') and new.winner_person_id is null
  and (tg_op='INSERT' or new.status<>old.status or old.winner_person_id is null or exists(select 1 from public.community_people where id=old.winner_person_id)) then raise exception 'giveaway_winner_required' using errcode='23514';end if;
 if new.status in ('handed_over','shipped','distributed') then
  if item.status='expected' then raise exception 'giveaway_not_received' using errcode='23514';end if;
  if new.awarded_on is null then new.awarded_on:=(clock_timestamp() at time zone 'Europe/Brussels')::date;end if;
 end if;
 if new.status<>'cancelled' then
  select coalesce(sum(quantity),0) into used from public.giveaway_awards where item_id=new.item_id and status<>'cancelled' and id<>new.id;
  if used+new.quantity>item.quantity then raise exception 'giveaway_out_of_stock' using errcode='23514';end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_giveaway_award() from public,anon,authenticated;

-- 4. Team: koppelen, ontkoppelen, code vrijgeven en vrijgave intrekken.
create function private.giveaway_ticket_operation(p_organization_id uuid,p_operation text,p_ticket_id uuid,p_award_id uuid,p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.support_tickets; item public.giveaway_items; award public.giveaway_awards; link public.giveaway_award_tickets; person uuid; found_people integer; actor uuid:=auth.uid(); old_status text;
begin
 if actor is null or not private.can_manage_tickets(p_organization_id) then raise exception 'giveaway_no_access' using errcode='42501';end if;
 if p_operation is null or p_operation not in ('link','unlink','release','withdraw') then raise exception 'giveaway_unknown_operation' using errcode='23514';end if;
 select * into t from public.support_tickets where id=p_ticket_id and organization_id=p_organization_id and channel='web' for update;
 if not found then raise exception 'giveaway_ticket_unavailable' using errcode='23503';end if;
 select i.* into item from public.giveaway_items i join public.giveaway_awards a on a.item_id=i.id where a.id=p_award_id and i.organization_id=p_organization_id and i.deleted_at is null for update of i;
 if not found then raise exception 'giveaway_item_unavailable' using errcode='23503';end if;
 select * into award from public.giveaway_awards where id=p_award_id for update;
 if award.item_id<>item.id then raise exception 'giveaway_item_unavailable' using errcode='23503';end if;
 if p_operation in ('release','withdraw') and not private.is_org_manager(p_organization_id) then raise exception 'giveaway_no_access' using errcode='42501';end if;
 if not private.can_manage_giveaway_award(p_organization_id,award.event_id,award.campaign_id,award.project_id,award.content_id) then raise exception 'giveaway_no_access' using errcode='42501';end if;
 select * into link from public.giveaway_award_tickets where award_id=award.id for update;

 if p_operation='link' then
  if t.status='closed' then raise exception 'giveaway_ticket_closed' using errcode='23514';end if;
  if link.award_id is not null then raise exception 'giveaway_ticket_linked' using errcode='23514';end if;
  if award.status not in ('reserved','winner_known') then raise exception 'giveaway_award_not_open' using errcode='23514';end if;
  if t.requester_user_id is null then raise exception 'giveaway_person_missing' using errcode='23514';end if;
  -- De winnaar komt uit het account van de melder, nooit uit een ingevulde naam.
  select count(*),min(id::text)::uuid into found_people,person from public.community_people where organization_id=p_organization_id and account_user_id=t.requester_user_id and deleted_at is null;
  if found_people=0 then person:=private.ensure_website_visitor(t.requester_user_id);elsif found_people>1 then person:=null;end if;
  if person is null or not exists(select 1 from public.community_people where id=person and organization_id=p_organization_id) then raise exception 'giveaway_person_missing' using errcode='23514';end if;
  if award.winner_person_id is not null and award.winner_person_id<>person and not coalesce(p_confirm,false) then raise exception 'giveaway_winner_differs' using errcode='23514';end if;
  update public.giveaway_awards set winner_person_id=person,status='winner_known' where id=award.id;
  insert into public.giveaway_award_tickets(award_id,organization_id,ticket_id,linked_by) values(award.id,p_organization_id,t.id,actor);
 else
  if link.award_id is null or link.ticket_id<>t.id then raise exception 'giveaway_ticket_not_linked' using errcode='23514';end if;
  if p_operation='unlink' then
   if link.released_at is not null then raise exception 'giveaway_code_released' using errcode='23514';end if;
   delete from public.giveaway_award_tickets where award_id=award.id;
  elsif p_operation='withdraw' then
   if link.released_at is null then raise exception 'giveaway_code_not_released' using errcode='23514';end if;
   if link.opened_at is not null then raise exception 'giveaway_code_opened' using errcode='23514';end if;
   update public.giveaway_award_tickets set released_at=null,released_by=null where award_id=award.id;
  else
   if t.status='closed' then raise exception 'giveaway_ticket_closed' using errcode='23514';end if;
   if item.item_type='physical' then raise exception 'giveaway_type_without_codes' using errcode='23514';end if;
   if item.status='expected' then raise exception 'giveaway_not_received' using errcode='23514';end if;
   if link.released_at is not null then raise exception 'giveaway_code_released' using errcode='23514';end if;
   if award.winner_person_id is null or not exists(select 1 from public.community_people where id=award.winner_person_id and account_user_id=t.requester_user_id and deleted_at is null) then raise exception 'giveaway_winner_required' using errcode='23514';end if;
   perform private.assign_giveaway_codes(item.id,award.id,award.quantity);
   update public.giveaway_award_tickets set released_at=clock_timestamp(),released_by=actor where award_id=award.id;
   -- De winnaar krijgt een bericht in het ticket en de gewone DM "antwoord nodig"; de code zelf staat in geen van beide.
   insert into public.support_ticket_messages(organization_id,ticket_id,direction,author_user_id,content)
    values(p_organization_id,t.id,'staff',actor,'Je prijs staat klaar! Kies "Toon mijn code" bovenaan dit ticket. Deel de code met niemand.');
   old_status:=t.status;
   update public.support_tickets set status='waiting_requester',version=version+1 where id=t.id returning * into t;
   if old_status<>'waiting_requester' then perform private.enqueue_ticket_notification(t,'requester_dm','awaiting_requester');end if;
  end if;
 end if;
 insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(p_organization_id,t.id,actor,'giveaway_'||p_operation);
 insert into public.audit_log(organization_id,entity_type,entity_id,action,actor_id,entity_label,metadata)
  values(p_organization_id,'giveaway_items',item.id,'updated',actor,item.name,jsonb_build_object('operation','ticket.'||p_operation,'award_id',award.id));
 return jsonb_build_object('ok',true);
end $$;
revoke all on function private.giveaway_ticket_operation(uuid,text,uuid,uuid,boolean) from public,anon;
grant execute on function private.giveaway_ticket_operation(uuid,text,uuid,uuid,boolean) to authenticated;
create function public.giveaway_ticket_operation(p_organization_id uuid,p_operation text,p_ticket_id uuid,p_award_id uuid,p_confirm boolean default false)
returns jsonb language sql security invoker set search_path='' as $$select private.giveaway_ticket_operation(p_organization_id,p_operation,p_ticket_id,p_award_id,p_confirm)$$;
revoke all on function public.giveaway_ticket_operation(uuid,text,uuid,uuid,boolean) from public,anon;
grant execute on function public.giveaway_ticket_operation(uuid,text,uuid,uuid,boolean) to authenticated;

-- 5. Winnaar: eigen prijzen in het eigen ticket. Geen lidmaatschap nodig; elke controle loopt via het aangemelde account.
create function private.web_ticket_prizes(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('awardId',a.id,'name',i.name,'itemType',i.item_type,'platform',i.platform,'quantity',a.quantity,'status',a.status,
   'validUntil',i.valid_until,'codeReady',l.released_at is not null,'openedAt',l.opened_at) order by l.linked_at,a.id)
  from public.giveaway_award_tickets l join public.support_tickets t on t.id=l.ticket_id join public.giveaway_awards a on a.id=l.award_id
   join public.giveaway_items i on i.id=a.item_id join public.community_people p on p.id=a.winner_person_id
  where t.id=p_ticket and t.channel='web' and t.requester_user_id=uid and p.account_user_id=uid and p.deleted_at is null and a.status in ('winner_known','handed_over','shipped')),'[]'::jsonb);
end $$;
create function private.web_ticket_prize_open(p_ticket uuid,p_award uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t public.support_tickets; item public.giveaway_items; award public.giveaway_awards; link public.giveaway_award_tickets; codes jsonb;
begin
 if uid is null then raise exception 'not_authenticated' using errcode='42501';end if;
 select * into t from public.support_tickets where id=p_ticket and channel='web' and requester_user_id=uid for update;
 if not found then return jsonb_build_object('error','prize_unavailable');end if;
 select i.* into item from public.giveaway_items i join public.giveaway_awards a on a.item_id=i.id where a.id=p_award and i.organization_id=t.organization_id for update of i;
 if not found then return jsonb_build_object('error','prize_unavailable');end if;
 select * into award from public.giveaway_awards where id=p_award for update;
 select * into link from public.giveaway_award_tickets where award_id=p_award and ticket_id=t.id for update;
 if not found or link.released_at is null or award.item_id<>item.id or award.status not in ('winner_known','handed_over','shipped')
  or not exists(select 1 from public.community_people where id=award.winner_person_id and account_user_id=uid and deleted_at is null) then return jsonb_build_object('error','prize_unavailable');end if;
 select jsonb_agg(c.code order by c.position) into codes from private.giveaway_codes c where c.award_id=award.id;
 if codes is null then return jsonb_build_object('error','prize_unavailable');end if;
 if link.opened_at is null then
  update public.giveaway_award_tickets set opened_at=clock_timestamp() where award_id=award.id;
  if award.status='winner_known' then update public.giveaway_awards set status='handed_over' where id=award.id;end if;
  if t.status='waiting_requester' then update public.support_tickets set status='in_progress',version=version+1 where id=t.id;end if;
  insert into public.support_ticket_audit(organization_id,ticket_id,actor_user_id,action) values(t.organization_id,t.id,uid,'giveaway_opened');
  insert into public.audit_log(organization_id,entity_type,entity_id,action,actor_id,entity_label,metadata)
   values(t.organization_id,'giveaway_items',item.id,'updated',uid,item.name,jsonb_build_object('operation','ticket.opened','award_id',award.id));
 end if;
 return jsonb_build_object('codes',codes);
end $$;
revoke all on function private.web_ticket_prizes(uuid),private.web_ticket_prize_open(uuid,uuid) from public,anon;
grant execute on function private.web_ticket_prizes(uuid),private.web_ticket_prize_open(uuid,uuid) to authenticated;
create function public.web_ticket_prizes(p_ticket uuid) returns jsonb language sql stable security invoker set search_path='' as $$select private.web_ticket_prizes(p_ticket)$$;
create function public.web_ticket_prize_open(p_ticket uuid,p_award uuid) returns jsonb language sql security invoker set search_path='' as $$select private.web_ticket_prize_open(p_ticket,p_award)$$;
revoke all on function public.web_ticket_prizes(uuid),public.web_ticket_prize_open(uuid,uuid) from public,anon;
grant execute on function public.web_ticket_prizes(uuid),public.web_ticket_prize_open(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
