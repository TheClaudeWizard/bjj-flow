-- 0025_minor_birthday_job.sql (optional)
-- Every day, accounts that turned 18 stop being treated as minors.
-- First turn on Cron: Supabase → Integrations → Cron → Enable.

select cron.schedule('bjjflow-turned-18', '17 7 * * *', 'select public.refresh_minors()');
