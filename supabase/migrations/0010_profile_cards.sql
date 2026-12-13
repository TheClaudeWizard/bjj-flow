-- 0010_profile_cards.sql
-- Phase 2: let signed-in people see each other's basics.
-- profiles itself stays own-row-only. Everyone else is read through the
-- profile_cards view, which only has safe columns and hides:
--   blocked people, banned people, and minors (unless you follow each other).
-- Bio only shows if you can see the profile (public, or you follow them).

-- Minors are always private (OPEN_QUESTIONS #1).
create or replace function public.minor_is_private()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.is_minor then new.is_private := true; end if;
  return new;
end;
$$;
create trigger profiles_minor_private before insert or update on public.profiles
  for each row execute function public.minor_is_private();
update public.profiles set is_private = true where is_minor and not is_private;

-- Can I see this person's bio and posts?
create or replace function public.can_see_profile(p uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p = auth.uid() or public.is_admin() or (
    not public.is_blocked(auth.uid(), p)
    and (not (select is_private from public.profiles where id = p) or public.i_follow(p))
  );
$$;

create view public.profile_cards as
select p.id, p.username, p.display_name, p.avatar_path, p.belt, p.stripes, p.is_private,
       case when public.can_see_profile(p.id) then p.bio end as bio
from public.profiles p
where auth.uid() is not null
  and p.username is not null
  and (p.banned_at is null or public.is_admin())
  and not public.is_blocked(auth.uid(), p.id)
  and (not p.is_minor or p.id = auth.uid() or public.is_admin()
       or exists (select 1 from public.follows f where f.status = 'accepted'
                  and ((f.follower_id = auth.uid() and f.followee_id = p.id)
                    or (f.followee_id = auth.uid() and f.follower_id = p.id))));

revoke all on public.profile_cards from anon, authenticated;
grant select on public.profile_cards to authenticated;

-- Follower / following counts (accepted only).
create or replace function public.follow_counts(p uuid)
returns table (followers bigint, following bigint)
language sql stable security definer set search_path = ''
as $$
  select (select count(*) from public.follows where followee_id = p and status = 'accepted'),
         (select count(*) from public.follows where follower_id = p and status = 'accepted');
$$;
revoke all on function public.follow_counts(uuid) from public, anon;
grant execute on function public.follow_counts(uuid) to authenticated;

-- Profile photos (the avatars bucket is created in 0014).
grant update (avatar_path) on public.profiles to authenticated;

-- Names of people I've blocked (profile_cards hides them, by design).
create or replace function public.my_blocks()
returns table (blocked_id uuid, username text, display_name text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select b.blocked_id, p.username, p.display_name, b.created_at
  from public.blocks b join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc;
$$;
revoke all on function public.my_blocks() from public, anon;
grant execute on function public.my_blocks() to authenticated;
