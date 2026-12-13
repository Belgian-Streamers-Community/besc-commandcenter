-- Blok 2 (13/12/2026): sneller Command Center.
-- 1) Meldingen worden bij elke paginaweergave opnieuw berekend (gemeten ±0,5 s per pagina). Voortaan hoogstens
--    één keer per 5 minuten per gebruiker; tussendoor geeft refresh_my_notifications meteen 0 terug.
--    Bestaande meldingen, voorkeuren en de berekening zelf blijven ongewijzigd.
-- 2) Drie RLS-regels lazen auth.uid() per rij; nu één keer per query (Supabase-advies auth_rls_initplan).
--    Wie wat mag zien blijft exact hetzelfde.
create table private.notification_refresh_state(
 user_id uuid primary key references auth.users(id) on delete cascade,
 refreshed_at timestamptz not null
);
alter table private.notification_refresh_state enable row level security;
revoke all on table private.notification_refresh_state from public,anon,authenticated;

create or replace function private.notification_refresh_due(p_now timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$declare uid uuid:=auth.uid();last timestamptz;begin
 if uid is null then return false;end if;
 select refreshed_at into last from private.notification_refresh_state where user_id=uid for update;
 if last is not null and last>p_now-interval '5 minutes' and last<=p_now then return false;end if;
 insert into private.notification_refresh_state(user_id,refreshed_at) values(uid,p_now)
 on conflict(user_id) do update set refreshed_at=excluded.refreshed_at;
 return true;
end$$;
revoke all on function private.notification_refresh_due(timestamptz) from public,anon;
grant execute on function private.notification_refresh_due(timestamptz) to authenticated;

create or replace function public.refresh_my_notifications(p_now timestamp with time zone default now())
 returns integer language plpgsql set search_path to '' as $function$
begin
  if not private.notification_refresh_due(p_now) then return 0; end if;
  return public.generate_my_notifications(p_now)
    +public.generate_my_operational_notifications(p_now)
    +public.refresh_social_sync_notifications(p_now);
end $function$;

alter policy f1_assignments_read on public.workflow_assignments
 using (private.f1_human(organization_id) and ((user_id=(select auth.uid())) or private.f1_chair(organization_id)));
alter policy f1_consent_own_or_managed on public.consent_records
 using (private.f1_account(organization_id) and ((account_user_id=(select auth.uid())) or private.f1_role(organization_id,'consent_registrar'::text)));
alter policy f1_withdraw_own_or_managed on public.consent_withdrawals
 using (private.f1_account(organization_id) and ((withdrawn_by=(select auth.uid())) or private.f1_role(organization_id,'consent_registrar'::text)));
