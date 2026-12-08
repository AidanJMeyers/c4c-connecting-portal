-- Connections 4 Change: the two scheduled jobs.
-- Run once in the Supabase SQL editor after the migrations. Safe to run again: a job with
-- the same name is replaced, not duplicated. (Applied on 2026-12-08.)
-- These live here, not in supabase/migrations, because the test database has no scheduler.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- 1. Monthly presenter check-in: 9:00 AM Eastern (14:00 UTC) on the 1st of each month.
select cron.schedule('c4c-monthly-checkin', '0 14 1 * *', $$select public.queue_profile_checkins()$$);

-- 2. Mail sender: every two minutes, and only when something is waiting to go out.
select cron.schedule('c4c-send-mail', '*/2 * * * *', $$
  select net.http_post(
    url := 'https://znzmqrrocikuxoesvaxc.supabase.co/functions/v1/send-queue',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-c4c-sender', (select value from public.private_settings where key = 'mail_sender_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
  where exists (select 1 from public.email_outbox where status = 'queued');
$$);

-- To see the jobs and their recent runs:
--   select jobname, schedule, active from cron.job;
--   select jobid, status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
-- To stop one:  select cron.unschedule('c4c-send-mail');
