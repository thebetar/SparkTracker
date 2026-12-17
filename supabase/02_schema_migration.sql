-- NOT APPLIED. Review and test on a Supabase branch first.
-- Step 3 of docs/data-plan.md: schema migration (generated columns, indexes, size check).

alter table public.events
  alter column created_at type timestamptz using created_at at time zone 'UTC',
  add column host text generated always as (split_part(url, '/', 3)) stored,
  add column is_dev boolean generated always as (
    coalesce((metadata->>'is_dev')::boolean, split_part(url, '/', 3) like 'localhost%')) stored,
  add column session_id uuid generated always as (
    case when metadata->>'session_id' ~* '^[0-9a-f-]{36}$' then (metadata->>'session_id')::uuid end) stored,
  add column page_id uuid generated always as (
    case when metadata->>'page_id' ~* '^[0-9a-f-]{36}$' then (metadata->>'page_id')::uuid end) stored;

create index events_created_at_idx on public.events (created_at desc);
create index events_name_created_idx on public.events (name, created_at desc);
create index events_session_idx on public.events (session_id);
create index events_user_idx on public.events (user_id);

-- cheap abuse limits, enforced on new rows only
alter table public.events
  add constraint events_size_check check (length(url) < 2048 and pg_column_size(metadata) < 8192) not valid;
