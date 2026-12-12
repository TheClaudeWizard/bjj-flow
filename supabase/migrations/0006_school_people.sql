-- 0006_school_people.sql
-- Phase 1: names of a school's members. profiles is still own-row-only
-- (until Phase 2), so this function returns just the safe basics.
--   staff/admin: everyone, including join requests.
--   active members: active ADULT members, only if roster_visibility = 'members'.
--   anyone else: nothing.

create or replace function public.school_people(p_school uuid)
returns table (member_id uuid, user_id uuid, username text, display_name text,
               belt text, stripes smallint, is_minor boolean,
               role text, status text, joined_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.id, m.user_id, p.username, p.display_name, p.belt, p.stripes,
         p.is_minor, m.role, m.status, m.created_at
  from public.school_members m
  join public.profiles p on p.id = m.user_id
  join public.schools s on s.id = m.school_id
  where m.school_id = p_school
    and (
      public.is_school_staff(p_school) or public.is_admin()
      or (public.is_school_member(p_school) and not public.is_banned()
          and s.roster_visibility = 'members'
          and m.status = 'active' and not p.is_minor)
    )
  order by (m.status = 'requested') desc,
           case m.role when 'owner' then 0 when 'coach' then 1 else 2 end, p.username;
$$;

revoke all on function public.school_people(uuid) from public, anon;
grant execute on function public.school_people(uuid) to authenticated;
