-- Artikels mogen tabellen en tussenkopjes bevatten (h2, h3, table, caption, thead, tbody, tr, th, td).
-- Zelfde regel als voorheen: enkel kale tags, geen attributen, geen andere HTML.
-- Beelden tussen de tekst gebeuren met een tekstmarkering [[beeld:N]] die naar de goedgekeurde media van de revisie verwijst; daarvoor is geen HTML nodig.
create or replace function private.f1_public_payload(p jsonb,t text) returns jsonb language plpgsql immutable set search_path='' as $$declare a text[];m jsonb;h text;begin
 a:=array['title','summary','body','slug','locale','media'];if t='event' then a:=a||array['starts_at','ends_at','timezone','location_label','registration_url'];end if;
 if jsonb_typeof(p->'title') is distinct from 'string' or jsonb_typeof(p->'slug') is distinct from 'string' or jsonb_typeof(p->'locale') is distinct from 'string' or(p?'summary' and jsonb_typeof(p->'summary') is distinct from 'string') then raise exception 'f1_public_payload_invalid' using errcode='22023';end if;
 if jsonb_typeof(p) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p) k where not k=any(a)) or length(btrim(coalesce(p->>'title','')))<2 or length(p->>'title')>240 or length(coalesce(p->>'summary',''))>2000 or coalesce(p->>'slug','')!~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p->>'slug')>160 or coalesce(p->>'locale','') not in('nl-BE','fr-BE','en') then raise exception 'f1_public_payload_invalid' using errcode='22023';end if;
 if p->'body'->>'format' is distinct from 'sanitized_html' or jsonb_typeof(p->'body')<>'object' or exists(select 1 from jsonb_object_keys(p->'body') k where k not in('format','value')) then raise exception 'f1_public_body_invalid';end if;
 h:=p->'body'->>'value';if jsonb_typeof(p->'body'->'value') is distinct from 'string' or h is null or length(h)>32000 or regexp_replace(h,'</?(p|strong|em|ul|ol|li|br|h2|h3|table|caption|thead|tbody|tr|th|td)\s*/?>','','gi') ~ '[<>]' then raise exception 'f1_public_html_unsafe';end if;
 if jsonb_typeof(p->'media') is distinct from 'array' or jsonb_array_length(p->'media')>10 then raise exception 'f1_public_media_invalid';end if;
 for m in select value from jsonb_array_elements(p->'media') loop
  if jsonb_typeof(m)<>'object' or exists(select 1 from jsonb_object_keys(m) k where k not in('url','alt','credit')) or coalesce(m->>'url','')!~ '^https://[^[:space:]?#]+$' or lower(m->>'url') ~ '(localhost|127[.]|/sign/|/private/)' or length(btrim(coalesce(m->>'alt','')))<2 or length(m->>'alt')>500 or length(coalesce(m->>'credit',''))>500 then raise exception 'f1_public_media_unsafe';end if;
 end loop;
 if t='event' then
  if jsonb_typeof(p->'starts_at') is distinct from 'string' or jsonb_typeof(p->'ends_at') is distinct from 'string' or(p?'location_label' and jsonb_typeof(p->'location_label') is distinct from 'string') or(p?'registration_url' and jsonb_typeof(p->'registration_url') is distinct from 'string') then raise exception 'f1_public_payload_invalid';end if;
  if nullif(p->>'starts_at','')::timestamptz is null or nullif(p->>'ends_at','')::timestamptz is null or(p->>'ends_at')::timestamptz<=(p->>'starts_at')::timestamptz or p->>'timezone' is distinct from 'Europe/Brussels' then raise exception 'f1_event_time_required';end if;
  if nullif(p->>'registration_url','') is not null and (p->>'registration_url'!~ '^https://[^[:space:]]+$' or lower(p->>'registration_url') ~ '(localhost|127[.]|javascript:|/sign/|/private/)') then raise exception 'f1_public_url_unsafe';end if;
 end if;
 return p;
end$$;
revoke all on function private.f1_public_payload(jsonb,text) from public,anon,authenticated,service_role;
