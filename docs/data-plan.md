# SparkTracker: data analysis and plan

> **Note:** analysis dated 2026-12-17. The SQL below (also in [`supabase/`](../supabase/)) has **not** been applied to the database.

Date: 2026-12-17. Supabase project `qcginwkfkawkktlmdiwa`, table `public.events`.
I only ran read-only queries. Nothing in Supabase was changed and nothing was merged to `master`.

## What the data looks like

7,694 events since 2025-11-29.

| Event | Rows | Distinct users |
| --- | --- | --- |
| page_load | 3,047 | 1,492 |
| scroll_depth_pixel | 1,335 | 243 |
| session_end | 1,329 | 211 |
| button_click | 1,057 | 146 |
| scroll_depth_percentage | 872 | 206 |
| form_submit | 54 | 24 |

By host: vonkprogramming.nl 6,506 events (1,494 users), localhost:3000 1,188 events (6 users).

## Problems found

1. **Typed form data is stored.** All 54 `form_submit` rows contain non-empty field values, and every one has fields named like name, mail, phone or message. Only passwords were masked. This is personal data in a table anyone with DB access can read.
2. **Durations are unusable.** `session_end` averages 2,130 s (35 min), max 556,293 s (6.4 days). Duration was wall clock since script load, so tabs left open inflate it. 122 `session_end` rows have duration 0.
3. **`session_end` is missing for most visits.** 1,329 `session_end` vs 3,047 `page_load` (44%). `beforeunload` is unreliable, especially on mobile.
4. **Noise.** About 15% of rows are localhost (1,188). About 10% (742) have bot-like user agents (bot, crawl, spider, headless, lighthouse, preview, curl, python, axios). Most of the 1,492 "users" only ever send `page_load`.
5. **Can't tie events to a visit.** There is only `user_id`, no session or page id.
6. **Page views are undercounted** if the site routes client side, because `page_load` only fires on a full load.
7. **Short pages fire bogus milestones.** If the page doesn't scroll, the 50% and 100% events fired immediately.
8. **URLs aren't cleaned.** 70 rows have query strings in `url`.
9. **21 rows have no `user_id`.**

## What I changed in the repo (branch `improve-data-quality`, commit 8c828ee)

- Form values are never sent, only field name, type and `filled`.
- Query strings and hashes are removed from `url`, `referrer`, link hrefs and form actions. mailto:/tel: links are reduced to the protocol.
- New in `metadata` (so no DB change is needed): `v: 2`, `session_id`, `page_id`, `is_dev`, `viewport`, `dpr`, `utm`, `elapsed`, `reason`, link `href` and `outbound`, page load `perf`.
- `duration` is now active (visible) seconds. Wall clock goes to `metadata.elapsed`.
- `session_end` is sent when the tab is hidden, on pagehide, and on SPA route change. A page can send several, use the latest per `page_id`.
- SPA route changes send a new `page_load` with `metadata.spa = true`.
- Skips bots, webdriver, prerender, Do Not Track and Global Privacy Control.
- One delegated click listener instead of re-scanning the page every second. Dynamic buttons now work.
- Percentage milestones are 25/50/75/100 and only fire on pages that scroll.
- Works when the script loads after the window `load` event.
- Storage failures (private mode) no longer break tracking. A corrupted stored id is replaced.
- Code split into `src/tracker.js` for testing. The old tests were stale (they read `body.element`, which lives under `metadata`), so I rewrote them. 31 tests pass and `dist/` is rebuilt.

**Effects on your analysis:** `duration` means something different from v2 on (filter on `metadata->>'v' = '2'`). Counts will drop a bit because of bots and DNT. Old rows keep their old shape.

## Plan

### Step 1: ship the code (you decide)
1. Review the branch, merge to `master`, tag `v1.1.0`.
2. If the site loads `@master` from jsDelivr, it goes live within up to 12 hours. Pin the tag in the website instead. I did not open the website repo, so I don't know how it imports the tracker.

### Step 2: clean existing rows (needs your OK, I have not run these)
```sql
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
```
Take a backup or Supabase branch first. If the form data was ever shown to anyone else, consider whether those visitors need to be told.

### Step 3: schema migration (test on a Supabase branch first)
Today `created_at` is `timestamp without time zone` and only the primary key is indexed. Generated columns read from `metadata`, so the tracker doesn't need to change:
```sql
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
```
Check that the generated expressions are accepted (cast immutability) on the branch before running on production. Adding a name allow-list check is possible too, but then every new event name needs a migration.

### Step 4: make the data easy to use
```sql
create view public.events_clean with (security_invoker = true) as
select * from public.events
where not coalesce(is_dev, false)
  and user_agent !~* 'bot|crawl|spider|headless|lighthouse|preview|curl|python|axios';

create view public.page_views with (security_invoker = true) as
select page_id, session_id, user_id, min(created_at) started_at,
       max(duration) filter (where name = 'session_end') active_seconds,
       max(scroll) filter (where name = 'session_end') max_scroll_px
from public.events_clean
where metadata->>'v' = '2'
group by page_id, session_id, user_id;
```
Add a retention rule, for example roll raw events older than 13 months into daily counts and delete them.

### Step 5: verify a week after deploy
- `session_end` rows per `page_load` is well above 44%.
- Average active seconds is minutes, not tens of minutes.
- `form_submit` rows have no `value` key anywhere.
- No `?` in new `url` values.
- Share of `metadata->>'v' = '2'` rows grows to about 100%.

## Caveats
- I did not test the new tracker in a real browser, only in jsdom tests.
- Several Supabase queries failed with Bad Gateway at first and were retried. All numbers above come from queries that returned successfully.
