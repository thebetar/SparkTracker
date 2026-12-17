-- NOT APPLIED. Review and test on a Supabase branch first.
-- Step 4 of docs/data-plan.md: analysis views. Requires 02_schema_migration.sql (is_dev, session_id, page_id).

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
