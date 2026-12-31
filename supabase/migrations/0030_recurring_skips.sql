-- 0030: weekly repeating open mats + "skip this date" for classes and open mats.
--
-- Open mats: repeat_days (0 = Sunday … 6 = Saturday) makes one row a weekly
-- series. starts_at sets the first possible date, the start time and (with
-- ends_at) the length. The series runs on those weekdays from that date on,
-- until repeat_until (a date, inclusive) or with no end. Cancelling the row
-- (status = 'cancelled') cancels the whole series (the app then leaves it
-- off members' schedules; the owner can restore it).
--
-- schedule_skips: one row per skipped date of a class or an open mat series.
-- skip_date is the local calendar date of that session. The app shows skipped
-- sessions as cancelled. Same access as the schedule itself: anyone who can
-- see the gym's schedule can see its skips; the gym's staff who can publish
-- the schedule (school_can_publish) can add and remove them.

-- ── 1. Repeating open mats ──────────────────────────────────
alter table public.open_mats
  add column repeat_days  smallint[],
  add column repeat_until date;

alter table public.open_mats
  add constraint open_mats_repeat_days_check check (
    repeat_days is null or (
      array_ndims(repeat_days) = 1
      and cardinality(repeat_days) between 1 and 7
      and repeat_days <@ array[0,1,2,3,4,5,6]::smallint[])),
  add constraint open_mats_repeat_until_check check (repeat_until is null or repeat_days is not null);

create index open_mats_repeating_idx on public.open_mats (school_id) where repeat_days is not null;

-- ── 2. Skipped dates ────────────────────────────────────────
create table public.schedule_skips (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools (id) on delete cascade,
  class_id     uuid references public.classes (id) on delete cascade,
  open_mat_id  uuid references public.open_mats (id) on delete cascade,
  skip_date    date not null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  check ((class_id is null) <> (open_mat_id is null))
);
create unique index schedule_skips_class_date    on public.schedule_skips (class_id, skip_date)    where class_id is not null;
create unique index schedule_skips_open_mat_date on public.schedule_skips (open_mat_id, skip_date) where open_mat_id is not null;
create index schedule_skips_school_date on public.schedule_skips (school_id, skip_date);

-- The skip belongs to the same gym as its class / open mat; dates stay near
-- today; created_by is whoever added it.
create or replace function public.schedule_skip_check()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_school uuid;
begin
  -- Signed-in callers must be allowed to publish this gym's schedule first.
  if auth.uid() is not null and not public.school_can_publish(new.school_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.class_id is not null then
    select school_id into v_school from public.classes where id = new.class_id;
  else
    select school_id into v_school from public.open_mats where id = new.open_mat_id;
  end if;
  if v_school is null or v_school <> new.school_id then
    raise exception 'skip_wrong_gym' using hint = 'That session belongs to another gym.';
  end if;
  if new.skip_date < current_date - 1 or new.skip_date > current_date + 366 then
    raise exception 'skip_date_range' using hint = 'Pick a date within the next year.';
  end if;
  new.created_by := auth.uid();
  return new;
end;
$$;
create trigger schedule_skips_check before insert on public.schedule_skips
  for each row execute function public.schedule_skip_check();

alter table public.schedule_skips enable row level security;
revoke all on public.schedule_skips from anon, authenticated;
grant select (id, school_id, class_id, open_mat_id, skip_date, created_at) on public.schedule_skips to anon, authenticated;
grant insert, delete on public.schedule_skips to authenticated;  -- no update: delete and re-add

create policy "schedule_skips: read" on public.schedule_skips for select to anon, authenticated
  using (public.school_is_visible(school_id));
create policy "schedule_skips: staff add" on public.schedule_skips for insert to authenticated
  with check (public.school_can_publish(school_id));
create policy "schedule_skips: staff delete" on public.schedule_skips for delete to authenticated
  using (public.school_can_publish(school_id));

revoke execute on function public.schedule_skip_check() from public, anon, authenticated;
