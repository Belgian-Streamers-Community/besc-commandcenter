-- Social posts worden uitsluitend in Social planning (public.social_posts) gemaakt.
-- Content Studio behoudt productie-items (blog, video, podcast, ...) en start voortaan op "Idee".
-- Bestaande content met type social_post blijft geldig: de keuze blijft dan voor die organisatie bestaan.
begin;
alter table public.content_items alter column content_type set default 'idea';

alter table public.dossier_choice_options disable trigger guard_dossier_choice_option;
insert into public.dossier_choice_options(organization_id,set_key,value,label,position,is_default)
 select distinct organization_id,'content_items.content_type','idea','Idee',0,false from public.dossier_choice_options
 where set_key='content_items.content_type' on conflict do nothing;
update public.dossier_choice_options set is_default=(value='idea')
 where set_key='content_items.content_type' and value in ('idea','social_post');
delete from public.dossier_choice_options o
 where o.set_key='content_items.content_type' and o.value='social_post'
 and not exists(select 1 from public.content_items c where c.organization_id=o.organization_id and c.content_type='social_post');
alter table public.dossier_choice_options enable trigger guard_dossier_choice_option;

-- Nieuwe organisaties krijgen dezelfde standaard: catalogus zonder social_post, standaard idea.
do $$declare definitions jsonb;begin
 select jsonb_agg(case when item->>'key'='content_items.content_type'
  then jsonb_set(jsonb_set(item,'{defaultValue}','"idea"'),'{values}',(select jsonb_agg(v) from jsonb_array_elements(item->'values') v where v->>'value'<>'social_post'))
  else item end) into definitions from jsonb_array_elements(private.dossier_choice_catalog()) item;
 execute format('create or replace function private.dossier_choice_catalog() returns jsonb language sql immutable set search_path='''' as %L',format('select %L::jsonb',definitions::text));
end$$;
notify pgrst,'reload schema';
commit;
