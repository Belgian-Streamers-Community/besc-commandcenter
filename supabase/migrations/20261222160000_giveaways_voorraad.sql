-- Give-aways: één voorraadlijst, uitreikingen en afgeschermde codes (besluit Linda 22/12/2026).
-- Vervangt de lijst per event (event_giveaways). Winnaars zijn persoonsfiches; de meldstap via een ticket volgt later.
begin;
-- Zelfde vergrendeling als de werkstromen, vóór er tabellen aangepast worden (voorkomt een deadlock met lopende aanvragen).
select private.f1_lock();

do $$ begin
 if exists(select 1 from public.event_giveaways) then
  raise exception 'event_giveaways bevat nog gegevens; eerst overzetten naar de voorraadlijst';
 end if;
end $$;

-- 1. Voorraad
create table public.giveaway_items(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check(char_length(btrim(name)) between 2 and 180),
 item_type text not null default 'physical' check(item_type in ('physical','game_key','software_key','gift_card')),
 platform text check(char_length(platform)<=120),
 status text not null default 'in_stock' check(status in ('expected','in_stock','archived')),
 quantity integer not null default 1 check(quantity between 1 and 100000),
 unit_cost numeric(12,2) check(unit_cost is null or unit_cost>=0),
 source text not null default 'sponsor' check(source in ('sponsor','purchased')),
 sponsor_partner_id uuid references public.partners(id) on delete set null,
 purchase_expense_id uuid references public.expenses(id) on delete set null,
 received_on date,
 valid_until date,
 holder_person_id uuid references public.community_people(id) on delete set null,
 location text check(char_length(location)<=300),
 product_url text check(char_length(product_url)<=2000),
 description text check(char_length(description)<=4000),
 notes text check(char_length(notes)<=4000),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 deleted_at timestamptz
);
create index giveaway_items_org_idx on public.giveaway_items(organization_id,name) where deleted_at is null;
create index giveaway_items_sponsor_idx on public.giveaway_items(sponsor_partner_id) where sponsor_partner_id is not null;
create index giveaway_items_expense_idx on public.giveaway_items(purchase_expense_id) where purchase_expense_id is not null;
create index giveaway_items_holder_idx on public.giveaway_items(holder_person_id) where holder_person_id is not null;

-- 2. Uitreikingen: hoogstens één activiteit per uitreiking
create table public.giveaway_awards(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 item_id uuid not null references public.giveaway_items(id) on delete restrict,
 quantity integer not null default 1 check(quantity between 1 and 100000),
 status text not null default 'reserved' check(status in ('reserved','winner_known','handed_over','shipped','distributed','cancelled')),
 winner_person_id uuid references public.community_people(id) on delete set null,
 event_id uuid references public.events(id) on delete set null,
 campaign_id uuid references public.campaigns(id) on delete set null,
 project_id uuid references public.projects(id) on delete set null,
 content_id uuid references public.content_items(id) on delete set null,
 awarded_on date,
 notes text check(char_length(notes)<=2000),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint giveaway_awards_one_activity check(num_nonnulls(event_id,campaign_id,project_id,content_id)<=1)
);
create index giveaway_awards_item_idx on public.giveaway_awards(item_id);
create index giveaway_awards_org_idx on public.giveaway_awards(organization_id);
create index giveaway_awards_winner_idx on public.giveaway_awards(winner_person_id) where winner_person_id is not null;
create index giveaway_awards_event_idx on public.giveaway_awards(event_id) where event_id is not null;
create index giveaway_awards_campaign_idx on public.giveaway_awards(campaign_id) where campaign_id is not null;
create index giveaway_awards_project_idx on public.giveaway_awards(project_id) where project_id is not null;
create index giveaway_awards_content_idx on public.giveaway_awards(content_id) where content_id is not null;

-- 3. Codes: nooit rechtstreeks leesbaar, alleen via de functies hieronder
create table private.giveaway_codes(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 item_id uuid not null references public.giveaway_items(id) on delete cascade,
 code text not null check(char_length(code) between 3 and 500),
 position bigint generated always as identity,
 award_id uuid references public.giveaway_awards(id) on delete restrict,
 assigned_at timestamptz,
 created_by uuid references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(item_id,code)
);
create index giveaway_codes_award_idx on private.giveaway_codes(award_id) where award_id is not null;
create index giveaway_codes_org_idx on private.giveaway_codes(organization_id);
alter table private.giveaway_codes enable row level security;
revoke all on private.giveaway_codes from public,anon,authenticated,service_role;

-- 4. Rechten: leden lezen, organisatiebeheer beheert de voorraad, activiteitbeheerders reiken uit binnen hun activiteit
create function private.can_manage_giveaway_award(o uuid,p_event uuid,p_campaign uuid,p_project uuid,p_content uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select private.is_org_manager(o)
  or (p_event is not null and private.can_manage_events(o))
  or (p_project is not null and private.can_manage_projects(o))
  or (p_content is not null and private.can_manage_content(o))
$$;
revoke all on function private.can_manage_giveaway_award(uuid,uuid,uuid,uuid,uuid) from public,anon;
grant execute on function private.can_manage_giveaway_award(uuid,uuid,uuid,uuid,uuid) to authenticated;

alter table public.giveaway_items enable row level security;
alter table public.giveaway_awards enable row level security;
revoke all on public.giveaway_items,public.giveaway_awards from public,anon,authenticated;
grant select,insert,update on public.giveaway_items to authenticated;
grant select,insert,update,delete on public.giveaway_awards to authenticated;
create policy "members read giveaway items" on public.giveaway_items for select to authenticated using(private.is_active_member(organization_id));
create policy "managers insert giveaway items" on public.giveaway_items for insert to authenticated with check(private.is_org_manager(organization_id) and created_by=(select auth.uid()));
create policy "managers update giveaway items" on public.giveaway_items for update to authenticated using(private.is_org_manager(organization_id)) with check(private.is_org_manager(organization_id));
create policy "members read giveaway awards" on public.giveaway_awards for select to authenticated using(private.is_active_member(organization_id));
create policy "managers insert giveaway awards" on public.giveaway_awards for insert to authenticated with check(private.can_manage_giveaway_award(organization_id,event_id,campaign_id,project_id,content_id) and created_by=(select auth.uid()));
create policy "managers update giveaway awards" on public.giveaway_awards for update to authenticated using(private.can_manage_giveaway_award(organization_id,event_id,campaign_id,project_id,content_id)) with check(private.can_manage_giveaway_award(organization_id,event_id,campaign_id,project_id,content_id));
create policy "managers delete giveaway awards" on public.giveaway_awards for delete to authenticated using(private.can_manage_giveaway_award(organization_id,event_id,campaign_id,project_id,content_id));

-- 5. Regels voor de voorraad
create function private.guard_giveaway_item() returns trigger language plpgsql security definer set search_path='' as $$
declare used bigint; codes bigint;
begin
 if tg_op='UPDATE' then
  if new.organization_id<>old.organization_id or new.created_by<>old.created_by then raise exception 'giveaway_identity_changed' using errcode='42501';end if;
  new.created_at:=old.created_at;
 end if;
 new.name:=btrim(new.name);new.platform:=nullif(btrim(new.platform),'');new.updated_at:=clock_timestamp();
 if new.source='sponsor' then new.purchase_expense_id:=null; else new.sponsor_partner_id:=null; end if;
 -- Een later verwijderde relatie mag de fiche niet blokkeren; kiezen is alleen verplicht bij een nieuwe keuze.
 if new.source='sponsor' and new.sponsor_partner_id is null and (tg_op='INSERT' or old.source<>'sponsor' or old.sponsor_partner_id is not null)
  and not (tg_op='UPDATE' and old.sponsor_partner_id is not null and not exists(select 1 from public.partners where id=old.sponsor_partner_id)) then
  raise exception 'giveaway_sponsor_required' using errcode='23514';end if;
 if new.sponsor_partner_id is not null and (tg_op='INSERT' or new.sponsor_partner_id is distinct from old.sponsor_partner_id)
  and not exists(select 1 from public.partners where id=new.sponsor_partner_id and organization_id=new.organization_id and deleted_at is null) then raise exception 'giveaway_sponsor_unavailable' using errcode='23503';end if;
 if new.purchase_expense_id is not null and (tg_op='INSERT' or new.purchase_expense_id is distinct from old.purchase_expense_id)
  and not exists(select 1 from public.expenses where id=new.purchase_expense_id and organization_id=new.organization_id and deleted_at is null) then raise exception 'giveaway_expense_unavailable' using errcode='23503';end if;
 if new.holder_person_id is not null and (tg_op='INSERT' or new.holder_person_id is distinct from old.holder_person_id)
  and not exists(select 1 from public.community_people where id=new.holder_person_id and organization_id=new.organization_id and deleted_at is null) then raise exception 'giveaway_person_unavailable' using errcode='23503';end if;
 if tg_op='UPDATE' then
  select coalesce(sum(quantity),0) into used from public.giveaway_awards where item_id=new.id and status<>'cancelled';
  select count(*) into codes from private.giveaway_codes where item_id=new.id;
  if new.quantity<used then raise exception 'giveaway_quantity_below_awards' using errcode='23514';end if;
  if new.quantity<codes then raise exception 'giveaway_quantity_below_codes' using errcode='23514';end if;
  if new.item_type='physical' and codes>0 then raise exception 'giveaway_type_has_codes' using errcode='23514';end if;
  if new.status='expected' and old.status<>'expected' and exists(select 1 from public.giveaway_awards where item_id=new.id and status in ('handed_over','shipped','distributed')) then raise exception 'giveaway_not_received' using errcode='23514';end if;
  if (new.status='archived' and old.status<>'archived') and exists(select 1 from public.giveaway_awards where item_id=new.id and status in ('reserved','winner_known')) then raise exception 'giveaway_open_awards' using errcode='23514';end if;
  if new.deleted_at is not null and old.deleted_at is null and (codes>0 or exists(select 1 from public.giveaway_awards where item_id=new.id)) then raise exception 'giveaway_item_in_use' using errcode='23514';end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_giveaway_item() from public,anon,authenticated;
create trigger guard_giveaway_item before insert or update on public.giveaway_items for each row execute function private.guard_giveaway_item();

create function private.guard_giveaway_award() returns trigger language plpgsql security definer set search_path='' as $$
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
  if assigned>0 and (new.item_id<>old.item_id or new.winner_person_id is distinct from old.winner_person_id or new.quantity<assigned or new.status in ('reserved','distributed','cancelled')) then raise exception 'giveaway_codes_assigned' using errcode='23514';end if;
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
create trigger guard_giveaway_award before insert or update or delete on public.giveaway_awards for each row execute function private.guard_giveaway_award();

-- Historiek: wie wat toevoegde of uitreikte (veldnamen en status, geen inhoud)
create trigger audit_giveaway_items_change after insert or update or delete on public.giveaway_items for each row execute function private.log_organization_change();
create trigger audit_giveaway_awards_change after insert or update or delete on public.giveaway_awards for each row execute function private.log_organization_change();

-- 6. Voorraadstand voor lijsten en keuzelijsten (aantallen, nooit codes)
create function private.giveaway_stock(p_organization_id uuid)
returns table(item_id uuid,allocated bigint,delivered bigint,codes_total bigint,codes_free bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.is_active_member(p_organization_id) then raise exception 'giveaway_no_access' using errcode='42501';end if;
 return query select i.id,
  coalesce((select sum(a.quantity) from public.giveaway_awards a where a.item_id=i.id and a.status<>'cancelled'),0)::bigint,
  coalesce((select sum(a.quantity) from public.giveaway_awards a where a.item_id=i.id and a.status in ('handed_over','shipped','distributed')),0)::bigint,
  (select count(*) from private.giveaway_codes c where c.item_id=i.id),
  (select count(*) from private.giveaway_codes c where c.item_id=i.id and c.award_id is null)
 from public.giveaway_items i where i.organization_id=p_organization_id and i.deleted_at is null;
end $$;
revoke all on function private.giveaway_stock(uuid) from public,anon;
grant execute on function private.giveaway_stock(uuid) to authenticated;
create function public.giveaway_stock(p_organization_id uuid)
returns table(item_id uuid,allocated bigint,delivered bigint,codes_total bigint,codes_free bigint)
language sql stable security invoker set search_path='' as $$select * from private.giveaway_stock(p_organization_id)$$;
revoke all on function public.giveaway_stock(uuid) from public,anon;
grant execute on function public.giveaway_stock(uuid) to authenticated;

-- 7. Codes beheren: alleen bestuur/admin. Elke handeling komt in de historiek, zonder de code zelf.
create function private.giveaway_code_operation(p_organization_id uuid,p_operation text,p_id uuid,p_codes text[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item public.giveaway_items; award public.giveaway_awards; clean text[]; present bigint; need bigint; answer jsonb; item_ref uuid;
begin
 if auth.uid() is null or not private.is_org_manager(p_organization_id) then raise exception 'giveaway_no_access' using errcode='42501';end if;
 if p_operation in ('reveal','release') then
  select item_id into item_ref from public.giveaway_awards where id=p_id and organization_id=p_organization_id;
 elsif p_operation='remove' then
  select c.item_id into item_ref from private.giveaway_codes c where c.id=p_id and c.organization_id=p_organization_id;
 else item_ref:=p_id;end if;
 select * into item from public.giveaway_items where id=item_ref and organization_id=p_organization_id and deleted_at is null for update;
 if not found then raise exception 'giveaway_item_unavailable' using errcode='23503';end if;

 if p_operation='list' then
  -- Alleen de laatste vier tekens van langere codes, om ze te kunnen herkennen.
  return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'hint',case when char_length(c.code)>=10 then '••••'||right(c.code,4) else '••••' end,'award_id',c.award_id) order by c.position) from private.giveaway_codes c where c.item_id=item.id),'[]'::jsonb);
 elsif p_operation='add' then
  if item.item_type='physical' then raise exception 'giveaway_type_without_codes' using errcode='23514';end if;
  select array_agg(x order by n) into clean from (select btrim(v) x,min(n) n from unnest(p_codes) with ordinality u(v,n) where btrim(v)<>'' group by btrim(v)) s;
  if clean is null or cardinality(clean)>1000 or exists(select 1 from unnest(clean) v where char_length(v) not between 3 and 500) then raise exception 'giveaway_codes_invalid' using errcode='23514';end if;
  if exists(select 1 from private.giveaway_codes c where c.item_id=item.id and c.code=any(clean)) then raise exception 'giveaway_codes_duplicate' using errcode='23505';end if;
  select count(*) into present from private.giveaway_codes c where c.item_id=item.id;
  if present+cardinality(clean)>item.quantity then raise exception 'giveaway_codes_exceed_quantity' using errcode='23514';end if;
  insert into private.giveaway_codes(organization_id,item_id,code,created_by) select p_organization_id,item.id,v,auth.uid() from unnest(clean) with ordinality u(v,n) order by n;
  answer:=jsonb_build_object('added',cardinality(clean));
 elsif p_operation='remove' then
  delete from private.giveaway_codes where id=p_id and award_id is null;
  if not found then raise exception 'giveaway_codes_assigned' using errcode='23514';end if;
  answer:=jsonb_build_object('removed',1);
 elsif p_operation='reveal' then
  select * into award from public.giveaway_awards where id=p_id for update;
  if award.winner_person_id is null or award.status not in ('winner_known','handed_over','shipped') then raise exception 'giveaway_winner_required' using errcode='23514';end if;
  if item.status='expected' then raise exception 'giveaway_not_received' using errcode='23514';end if;
  select award.quantity-count(*) into need from private.giveaway_codes c where c.award_id=award.id;
  if need>0 then
   if (select count(*) from private.giveaway_codes c where c.item_id=item.id and c.award_id is null)<need then raise exception 'giveaway_codes_insufficient' using errcode='23514';end if;
   update private.giveaway_codes set award_id=award.id,assigned_at=clock_timestamp() where id in (select c.id from private.giveaway_codes c where c.item_id=item.id and c.award_id is null order by c.position limit need);
  end if;
  select jsonb_build_object('codes',jsonb_agg(c.code order by c.position)) into answer from private.giveaway_codes c where c.award_id=award.id;
 elsif p_operation='release' then
  update private.giveaway_codes set award_id=null,assigned_at=null where award_id=p_id;
  if not found then raise exception 'giveaway_no_codes_assigned' using errcode='23514';end if;
  answer:=jsonb_build_object('released',true);
 else raise exception 'giveaway_unknown_operation' using errcode='23514';end if;
 insert into public.audit_log(organization_id,entity_type,entity_id,action,actor_id,entity_label,metadata)
  values(p_organization_id,'giveaway_items',item.id,'updated',auth.uid(),item.name,jsonb_strip_nulls(jsonb_build_object('operation','codes.'||p_operation,'award_id',award.id,'count',case when p_operation='add' then cardinality(clean) end)));
 return answer;
end $$;
revoke all on function private.giveaway_code_operation(uuid,text,uuid,text[]) from public,anon;
grant execute on function private.giveaway_code_operation(uuid,text,uuid,text[]) to authenticated;
create function public.giveaway_code_operation(p_organization_id uuid,p_operation text,p_id uuid,p_codes text[] default null)
returns jsonb language sql security invoker set search_path='' as $$select private.giveaway_code_operation(p_organization_id,p_operation,p_id,p_codes)$$;
revoke all on function public.giveaway_code_operation(uuid,text,uuid,text[]) from public,anon;
grant execute on function public.giveaway_code_operation(uuid,text,uuid,text[]) to authenticated;

-- 8. De oude lijst per event vervalt (leeg, zie de controle bovenaan)
drop table public.event_giveaways;
drop function public.guard_event_giveaway();

-- Functionele accounts zijn geen personen: ook niet als winnaar of bewaarder (en alsnog voor "Ligt bij" bij materialen).
create or replace function private.functional_person_bindings()
returns table(schema_name text,table_name text,column_name text)
language sql immutable security invoker set search_path='' as $$values
 ('public','association_members','community_person_id'),
 ('public','association_identity_verifications','person_id'),
 ('public','consent_records','person_id'),
 ('public','community_assignments','person_id'),
 ('public','event_schedule_items','person_id'),
 ('public','event_materials','responsible_person_id'),
 ('public','giveaway_items','holder_person_id'),
 ('public','giveaway_awards','winner_person_id'),
 ('public','assets','owner_person_id'),
 ('public','assets','holder_person_id'),
 ('public','kpi_records','community_person_id'),
 ('private','campaign_participants','person_id'),
 ('private','creator_profiles','person_id')
$$;
revoke all on function private.functional_person_bindings() from public,anon,authenticated,service_role;
create trigger functional_person_reference_guard before insert or update of holder_person_id,organization_id on public.giveaway_items for each row execute function private.guard_functional_person_reference('holder_person_id');
create trigger functional_person_reference_guard before insert or update of winner_person_id,organization_id on public.giveaway_awards for each row execute function private.guard_functional_person_reference('winner_person_id');
create trigger functional_holder_reference_guard before insert or update of holder_person_id,organization_id on public.assets for each row execute function private.guard_functional_person_reference('holder_person_id');

notify pgrst,'reload schema';
commit;
