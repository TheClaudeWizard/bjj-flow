-- 0029: gym roster for members.
-- Active members and owners of a gym can list that gym's active members:
-- display name, @username, belt, and whether they're the owner. Nothing else
-- (no birthdate, email, bio or other profile fields). Pending, removed,
-- banned and non-members get no rows. Banned people aren't listed, and
-- neither is anyone on either side of a block with the caller (the owner
-- and the caller themselves are always listed). Under-18 members are only
-- listed to themselves; owners still see everyone in Members (school_people).
-- profiles stays own-row-only; this function is the only way in.

create or replace function public.gym_roster(p_school uuid)
returns table (display_name text, username text, belt text, is_owner boolean)
language sql stable security definer set search_path = ''
as $$
  select p.display_name, p.username, p.belt, (m.role = 'owner')
  from public.school_members m
  join public.profiles p on p.id = m.user_id
  where m.school_id = p_school
    and m.status = 'active'
    and p.banned_at is null
    and (m.role = 'owner' or p.id = auth.uid() or not public.is_blocked(auth.uid(), p.id))
    and (public.is_adult(p.id) or p.id = auth.uid())
    and public.is_school_member(p_school)   -- caller: active, not banned (owners included)
  order by (m.role = 'owner') desc,
           array_position(array['black','brown','purple','blue','white'], p.belt),
           p.stripes desc,
           lower(coalesce(nullif(p.display_name, ''), p.username, ''));
$$;

revoke execute on function public.gym_roster(uuid) from public, anon;
grant execute on function public.gym_roster(uuid) to authenticated;
