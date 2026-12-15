-- 0019_reports.sql
-- Phase 2c: anyone signed in can report a post, comment, profile or gym.
-- Reporters see only their own reports; the admin sees all and decides
-- (functions in 0020). One report per person per thing; 20 reports a day.

create table public.reports (
  id             uuid primary key default gen_random_uuid(),
  reporter_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_type    text not null check (target_type in ('post','comment','profile','school')),
  target_id      uuid not null,
  reason         text not null check (reason in ('spam','harassment','nudity','minor_safety','violence','other')),
  details        text check (char_length(details) <= 500),
  status         text not null default 'open' check (status in ('open','actioned','dismissed')),
  reviewed_by    uuid references public.profiles (id),
  reviewed_at    timestamptz,
  action_taken   text,
  created_at     timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index on public.reports (status, created_at desc);
create index on public.reports (target_type, target_id);
alter table public.reports enable row level security;

-- The thing reported must exist, and no more than 20 reports a day.
create or replace function public.report_check()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_exists boolean;
begin
  if (select count(*) from public.reports where reporter_id = new.reporter_id
      and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'report_limit' using hint = 'You can send 20 reports a day.';
  end if;
  v_exists := case new.target_type
    when 'post'    then exists (select 1 from public.posts    where id = new.target_id)
    when 'comment' then exists (select 1 from public.comments where id = new.target_id)
    when 'profile' then exists (select 1 from public.profiles where id = new.target_id)
    when 'school'  then exists (select 1 from public.schools  where id = new.target_id)
  end;
  if not coalesce(v_exists, false) then
    raise exception 'report_target_missing';
  end if;
  return new;
end;
$$;
create trigger reports_check before insert on public.reports
  for each row execute function public.report_check();

revoke all on public.reports from anon, authenticated;
grant select on public.reports to authenticated;
grant insert (target_type, target_id, reason, details) on public.reports to authenticated;
-- No update/delete grants: only the admin functions in 0020 change reports.

create policy "reports: read own or admin"
  on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()) or public.is_admin());

create policy "reports: report as yourself"
  on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and not public.is_banned());
