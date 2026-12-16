-- 0028_gym_announcements_belts.sql
-- MatMap beta: gym announcements (owner posts to their members) and belts
-- that a gym can set for its members. Run once, after 0027.
-- Supabase's SQL Editor runs this as one transaction.

-- ── 1. Gym announcements ───────────────────────────────────
-- Text + one optional photo, from a gym's owner to its approved members.
create table public.gym_announcements (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  author_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  photo_path  text,          -- media-private, "<author id>/…jpg"
  thumb_path  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (thumb_path is null or photo_path is not null)
);
create index on public.gym_announcements (school_id, created_at desc);
-- For the photo read rule below.
create index on public.gym_announcements (photo_path) where photo_path is not null;
create index on public.gym_announcements (thumb_path) where thumb_path is not null;
alter table public.gym_announcements enable row level security;

revoke all on public.gym_announcements from anon, authenticated;
grant select, delete on public.gym_announcements to authenticated;
grant insert (school_id, body, photo_path, thumb_path) on public.gym_announcements to authenticated;
grant update (body, photo_path, thumb_path) on public.gym_announcements to authenticated;

-- Read: the gym's owner and its approved members. is_school_member() and
-- is_school_owner() only count active rows and never a banned user.
create policy "announcements: owner and members read"
  on public.gym_announcements for select to authenticated
  using (public.is_school_member(school_id) or public.is_school_owner(school_id));

-- Write: only the owner of that gym, as themselves, on a verified gym.
create policy "announcements: owner posts"
  on public.gym_announcements for insert to authenticated
  with check (author_id = (select auth.uid()) and public.is_school_owner(school_id)
              and exists (select 1 from public.schools s where s.id = school_id and s.status = 'verified'));
create policy "announcements: owner edits"
  on public.gym_announcements for update to authenticated
  using (public.is_school_owner(school_id))
  with check (public.is_school_owner(school_id));
create policy "announcements: owner deletes"
  on public.gym_announcements for delete to authenticated
  using (public.is_school_owner(school_id));

-- Photo must be a file the poster already uploaded to media-private, as an
-- image (same rule as post media). Also: at most 20 announcements per gym a day.
create or replace function public.announcement_check()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare p text;
begin
  if tg_op = 'INSERT' and (select count(*) from public.gym_announcements
      where school_id = new.school_id and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'announcement_limit' using hint = 'A gym can post 20 announcements a day.';
  end if;
  foreach p in array array[new.photo_path, new.thumb_path] loop
    continue when p is null;
    if tg_op = 'UPDATE' and p in (old.photo_path, old.thumb_path) then continue; end if;
    if not exists (select 1 from storage.objects o
                   where o.bucket_id = 'media-private' and o.name = p
                     and o.owner_id = auth.uid()::text
                     and o.metadata->>'mimetype' like 'image/%') then
      raise exception 'media_file_missing' using hint = 'Upload the photo before posting.';
    end if;
  end loop;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end;
$$;
create trigger gym_announcements_check before insert or update on public.gym_announcements
  for each row execute function public.announcement_check();

-- Photos on announcements: readable by whoever can read the announcement
-- (the subquery runs under the rules above).
create policy "bjj: read announcement photos you can see"
  on storage.objects for select to authenticated
  using (bucket_id = 'media-private'
         and exists (select 1 from public.gym_announcements a
                     where a.photo_path = storage.objects.name or a.thumb_path = storage.objects.name));

-- ── 2. Belts set by a gym ──────────────────────────────────
-- Who last set the belt ('self' or 'gym'), which gym, who, and when.
alter table public.profiles
  add column belt_set_by      text not null default 'self' check (belt_set_by in ('self','gym')),
  add column belt_set_school  uuid references public.schools (id) on delete set null,
  add column belt_set_user    uuid references public.profiles (id) on delete set null,
  add column belt_set_at      timestamptz;
-- (No update grant on these columns: only the trigger and set_member_belt() write them.)

-- A gym-set belt is locked for the student (leaving the gym doesn't unlock it).
-- It changes only through a gym owner (set_member_belt), the dashboard, or
-- when that gym is deleted. Otherwise changing your own belt records it as self-set.
create or replace function public.belt_lock()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (new.belt, new.stripes) is not distinct from (old.belt, old.stripes) then return new; end if;
  if auth.uid() is null or auth.uid() <> new.id then return new; end if;  -- dashboard / set_member_belt()
  if old.belt_set_by = 'gym' and old.belt_set_school is not null then
    raise exception 'belt_locked' using hint = 'Your gym sets your belt. Ask your gym owner to change it.';
  end if;
  new.belt_set_by := 'self';
  new.belt_set_school := null;
  new.belt_set_user := new.id;
  new.belt_set_at := now();
  return new;
end;
$$;
create trigger profiles_belt_lock before update of belt, stripes on public.profiles
  for each row execute function public.belt_lock();

-- A gym owner sets the belt of an active member of THEIR gym. If another gym
-- set it, that gym keeps it while the student is still an active member there.
create or replace function public.set_member_belt(p_school uuid, p_user uuid, p_belt text, p_stripes smallint)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_school_owner(p_school) then
    raise exception 'not_gym_owner' using hint = 'Only this gym''s owner can set belts.';
  end if;
  if p_user = auth.uid() then
    raise exception 'own_belt' using hint = 'Set your own belt on your Profile.';
  end if;
  if not exists (select 1 from public.school_members
                 where school_id = p_school and user_id = p_user and status = 'active') then
    raise exception 'not_a_member' using hint = 'They need to be an approved member of your gym.';
  end if;
  if exists (select 1 from public.profiles p
             join public.school_members m on m.school_id = p.belt_set_school and m.user_id = p.id and m.status = 'active'
             where p.id = p_user and p.belt_set_by = 'gym' and p.belt_set_school <> p_school) then
    raise exception 'belt_set_by_other_gym' using hint = 'Another gym they train at set this belt.';
  end if;
  update public.profiles
  set belt = p_belt, stripes = p_stripes, belt_set_by = 'gym', belt_set_school = p_school,
      belt_set_user = auth.uid(), belt_set_at = now()
  where id = p_user;
end;
$$;

-- Owners see which of their active members' belts their gym set, and when.
create or replace function public.school_belts(p_school uuid)
returns table (user_id uuid, set_by_this_gym boolean, belt_set_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, (p.belt_set_by = 'gym' and p.belt_set_school = p_school), p.belt_set_at
  from public.school_members m join public.profiles p on p.id = m.user_id
  where m.school_id = p_school and m.status = 'active' and public.is_school_owner(p_school);
$$;

-- ── 3. Who can call these ──────────────────────────────────
revoke execute on function public.announcement_check() from public, anon, authenticated;
revoke execute on function public.belt_lock()          from public, anon, authenticated;
revoke execute on function public.set_member_belt(uuid, uuid, text, smallint) from public, anon;
revoke execute on function public.school_belts(uuid) from public, anon;
grant execute on function public.set_member_belt(uuid, uuid, text, smallint) to authenticated;
grant execute on function public.school_belts(uuid) to authenticated;
