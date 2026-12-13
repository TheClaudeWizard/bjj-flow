-- 0015_profile_cards_hardening.sql
-- Phase 2a fix. Run after 0010 (fine whether or not PR #3 is merged yet).
-- 1) security_barrier: Postgres applies the view's hiding rules BEFORE any
--    filter a caller adds, so a crafted filter can't peek at hidden rows.
-- 2) search_profiles(): search never lists minors (a view can't tell
--    "search" from "open a profile", so search gets its own function).
-- Same columns as before: id, username, display_name, avatar_path, belt,
-- stripes, is_private, bio. No birthdate, is_minor, role or ban fields.

create or replace view public.profile_cards with (security_barrier = true) as
select p.id, p.username, p.display_name, p.avatar_path, p.belt, p.stripes, p.is_private,
       case when public.can_see_profile(p.id) then p.bio end as bio
from public.profiles p
where auth.uid() is not null
  and p.username is not null
  and (p.banned_at is null or public.is_admin())        -- banned: admin only
  and not public.is_blocked(auth.uid(), p.id)            -- blocks, both ways
  and (not p.is_minor or p.id = auth.uid() or public.is_admin()
       -- minors: only people they have an accepted follow with
       -- (minors are private, so they approved it or started it)
       or exists (select 1 from public.follows f where f.status = 'accepted'
                  and ((f.follower_id = auth.uid() and f.followee_id = p.id)
                    or (f.followee_id = auth.uid() and f.follower_id = p.id))));

revoke all on public.profile_cards from anon, authenticated;
grant select on public.profile_cards to authenticated;

-- Find people. Reads through profile_cards (so blocks/bans apply) and
-- also drops every minor, even ones you follow.
create or replace function public.search_profiles(q text)
returns setof public.profile_cards
language sql stable security definer set search_path = ''
as $$
  with t as (
    select replace(replace(replace(trim(q), '\', '\\'), '%', '\%'), '_', '\_') as s
  )
  select c.*
  from public.profile_cards c
  join public.profiles p on p.id = c.id
  cross join t
  where not p.is_minor
    and char_length(t.s) >= 2
    and (c.username ilike lower(t.s) || '%' or c.display_name ilike '%' || t.s || '%')
  order by c.username
  limit 25;
$$;
revoke all on function public.search_profiles(text) from public, anon;
grant execute on function public.search_profiles(text) to authenticated;
