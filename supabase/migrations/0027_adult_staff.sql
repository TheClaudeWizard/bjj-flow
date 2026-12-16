-- 0027_adult_staff.sql
-- Coaches and owners must be adults: a birthdate on file, 18 or older,
-- and not marked as a minor. This applies however the role is given
-- (role change, new gym, owner change in the dashboard), and someone who
-- becomes a minor (birthdate corrected) loses coach/owner on the spot.
-- Supabase's SQL Editor runs this as one transaction.

-- Is this person a known adult? Used only by the triggers below.
create or replace function public.is_adult(p uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles pr
    join public.profile_private pp on pp.user_id = pr.id
    where pr.id = p and not pr.is_minor
      and pp.birthdate is not null
      and pp.birthdate <= current_date - interval '18 years');
$$;

-- ── 1. Gym roles ────────────────────────────────────────────
-- Coach/owner can't be given to anyone who isn't a known adult, and a
-- minor can't hold it at all. Also covers the owner row a new gym gets.
create or replace function public.school_member_adult_staff()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.role not in ('coach','owner') then return new; end if;
  if exists (select 1 from public.profiles where id = new.user_id and is_minor)
     or ((tg_op = 'INSERT' or new.role is distinct from old.role)
         and not public.is_adult(new.user_id)) then
    raise exception 'staff_must_be_adult'
      using hint = 'Coaches and owners must be 18 or older, with a birthdate on their account.';
  end if;
  return new;
end;
$$;
create trigger school_members_adult_staff before insert or update on public.school_members
  for each row execute function public.school_member_adult_staff();

-- A gym's listed owner must be an adult too (new gym or a dashboard edit).
create or replace function public.school_owner_adult()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
     and not public.is_adult(new.owner_id) then
    raise exception 'staff_must_be_adult'
      using hint = 'Gym owners must be 18 or older, with a birthdate on their account.';
  end if;
  return new;
end;
$$;
create trigger schools_owner_adult before insert or update of owner_id on public.schools
  for each row execute function public.school_owner_adult();

-- The listed owner still can't be demoted or removed, except to plain
-- member when they're a minor.
create or replace function public.school_member_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.role = 'owner' and (new.role <> 'owner' or new.status <> 'active')
     and old.user_id = (select owner_id from public.schools where id = old.school_id)
     and not (new.role = 'member' and new.status = old.status
              and exists (select 1 from public.profiles where id = old.user_id and is_minor)) then
    raise exception 'The school owner can''t be demoted or removed.';
  end if;
  return new;
end;
$$;

-- ── 2. Becoming a minor drops coach/owner ──────────────────
create or replace function public.minor_drop_staff()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.school_members set role = 'member'
  where user_id = new.id and role in ('coach','owner');
  return null;
end;
$$;
create trigger profiles_minor_drop_staff after update of is_minor on public.profiles
  for each row when (new.is_minor and not old.is_minor)
  execute function public.minor_drop_staff();

-- A changed birthdate updates is_minor (which fires the trigger above).
create or replace function public.birthdate_sets_minor()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles
  set is_minor = (new.birthdate > current_date - interval '18 years')
  where id = new.user_id
    and is_minor is distinct from (new.birthdate > current_date - interval '18 years');
  return null;
end;
$$;
create trigger profile_private_birthdate_minor after update of birthdate on public.profile_private
  for each row when (new.birthdate is not null and new.birthdate is distinct from old.birthdate)
  execute function public.birthdate_sets_minor();

-- ── 3. Existing rows ───────────────────────────────────────
update public.school_members m set role = 'member'
from public.profiles p
where p.id = m.user_id and p.is_minor and m.role in ('coach','owner');

-- ── 4. Who can call these ──────────────────────────────────
-- Triggers only; no row rule calls them, so nobody needs EXECUTE.
revoke execute on function public.is_adult(uuid)                from public, anon, authenticated;
revoke execute on function public.school_member_adult_staff()   from public, anon, authenticated;
revoke execute on function public.school_owner_adult()          from public, anon, authenticated;
revoke execute on function public.school_member_guard()         from public, anon, authenticated;
revoke execute on function public.minor_drop_staff()            from public, anon, authenticated;
revoke execute on function public.birthdate_sets_minor()        from public, anon, authenticated;
