-- 0004_school_members.sql
-- Phase 1: people WITH accounts who belong to a school.
-- (Kids without accounts go in roster_entries, 0007.)

create table public.school_members (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools (id) on delete cascade,
  user_id     uuid not null default auth.uid()
              references public.profiles (id) on delete cascade,
  role        text not null default 'member' check (role in ('member','coach','owner')),
  status      text not null default 'requested'
              check (status in ('requested','active','removed')),
  created_at  timestamptz not null default now(),
  unique (school_id, user_id)
);
create index on public.school_members (user_id);
alter table public.school_members enable row level security;

create or replace function public.is_school_owner(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid()
      and status = 'active' and role = 'owner');
$$;

create or replace function public.is_school_member(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid() and status = 'active');
$$;

-- Whoever submits a school becomes its owner.
create or replace function public.school_add_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.school_members (school_id, user_id, role, status)
  values (new.id, new.owner_id, 'owner', 'active');
  return new;
end;
$$;
create trigger schools_owner after insert on public.schools
  for each row execute function public.school_add_owner();

-- The school's real owner can't be demoted or removed.
create or replace function public.school_member_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.role = 'owner' and (new.role <> 'owner' or new.status <> 'active')
     and old.user_id = (select owner_id from public.schools where id = old.school_id) then
    raise exception 'The school owner can''t be demoted or removed.';
  end if;
  return new;
end;
$$;
create trigger school_members_guard before update on public.school_members
  for each row execute function public.school_member_guard();

revoke all on public.school_members from anon, authenticated;
grant select, delete on public.school_members to authenticated;
grant insert (school_id) on public.school_members to authenticated;
grant update (role, status) on public.school_members to authenticated;

create policy "members: own, staff or admin read"
  on public.school_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_school_staff(school_id)
         or public.is_admin());

create policy "members: request to join a verified school"
  on public.school_members for insert to authenticated
  with check (user_id = (select auth.uid()) and role = 'member'
    and status = 'requested' and not public.is_banned()
    and exists (select 1 from public.schools s
                where s.id = school_id and s.status = 'verified'));

-- Staff approve/remove/change roles. Only an owner touches owner rows.
create policy "members: staff manage"
  on public.school_members for update to authenticated
  using (public.is_school_staff(school_id) and not public.is_banned()
         and (role <> 'owner' or public.is_school_owner(school_id)))
  with check (role <> 'owner' or public.is_school_owner(school_id));

create policy "members: leave or cancel request"
  on public.school_members for delete to authenticated
  using (user_id = (select auth.uid()) and role <> 'owner');
