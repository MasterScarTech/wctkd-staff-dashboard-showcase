-- World Class Staff: scheduled jobs (pg_cron) — Oct 6 2026. Idempotent; run AFTER schema.sql.
--
--   psql ... -v cron_secret="$CRON_SECRET" -f supabase/cron.sql
--
-- cron_secret must equal the CRON_SECRET edge-function secret (it is stored in Supabase Vault as
-- 'wct_email_cron_secret' and sent by public.wct_email_tick() as the x-wct-cron header).
-- pg_cron runs in UTC: 08:15 UTC = 3:15 AM CDT (2:15 AM CST).
--
--   wct-email-enqueue      every 10 min  queue day-before / 2-hours-before shift reminders (opted-in staff only)
--   wct-email-tick         every 5 min   if the MASTER KILL SWITCH is ON and mail is due, call send-email-reminders
--   wct-contact-retention  daily         delete phone + email 6 months after a staffer's last day (audit-logged)
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;   -- not in public (security advisor); its functions live in schema net

select vault.update_secret(id, :'cron_secret') from vault.secrets where name = 'wct_email_cron_secret';
select vault.create_secret(:'cron_secret', 'wct_email_cron_secret', 'x-wct-cron header for send-email-reminders')
 where not exists (select 1 from vault.secrets where name = 'wct_email_cron_secret');

select cron.unschedule(jobname) from cron.job where jobname in ('wct-email-enqueue', 'wct-email-tick', 'wct-contact-retention');
select cron.schedule('wct-email-enqueue', '*/10 * * * *', 'select public.wct_enqueue_shift_reminders()');
select cron.schedule('wct-email-tick', '*/5 * * * *', 'select public.wct_email_tick()');
select cron.schedule('wct-contact-retention', '15 8 * * *', 'select public.wct_purge_departed_contacts()');
