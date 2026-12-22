-- Materialen & resources: herkomst, eigenaar, "ligt bij", bruikleenperiode en inzet voor
-- campagnes en livestreams (besluit Linda 22/12/2026). BESC leent zelf niets uit: de status
-- "Uitgeleend" verdwijnt; een geleend toestel dat terug is bij de eigenaar wordt "Teruggegeven".
begin;

-- Organisatiegebonden sleutels voor de nieuwe koppelingen.
create unique index if not exists partners_org_id_assets_key on public.partners(organization_id,id);
create unique index if not exists expenses_org_id_assets_key on public.expenses(organization_id,id);
create unique index if not exists campaigns_org_id_materials_key on public.campaigns(organization_id,id);
create unique index if not exists content_items_org_id_materials_key on public.content_items(organization_id,id);

-- 1. Herkomst, eigenaar, ligt bij en bruikleenperiode
alter table public.assets drop constraint if exists assets_acquisition_type_check;
alter table public.assets drop constraint if exists assets_status_check;
alter table public.assets add column holder_person_id uuid;
alter table public.assets add column owner_partner_id uuid;
alter table public.assets add column purchase_expense_id uuid;
alter table public.assets add column available_from date;
alter table public.assets add column available_until date;

-- Bestaande gegevens: "Verantwoordelijke" (owner_person_id) wordt "Ligt bij"; owner_person_id
-- betekent voortaan alleen nog "eigenaar" bij bruikleen van een crewlid.
update public.assets set holder_person_id=owner_person_id, owner_person_id=null where owner_person_id is not null;
-- Oud "geleend" zegt niet van wie: herkomst opnieuw laten kiezen.
update public.assets set acquisition_type=null where acquisition_type='borrowed';
update public.assets set status='active' where status='loaned';

alter table public.assets add constraint assets_acquisition_type_check check (acquisition_type is null or acquisition_type in ('purchased','gifted','borrowed_crew','borrowed_lender','borrowed_partner'));
alter table public.assets add constraint assets_status_check check (status in ('planned','active','maintenance','returned_to_owner','retired','lost','archived'));
alter table public.assets add constraint assets_available_period_check check (available_until is null or available_from is null or available_until>=available_from);
alter table public.assets add constraint assets_holder_person_org_fk foreign key(organization_id,holder_person_id) references public.community_people(organization_id,id) on delete set null(holder_person_id);
alter table public.assets add constraint assets_owner_partner_org_fk foreign key(organization_id,owner_partner_id) references public.partners(organization_id,id) on delete set null(owner_partner_id);
alter table public.assets add constraint assets_purchase_expense_org_fk foreign key(organization_id,purchase_expense_id) references public.expenses(organization_id,id) on delete set null(purchase_expense_id);
create index assets_holder_person_idx on public.assets(organization_id,holder_person_id) where holder_person_id is not null;
create index assets_owner_partner_idx on public.assets(organization_id,owner_partner_id) where owner_partner_id is not null;

-- Velden die niet bij de gekozen herkomst horen, worden leeggemaakt; bij bruikleen is de
-- eigenaar verplicht.
create or replace function private.normalize_asset_acquisition() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.acquisition_type is distinct from 'purchased' then
  new.acquired_date:=null; new.purchase_value:=null; new.current_value:=null; new.purchase_expense_id:=null;
 end if;
 if new.acquisition_type is distinct from 'borrowed_crew' then new.owner_person_id:=null; end if;
 if new.acquisition_type is null or new.acquisition_type not in ('gifted','borrowed_lender','borrowed_partner') then new.owner_partner_id:=null; end if;
 if new.acquisition_type is null or new.acquisition_type not in ('borrowed_crew','borrowed_lender','borrowed_partner') then
  new.available_from:=null; new.available_until:=null;
 end if;
 if new.acquisition_type='borrowed_crew' and new.owner_person_id is null then raise exception 'asset_owner_person_required' using errcode='23514'; end if;
 if new.acquisition_type in ('borrowed_lender','borrowed_partner') and new.owner_partner_id is null then raise exception 'asset_owner_partner_required' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.normalize_asset_acquisition() from public,anon,authenticated;

-- Personen en relaties moeten van dezelfde organisatie en niet verwijderd zijn.
create function private.guard_asset_links() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.holder_person_id is not null and (tg_op='INSERT' or new.holder_person_id is distinct from old.holder_person_id)
  and not exists(select 1 from public.community_people where id=new.holder_person_id and organization_id=new.organization_id and deleted_at is null) then
  raise exception 'asset_person_unavailable' using errcode='23503'; end if;
 if new.owner_person_id is not null and (tg_op='INSERT' or new.owner_person_id is distinct from old.owner_person_id)
  and not exists(select 1 from public.community_people where id=new.owner_person_id and organization_id=new.organization_id and deleted_at is null) then
  raise exception 'asset_person_unavailable' using errcode='23503'; end if;
 if new.owner_partner_id is not null and (tg_op='INSERT' or new.owner_partner_id is distinct from old.owner_partner_id)
  and not exists(select 1 from public.partners where id=new.owner_partner_id and organization_id=new.organization_id and deleted_at is null) then
  raise exception 'asset_partner_unavailable' using errcode='23503'; end if;
 if new.purchase_expense_id is not null and (tg_op='INSERT' or new.purchase_expense_id is distinct from old.purchase_expense_id)
  and not exists(select 1 from public.expenses where id=new.purchase_expense_id and organization_id=new.organization_id and deleted_at is null) then
  raise exception 'asset_expense_unavailable' using errcode='23503'; end if;
 return new;
end $$;
revoke all on function private.guard_asset_links() from public,anon,authenticated;
create trigger guard_asset_links before insert or update of holder_person_id,owner_person_id,owner_partner_id,purchase_expense_id,organization_id on public.assets
 for each row execute function private.guard_asset_links();

-- 2. Inzet voor campagnes en livestreams (contentitems), zoals bij projecten
create table public.campaign_materials(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 campaign_id uuid not null,
 asset_id uuid not null,
 name text not null check(char_length(btrim(name)) between 2 and 180),
 starts_at timestamptz,
 ends_at timestamptz,
 status text not null default 'arranged' check(status in ('arranged','in_use','returned','cancelled')),
 notes text check(char_length(notes)<=2000),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(organization_id,campaign_id) references public.campaigns(organization_id,id) on delete cascade,
 foreign key(organization_id,asset_id) references public.assets(organization_id,id) on delete restrict,
 check(starts_at is null or ends_at is null or ends_at>starts_at)
);
create table public.content_materials(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 content_id uuid not null,
 asset_id uuid not null,
 name text not null check(char_length(btrim(name)) between 2 and 180),
 starts_at timestamptz,
 ends_at timestamptz,
 status text not null default 'arranged' check(status in ('arranged','in_use','returned','cancelled')),
 notes text check(char_length(notes)<=2000),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(organization_id,content_id) references public.content_items(organization_id,id) on delete cascade,
 foreign key(organization_id,asset_id) references public.assets(organization_id,id) on delete restrict,
 check(starts_at is null or ends_at is null or ends_at>starts_at)
);
create index campaign_materials_asset_idx on public.campaign_materials(organization_id,asset_id);
create index campaign_materials_campaign_idx on public.campaign_materials(organization_id,campaign_id);
create index content_materials_asset_idx on public.content_materials(organization_id,asset_id);
create index content_materials_content_idx on public.content_materials(organization_id,content_id);

alter table public.campaign_materials enable row level security;
alter table public.content_materials enable row level security;
revoke all on public.campaign_materials from public,anon,authenticated;
revoke all on public.content_materials from public,anon,authenticated;
grant select,insert,update,delete on public.campaign_materials to authenticated;
grant select,insert,update,delete on public.content_materials to authenticated;

create policy "members read campaign materials" on public.campaign_materials for select to authenticated using(private.is_active_member(organization_id));
create policy "managers insert campaign materials" on public.campaign_materials for insert to authenticated with check(private.is_org_manager(organization_id) and created_by=(select auth.uid()) and exists(select 1 from public.campaigns c where c.organization_id=campaign_materials.organization_id and c.id=campaign_id and c.deleted_at is null));
create policy "managers update campaign materials" on public.campaign_materials for update to authenticated using(private.is_org_manager(organization_id)) with check(private.is_org_manager(organization_id) and exists(select 1 from public.campaigns c where c.organization_id=campaign_materials.organization_id and c.id=campaign_id and c.deleted_at is null));
create policy "managers delete campaign materials" on public.campaign_materials for delete to authenticated using(private.is_org_manager(organization_id));

create policy "members read content materials" on public.content_materials for select to authenticated using(private.is_active_member(organization_id));
create policy "content managers insert content materials" on public.content_materials for insert to authenticated with check(private.can_manage_content(organization_id) and created_by=(select auth.uid()) and exists(select 1 from public.content_items c where c.organization_id=content_materials.organization_id and c.id=content_id and c.deleted_at is null));
create policy "content managers update content materials" on public.content_materials for update to authenticated using(private.can_manage_content(organization_id)) with check(private.can_manage_content(organization_id) and exists(select 1 from public.content_items c where c.organization_id=content_materials.organization_id and c.id=content_id and c.deleted_at is null));
create policy "content managers delete content materials" on public.content_materials for delete to authenticated using(private.can_manage_content(organization_id));

-- 3. Bezetting: alle soorten reserveringen samen
create or replace function private.asset_bookings(p_org uuid,p_asset uuid)
returns table(source_table text,source_id uuid,period tstzrange)
language sql stable security definer set search_path='' as $$
 select 'event_materials'::text,m.id,private.asset_use_window(coalesce(m.pickup_at,e.start_at),coalesce(m.return_at,e.end_at),e.start_date,e.end_date)
 from public.event_materials m join public.events e on e.id=m.event_id and e.organization_id=m.organization_id
 where m.organization_id=p_org and m.asset_id=p_asset and m.status not in ('returned','cancelled') and e.deleted_at is null and e.status::text not in ('cancelled','archived')
 union all
 select 'project_materials',m.id,private.asset_use_window(m.starts_at,m.ends_at,p.start_date,p.due_date)
 from public.project_materials m join public.projects p on p.id=m.project_id and p.organization_id=m.organization_id
 where m.organization_id=p_org and m.asset_id=p_asset and m.status not in ('returned','cancelled') and p.deleted_at is null and p.status::text not in ('cancelled','archived')
 union all
 select 'campaign_materials',m.id,private.asset_use_window(m.starts_at,m.ends_at,c.start_date,c.end_date)
 from public.campaign_materials m join public.campaigns c on c.id=m.campaign_id and c.organization_id=m.organization_id
 where m.organization_id=p_org and m.asset_id=p_asset and m.status not in ('returned','cancelled') and c.deleted_at is null and c.status::text not in ('cancelled','archived')
 union all
 select 'content_materials',m.id,private.asset_use_window(m.starts_at,m.ends_at,null,null)
 from public.content_materials m join public.content_items c on c.id=m.content_id and c.organization_id=m.organization_id
 where m.organization_id=p_org and m.asset_id=p_asset and m.status not in ('returned','cancelled') and c.deleted_at is null and c.status::text<>'archived';
$$;
revoke all on function private.asset_bookings(uuid,uuid) from public,anon,authenticated;

create or replace function private.guard_material_reservation() returns trigger language plpgsql security definer set search_path='' as $$
declare item public.assets; use_period tstzrange; start_day date; end_day date; start_time timestamptz; end_time timestamptz; permitted boolean;
begin
 if new.asset_id is null or new.status in ('returned','cancelled') then return new;end if;
 permitted:=case tg_table_name
  when 'event_materials' then private.can_manage_events(new.organization_id)
  when 'project_materials' then private.can_manage_projects(new.organization_id)
  when 'campaign_materials' then private.is_org_manager(new.organization_id)
  else private.can_manage_content(new.organization_id) end;
 if auth.uid() is null and session_user not in ('postgres','supabase_admin') then raise exception 'asset_no_access' using errcode='42501';end if;
 if auth.uid() is not null and not permitted then raise exception 'asset_no_access' using errcode='42501';end if;
 -- Acquire the common asset lock before checking other reservations or repairs.
 select * into item from public.assets where id=new.asset_id and organization_id=new.organization_id for update;
 if not found or item.deleted_at is not null or item.status in ('maintenance','returned_to_owner','retired','lost','archived') then raise exception 'asset_unavailable' using errcode='23514';end if;
 if exists(select 1 from public.tasks where organization_id=new.organization_id and repair_asset_id=new.asset_id and deleted_at is null and status::text not in ('done','cancelled','archived')) then raise exception 'asset_in_repair' using errcode='23514';end if;
 if tg_table_name='event_materials' then
  select coalesce(new.pickup_at,e.start_at),coalesce(new.return_at,e.end_at),e.start_date,e.end_date into start_time,end_time,start_day,end_day from public.events e where e.id=new.event_id and e.organization_id=new.organization_id;
 elsif tg_table_name='project_materials' then
  select new.starts_at,new.ends_at,p.start_date,p.due_date into start_time,end_time,start_day,end_day from public.projects p where p.id=new.project_id and p.organization_id=new.organization_id;
 elsif tg_table_name='campaign_materials' then
  select new.starts_at,new.ends_at,c.start_date,c.end_date into start_time,end_time,start_day,end_day from public.campaigns c where c.id=new.campaign_id and c.organization_id=new.organization_id;
 else
  start_time:=new.starts_at; end_time:=new.ends_at;
 end if;
 use_period:=private.asset_use_window(start_time,end_time,start_day,end_day);
 if lower_inf(use_period) or upper_inf(use_period) or isempty(use_period) then raise exception 'asset_reservation_period_required' using errcode='23514';end if;
 -- Bruikleen: alleen binnen de afgesproken periode (datums in Brusselse tijd, einddag inbegrepen).
 if (item.available_from is not null and lower(use_period) < (item.available_from::timestamp at time zone 'Europe/Brussels'))
  or (item.available_until is not null and upper(use_period) > ((item.available_until+1)::timestamp at time zone 'Europe/Brussels')) then
  raise exception 'asset_outside_loan_period' using errcode='23514';end if;
 if exists(select 1 from private.asset_bookings(new.organization_id,new.asset_id) b where not(b.source_table=tg_table_name and b.source_id=new.id) and b.period && use_period) then raise exception 'asset_already_reserved' using errcode='23514';end if;
 return new;
end $$;
revoke all on function private.guard_material_reservation() from public,anon,authenticated;
create trigger guard_campaign_asset_reservation before insert or update of asset_id,status,starts_at,ends_at,campaign_id,organization_id on public.campaign_materials for each row execute function private.guard_material_reservation();
create trigger guard_content_asset_reservation before insert or update of asset_id,status,starts_at,ends_at,content_id,organization_id on public.content_materials for each row execute function private.guard_material_reservation();

-- Naam volgt het gekozen materiaal; identiteit van de rij blijft vast.
create function private.guard_asset_reservation_row() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.organization_id<>old.organization_id or new.created_by<>old.created_by
   or (tg_table_name='campaign_materials' and new.campaign_id<>old.campaign_id)
   or (tg_table_name='content_materials' and new.content_id<>old.content_id) then
   raise exception 'asset_reservation_identity_changed' using errcode='42501';end if;
  new.created_at:=old.created_at;
 end if;
 select a.name into new.name from public.assets a where a.id=new.asset_id and a.organization_id=new.organization_id and a.deleted_at is null;
 if new.name is null then raise exception 'asset_unavailable' using errcode='23514';end if;
 new.updated_at:=now();
 return new;
end $$;
revoke all on function private.guard_asset_reservation_row() from public,anon,authenticated;
create trigger guard_campaign_material_row before insert or update on public.campaign_materials for each row execute function private.guard_asset_reservation_row();
create trigger guard_content_material_row before insert or update on public.content_materials for each row execute function private.guard_asset_reservation_row();

-- Kalender: "niet beschikbaar" volgt de nieuwe statussen; bruikleenperiode mee voor de lijst.
create or replace function private.asset_booking_calendar(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not private.is_active_member(p_organization_id) then raise exception 'asset_no_access' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'asOf',now(),'unavailable',a.status in ('maintenance','returned_to_owner','retired','lost','archived'),
  'availableFrom',a.available_from,'availableUntil',a.available_until,
  'repair',exists(select 1 from public.tasks t where t.organization_id=p_organization_id and t.repair_asset_id=a.id and t.deleted_at is null and t.status::text not in ('done','cancelled','archived')),
  'bookings',coalesce((select jsonb_agg(jsonb_build_object('table',b.source_table,'id',b.source_id,'start',lower(b.period),'end',upper(b.period))) from private.asset_bookings(p_organization_id,a.id) b),'[]'::jsonb))),'[]'::jsonb)
  into result from public.assets a where a.organization_id=p_organization_id and a.deleted_at is null;
 return result;
end $$;

-- 4. Bulkacties en dupliceren met de nieuwe statussen en velden
create or replace function public.bulk_asset_action(p_organization_id uuid,p_ids uuid[],p_mode text,
 p_change_location boolean default false,p_location text default null,
 p_change_status boolean default false,p_status text default null) returns integer
language plpgsql security invoker set search_path='' as $$
declare expected integer; matched integer; updated integer; stamp timestamptz:=now();
begin
 if auth.uid() is null or not private.is_org_manager(p_organization_id) then raise exception 'asset_bulk_no_access' using errcode='42501';end if;
 expected:=cardinality(p_ids);
 if expected is null or expected<1 or expected>1000 or array_position(p_ids,null) is not null
 or (select count(distinct id) from unnest(p_ids) id)<>expected
 or p_mode is null or p_mode not in ('update','archive','delete') then raise exception 'asset_bulk_fields' using errcode='23514';end if;
 if p_mode='update' and (not (coalesce(p_change_location,false) or coalesce(p_change_status,false))
 or (p_change_location and char_length(p_location)>300)
 or (p_change_status and (p_status is null or p_status not in ('planned','active','maintenance','returned_to_owner','retired','lost','archived')))) then raise exception 'asset_bulk_fields' using errcode='23514';end if;
 select count(*) into matched from (select id from public.assets
 where organization_id=p_organization_id and id=any(p_ids) and deleted_at is null order by id for update) locked;
 if matched<>expected then raise exception 'asset_selection_unavailable' using errcode='40001';end if;
 update public.assets set
 location=case when p_mode='update' and p_change_location then nullif(trim(p_location),'') else location end,
 status=case when p_mode='archive' then 'archived' when p_mode='update' and p_change_status then p_status else status end,
 deleted_at=case when p_mode='delete' then stamp else deleted_at end,updated_at=stamp
 where organization_id=p_organization_id and id=any(p_ids) and deleted_at is null;
 get diagnostics updated=row_count;
 if updated<>expected then raise exception 'asset_selection_unavailable' using errcode='40001';end if;
 return updated;
end $$;

create or replace function public.duplicate_assets(p_organization_id uuid,p_ids uuid[]) returns uuid[]
language plpgsql security invoker set search_path='' as $$
declare item public.assets; copy_id uuid; copies uuid[]:='{}'; matched integer;
begin
 if auth.uid() is null or not private.is_org_manager(p_organization_id) then raise exception 'asset_no_access' using errcode='42501';end if;
 if coalesce(cardinality(p_ids),0) not between 1 and 100 or (select count(distinct id) from unnest(p_ids) id)<>cardinality(p_ids) then raise exception 'asset_selection_unavailable' using errcode='23514';end if;
 perform 1 from public.assets where organization_id=p_organization_id and id=any(p_ids) and deleted_at is null order by id for update;
 select count(*) into matched from public.assets where organization_id=p_organization_id and id=any(p_ids) and deleted_at is null;
 if matched<>cardinality(p_ids) then raise exception 'asset_selection_unavailable' using errcode='42501';end if;
 for item in select * from public.assets where organization_id=p_organization_id and id=any(p_ids) and deleted_at is null order by id loop
  insert into public.assets(organization_id,name,asset_type,status,acquisition_type,owner_person_id,holder_person_id,owner_partner_id,location,acquired_date,purchase_value,current_value,available_from,available_until,supplier_id,notes,created_by)
  values(p_organization_id,left(item.name,171)||' (kopie)',item.asset_type,'planned',item.acquisition_type,item.owner_person_id,item.holder_person_id,item.owner_partner_id,item.location,item.acquired_date,item.purchase_value,item.current_value,item.available_from,item.available_until,item.supplier_id,item.notes,auth.uid())
  returning id into copy_id;
  insert into public.asset_document_links(organization_id,asset_id,document_id,label,url,link_type,position,created_by)
   select p_organization_id,copy_id,document_id,label,url,link_type,position,auth.uid() from public.asset_document_links where organization_id=p_organization_id and asset_id=item.id;
  copies:=array_append(copies,copy_id);
 end loop;
 return copies;
end $$;

notify pgrst,'reload schema';
commit;
