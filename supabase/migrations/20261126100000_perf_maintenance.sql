-- Performance housekeeping (2026-11-26)
-- 1. Raw webhook payloads were never pruned: 130k processed rows / ~190 MB, 259k updates of bloat.
--    Keep 14 days of processed events (for debugging / retries); failed ones are kept.
-- 2. pg_cron run history (one row per minute) had grown to 80k rows / 35 MB. Keep 3 days.
-- 3. Three tables were in the realtime publication but nothing in the app subscribes to them;
--    every change to them still had to be decoded by the realtime server.
-- 4. Index for the "newest leads" catch-up query (org + created_at) the app runs every 20 s per open tab.

delete from webhook_events where status = 'processed' and received_at < now() - interval '14 days';
delete from cron.job_run_details where end_time < now() - interval '3 days';

do $$
begin
  perform cron.unschedule('prune-webhook-events') where exists (select 1 from cron.job where jobname = 'prune-webhook-events');
  perform cron.unschedule('prune-cron-history') where exists (select 1 from cron.job where jobname = 'prune-cron-history');
end $$;

select cron.schedule('prune-webhook-events', '17 3 * * *',
  $$delete from public.webhook_events where status = 'processed' and received_at < now() - interval '14 days'$$);
select cron.schedule('prune-cron-history', '23 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);

alter publication supabase_realtime drop table automation_held_sends;
alter publication supabase_realtime drop table wa_groups;
alter publication supabase_realtime drop table wa_group_members;

create index if not exists contacts_org_created_idx on contacts (org_id, created_at desc);
