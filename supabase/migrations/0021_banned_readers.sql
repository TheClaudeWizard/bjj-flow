-- 0021_banned_readers.sql
-- Phase 2c: a banned user can't read other people's posts or profiles
-- either (DATA_MODEL: "banned users can read nothing beyond their own
-- profile"). Writes were already blocked by is_banned() in every write rule.
-- Gyms, schedules and open mats stay readable: they're public anyway.

create or replace function public.can_read_post(p_author uuid, p_vis text, p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_author = auth.uid() or public.is_admin() or (
    auth.uid() is not null
    and not public.is_banned()                                   -- new: banned readers see nothing
    and not public.is_blocked(auth.uid(), p_author)
    and exists (select 1 from public.profiles where id = p_author and banned_at is null)
    and case p_vis
      when 'public'    then p_school is not null or public.can_see_profile(p_author)
      when 'followers' then public.i_follow(p_author)
      when 'school'    then public.is_school_member(p_school)
      else false end
  );
$$;

-- Same view as 0015, plus: a banned user sees only their own card.
create or replace view public.profile_cards with (security_barrier = true) as
select p.id, p.username, p.display_name, p.avatar_path, p.belt, p.stripes, p.is_private,
       case when public.can_see_profile(p.id) then p.bio end as bio
from public.profiles p
where auth.uid() is not null
  and p.username is not null
  and (p.id = auth.uid() or not public.is_banned())             -- new
  and (p.banned_at is null or public.is_admin())
  and not public.is_blocked(auth.uid(), p.id)
  and (not p.is_minor or p.id = auth.uid() or public.is_admin()
       or exists (select 1 from public.follows f where f.status = 'accepted'
                  and ((f.follower_id = auth.uid() and f.followee_id = p.id)
                    or (f.followee_id = auth.uid() and f.follower_id = p.id))));

revoke all on public.profile_cards from anon, authenticated;
grant select on public.profile_cards to authenticated;
