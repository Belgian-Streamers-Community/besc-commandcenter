begin;
-- Mijn Bucks op de website (bouwplan spoor 3, stap 2; Linda 20/12/2026): iedereen die inlogt,
-- ziet alleen het EIGEN saldo, XP/niveau en de eigen geschiedenis. Geen lidmaatschap vereist,
-- geen winkel, geen aanvragen, geen gegevens van anderen. Alleen lezen.
create function public.website_bucks_me(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); o uuid; a public.reward_accounts;
begin
 if uid is null or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then
  raise exception 'not_authorized' using errcode='42501';
 end if;
 if p_offset is null or p_offset<0 or p_offset>975 then raise exception 'invalid_offset' using errcode='22023'; end if;
 select id into o from public.organizations where slug='besc';
 if o is null then raise exception 'not_available' using errcode='42501'; end if;
 select * into a from public.reward_accounts where organization_id=o and user_id=uid;
 return jsonb_build_object(
  'xp',coalesce(a.xp,0),'bucks',coalesce(a.bucks,0),'reserved',coalesce(a.reserved,0),
  'available',coalesce(a.bucks-a.reserved,0),
  'level',(select count(*) from public.reward_settings s,unnest(s.level_thresholds) t where s.organization_id=o and t<=coalesce(a.xp,0)),
  'next_level_xp',(select min(t) from public.reward_settings s,unnest(s.level_thresholds) t where s.organization_id=o and t>coalesce(a.xp,0)),
  'discord_linked',exists(select 1 from auth.identities i where i.user_id=uid and i.provider='discord'),
  'ledger',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'xp_delta',l.xp_delta,'bucks_delta',l.bucks_delta,'reason',l.reason,'created_at',l.created_at) order by l.created_at desc,l.id desc)
   from (select * from public.reward_ledger where organization_id=o and user_id=uid order by created_at desc,id desc limit 25 offset p_offset) l),'[]'::jsonb));
end$$;
revoke all on function public.website_bucks_me(integer) from public,anon;
grant execute on function public.website_bucks_me(integer) to authenticated;
commit;
