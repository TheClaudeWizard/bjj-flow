-- 0007_roster.sql
-- Phase 1: the gym's real student list, including kids with NO account.
-- Staff of that school (and admin) only. Never public, never members.

create table public.roster_entries (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools (id) on delete cascade,
  display_name    text not null check (char_length(display_name) between 1 and 60),
  belt            text not null default 'white'
                  check (belt in ('white','grey','yellow','orange','green',
                                  'blue','purple','brown','black')),
  stripes         smallint not null default 0 check (stripes between 0 and 6),
  is_minor        boolean not null default false,
  linked_user_id  uuid references public.profiles (id) on delete set null,
  guardian_name   text check (char_length(guardian_name) <= 60),
  guardian_email  text check (char_length(guardian_email) <= 120),
  guardian_phone  text check (char_length(guardian_phone) <= 30),
  notes           text check (char_length(notes) <= 500),
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
create index on public.roster_entries (school_id);

alter table public.roster_entries enable row level security;

revoke all on public.roster_entries from anon, authenticated;
grant select, insert, update, delete on public.roster_entries to authenticated;

create policy "roster: staff or admin read"
  on public.roster_entries for select to authenticated
  using (public.is_school_staff(school_id) or public.is_admin());

-- A linked account must be a member of the same school.
create policy "roster: staff add"
  on public.roster_entries for insert to authenticated
  with check (public.is_school_staff(school_id) and not public.is_banned()
    and (linked_user_id is null or exists (select 1 from public.school_members m
         where m.school_id = roster_entries.school_id and m.user_id = linked_user_id)));

create policy "roster: staff edit"
  on public.roster_entries for update to authenticated
  using (public.is_school_staff(school_id) and not public.is_banned())
  with check (public.is_school_staff(school_id)
    and (linked_user_id is null or exists (select 1 from public.school_members m
         where m.school_id = roster_entries.school_id and m.user_id = linked_user_id)));

create policy "roster: staff delete"
  on public.roster_entries for delete to authenticated
  using (public.is_school_staff(school_id) and not public.is_banned());
