-- 0001_profiles.sql
-- Phase 0: profiles, profile_private, helper functions, RLS.
-- Run once in Supabase: SQL Editor -> New query -> paste all -> Run.

-- ─────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  username      text unique
                check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name  text check (char_length(display_name) <= 50),
  avatar_path   text,
  bio           text check (char_length(bio) <= 300),
  belt          text not null default 'white'
                check (belt in ('white','blue','purple','brown','black')),
  stripes       smallint not null default 0 check (stripes between 0 and 6),
  is_private    boolean not null default false,
  is_minor      boolean not null default false,
  role          text not null default 'user' check (role in ('user','admin')),
  banned_at     timestamptz,
  ban_reason    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.profile_private (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  birthdate          date,
  accepted_terms_at  timestamptz,
  created_at         timestamptz not null default now()
);

alter table public.profiles        enable row level security;
alter table public.profile_private enable row level security;

-- ─────────────────────────────────────────────────────────────
-- Helper functions
-- security definer = runs with owner rights, so it can read
-- profiles without tripping over RLS (avoids infinite loops).
-- ─────────────────────────────────────────────────────────────

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and banned_at is null
  );
$$;

create or replace function public.is_banned()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select banned_at is not null from public.profiles where id = auth.uid()),
    false
  );
$$;

-- ─────────────────────────────────────────────────────────────
-- New signup -> create empty profile rows automatically
-- ─────────────────────────────────────────────────────────────

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  insert into public.profile_private (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- keep updated_at fresh
create or replace function public.touch_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ─────────────────────────────────────────────────────────────
-- Age gate. Birthdate can only be set once, through this function.
-- Minimum age 16 (OPEN_QUESTIONS #1). Under 18 => is_minor.
-- ─────────────────────────────────────────────────────────────

create or replace function public.set_birthdate(p_birthdate date)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_age int;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if p_birthdate is null or p_birthdate > current_date
     or p_birthdate < date '1900-01-01' then
    raise exception 'invalid birthdate';
  end if;
  if exists (select 1 from public.profile_private
             where user_id = auth.uid() and birthdate is not null) then
    raise exception 'birthdate already set';
  end if;

  v_age := extract(year from age(current_date, p_birthdate));
  if v_age < 16 then
    raise exception 'age_requirement' using errcode = 'P0001';
  end if;

  update public.profile_private set birthdate = p_birthdate
    where user_id = auth.uid();
  update public.profiles set is_minor = (v_age < 18)
    where id = auth.uid();
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- Privileges: logged-out visitors get nothing. Signed-in users may
-- only update the "safe" profile columns. role, is_minor, banned_*
-- can only be changed by admin SQL or server code.
-- ─────────────────────────────────────────────────────────────

revoke all on public.profiles        from anon, authenticated;
revoke all on public.profile_private from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (username, display_name, bio, belt, stripes, is_private)
  on public.profiles to authenticated;

grant select on public.profile_private to authenticated;
-- no insert/update grants on profile_private: only set_birthdate() writes it.

revoke all on function public.set_birthdate(date) from public, anon;
grant execute on function public.set_birthdate(date) to authenticated;
grant execute on function public.is_admin()  to authenticated;
grant execute on function public.is_banned() to authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- RLS policies
-- Phase 0: you see only your own profile (admin sees all).
-- Wider read ("signed-in users see basics unless blocked") arrives
-- with follows/blocks in Phase 2.
-- ─────────────────────────────────────────────────────────────

create policy "profiles: read own or admin"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());

create policy "profiles: update own if not banned"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()) and not public.is_banned())
  with check (id = (select auth.uid()));

create policy "profile_private: read own or admin"
  on public.profile_private for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
