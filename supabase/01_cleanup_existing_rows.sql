-- NOT APPLIED. Review and test on a Supabase branch first.
-- Step 2 of docs/data-plan.md: clean existing rows. Take a backup first.

-- remove typed values from existing form_submit rows (54 rows)
update public.events
set metadata = jsonb_set(metadata, '{form,fields}',
  (select coalesce(jsonb_agg((f - 'value') || jsonb_build_object('filled', coalesce(f->>'value','') <> '')), '[]'::jsonb)
   from jsonb_array_elements(metadata->'form'->'fields') f))
where name = 'form_submit' and metadata->'form'->'fields' is not null;

-- strip query strings and hashes (70+ rows)
update public.events
set url = regexp_replace(url, '[?#].*$', ''),
    referrer = regexp_replace(referrer, '[?#].*$', '')
where url ~ '[?#]' or referrer ~ '[?#]';
