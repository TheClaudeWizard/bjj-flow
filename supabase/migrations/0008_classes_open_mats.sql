-- 0008_classes_open_mats.sql
-- Phase 1: weekly class schedule + open mats.
-- Read: everyone (even logged out) for verified schools; staff always.
-- Write: staff of a VERIFIED school that has the School plan
-- (or a founding grant).

create or replace function public.school_can_publish(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_school_staff(p_school) and not public.is_banned()
     and exists (select 1 from public.schools where id = p_school and status = 'verified')
     and public.school_has_tier(p_school);
$$;

create or replace function public.school_is_visible(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.schools where id = p_school and status = 'verified')
      or public.is_school_staff(p_school) or public.is_admin();
$$;

create table public.classes (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 60),
  day_of_week  smallint not null check (day_of_week between 0 and 6), -- 0 = Sunday
  start_time   time not null,
  end_time     time,
  kind         text not null default 'gi' check (kind in ('gi','nogi','kids','comp','other')),
  instructor   text check (char_length(instructor) <= 60),
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index on public.classes (school_id);

create table public.open_mats (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools (id) on delete cascade,
  starts_at          timestamptz not null,
  ends_at            timestamptz,
  title              text not null default 'Open mat' check (char_length(title) <= 60),
  details            text check (char_length(details) <= 500),
  gi_nogi            text not null default 'both' check (gi_nogi in ('gi','nogi','both')),
  drop_in_fee_cents  int check (drop_in_fee_cents between 0 and 100000),
  status             text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  created_at         timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index on public.open_mats (starts_at);
create index on public.open_mats (school_id);

alter table public.classes   enable row level security;
alter table public.open_mats enable row level security;

revoke all on public.classes   from anon, authenticated;
revoke all on public.open_mats from anon, authenticated;
grant select on public.classes, public.open_mats to anon, authenticated;
grant insert, update, delete on public.classes, public.open_mats to authenticated;
grant execute on function public.school_is_visible(uuid) to anon, authenticated;

create policy "classes: read" on public.classes for select to anon, authenticated
  using (public.school_is_visible(school_id));
create policy "classes: staff add" on public.classes for insert to authenticated
  with check (public.school_can_publish(school_id));
create policy "classes: staff edit" on public.classes for update to authenticated
  using (public.school_can_publish(school_id))
  with check (public.school_can_publish(school_id));
create policy "classes: staff delete" on public.classes for delete to authenticated
  using (public.school_can_publish(school_id));

create policy "open_mats: read" on public.open_mats for select to anon, authenticated
  using (public.school_is_visible(school_id));
create policy "open_mats: staff add" on public.open_mats for insert to authenticated
  with check (public.school_can_publish(school_id));
create policy "open_mats: staff edit" on public.open_mats for update to authenticated
  using (public.school_can_publish(school_id))
  with check (public.school_can_publish(school_id));
create policy "open_mats: staff delete" on public.open_mats for delete to authenticated
  using (public.school_can_publish(school_id));
