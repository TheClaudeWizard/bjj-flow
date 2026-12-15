-- 0023_hardening.sql
-- Hardening before inviting real users. Run once, after 0022.
-- Supabase's SQL Editor runs this as one transaction: if anything fails,
-- nothing is changed. Sections are in priority order.
-- (0024 = admin needs 2-step sign-in; run it only after setting that up in the app.)

-- ── 1. Gym staff ────────────────────────────────────────────
-- Only an owner can give or take the coach/owner role. Coaches can still
-- approve, decline and remove plain members.
drop policy "members: staff manage" on public.school_members;
create policy "members: staff manage"
  on public.school_members for update to authenticated
  using (public.is_school_staff(school_id) and not public.is_banned()
         and (role = 'member' or public.is_school_owner(school_id)))
  with check (role = 'member' or public.is_school_owner(school_id));

-- A banned person is never staff, owner or member of a gym.
create or replace function public.is_school_staff(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid()
      and status = 'active' and role in ('coach','owner'));
$$;
create or replace function public.is_school_owner(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid() and status = 'active' and role = 'owner');
$$;
create or replace function public.is_school_member(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid() and status = 'active');
$$;

-- ── 2. Media files are real, sized by Storage, capped per plan ──
-- Free: 25 MB per video. Member/School: 50 MB.
create or replace function public.video_quota()
returns table (tier text, max_seconds int, per_week int, used_this_week int, max_bytes bigint)
language sql stable security definer set search_path = ''
as $$
  select case when public.has_tier('member') then 'member' else 'free' end,
         case when public.has_tier('member') then 60 else 30 end,
         case when public.has_tier('member') then 10 else 3 end,
         (select count(*)::int from public.video_uploads
          where user_id = auth.uid() and created_at > now() - interval '7 days'),
         case when public.has_tier('member') then 52428800 else 26214400 end::bigint;
$$;

-- The file must exist in that bucket and belong to this user. Size and
-- type come from Storage's own record.
create or replace function public.media_check_file()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_size bigint; v_type text;
begin
  select (o.metadata->>'size')::bigint, o.metadata->>'mimetype' into v_size, v_type
  from storage.objects o
  where o.bucket_id = new.bucket and o.name = new.path and o.owner_id = auth.uid()::text;
  if v_size is null then
    raise exception 'media_file_missing' using hint = 'Upload the file before saving the post.';
  end if;
  if (new.kind = 'video') is distinct from (v_type like 'video/%')
     or (new.kind = 'image') is distinct from (v_type like 'image/%') then
    raise exception 'media_type_mismatch';
  end if;
  if new.thumb_path is not null and not exists (select 1 from storage.objects o
       where o.bucket_id = new.bucket and o.name = new.thumb_path and o.owner_id = auth.uid()::text) then
    raise exception 'media_file_missing' using hint = 'Preview image missing.';
  end if;
  new.bytes := v_size;
  return new;
end;
$$;
-- "media_a…" sorts before "media_limits", so this runs first.
create trigger media_a_check_file before insert on public.media
  for each row execute function public.media_check_file();

-- ── 3. Upload volume ───────────────────────────────────────
-- Up to 200 files per person per 24 hours (posting needs at most ~160).
create or replace function public.uploads_today_ok()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select count(*) from storage.objects
          where owner_id = auth.uid()::text and created_at > now() - interval '24 hours') < 200;
$$;
drop policy "bjj: upload to own folder" on storage.objects;
create policy "bjj: upload to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars','media-public','media-private')
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and not public.is_banned()
              and public.uploads_today_ok());

-- ── 4. Following minors ────────────────────────────────────
-- Adults can follow a minor only if they train at the same gym, or the
-- minor already follows them. Minors can follow anyone.
create or replace function public.can_follow(p uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not coalesce((select is_minor from public.profiles where id = p), false)
      or coalesce((select is_minor from public.profiles where id = auth.uid()), false)
      or exists (select 1 from public.follows where follower_id = p and followee_id = auth.uid())
      or exists (select 1 from public.school_members a join public.school_members b using (school_id)
                 where a.user_id = auth.uid() and b.user_id = p
                   and a.status = 'active' and b.status = 'active');
$$;
drop policy "follows: follow as yourself" on public.follows;
create policy "follows: follow as yourself"
  on public.follows for insert to authenticated
  with check (follower_id = (select auth.uid()) and not public.is_banned()
              and not public.is_blocked(follower_id, followee_id)
              and public.can_follow(followee_id));

-- ── 5. Content under review can't be deleted ───────────────
create or replace function public.has_open_report(p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.reports
                 where target_type = p_type and target_id = p_id and status = 'open');
$$;
drop policy "posts: author deletes" on public.posts;
create policy "posts: author deletes"
  on public.posts for delete to authenticated
  using (author_id = (select auth.uid()) and not public.has_open_report('post', id));
drop policy "comments: author or post author deletes" on public.comments;
create policy "comments: author or post author deletes"
  on public.comments for delete to authenticated
  using ((author_id = (select auth.uid())
          or exists (select 1 from public.posts p where p.id = post_id and p.author_id = (select auth.uid())))
         and not public.has_open_report('comment', id));

create or replace function public.file_under_review(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.media m join public.reports r
                   on r.target_type = 'post' and r.target_id = m.post_id and r.status = 'open'
                 where p_name in (m.path, m.thumb_path));
$$;
drop policy "bjj: delete own files" on storage.objects;
create policy "bjj: delete own files"
  on storage.objects for delete to authenticated
  using (bucket_id in ('avatars','media-public','media-private')
         and (storage.foldername(name))[1] = (select auth.uid())::text
         and not public.file_under_review(name));

-- ── 6. Block checks only answer about yourself ─────────────
create or replace function public.is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (coalesce(auth.uid() in (a, b), false) or public.is_admin())
     and exists (select 1 from public.blocks
       where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;

-- ── 7. Verified gyms: name, address and pin are admin-only ──
-- (App users only. The Supabase dashboard has no signed-in user, so you can
-- still fix a gym's name or pin there.)
create or replace function public.school_lock_verified()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'verified' and auth.uid() is not null and not public.is_admin()
     and (new.name, new.address, new.city, new.state, new.zip, new.lat, new.lng)
         is distinct from (old.name, old.address, old.city, old.state, old.zip, old.lat, old.lng) then
    raise exception 'verified_gym_locked'
      using hint = 'Name, address and map pin of a verified gym can only be changed by BJJ Flow. Contact us.';
  end if;
  return new;
end;
$$;
create trigger schools_lock_verified before update on public.schools
  for each row execute function public.school_lock_verified();

-- ── 8. Rate limits ─────────────────────────────────────────
-- Ad views/taps: counted once per user per ad per day.
create table public.ad_event_log (
  ad_id    uuid not null references public.ads (id) on delete cascade,
  user_id  uuid not null,
  day      date not null default current_date,
  kind     text not null,
  primary key (ad_id, user_id, day, kind)
);
alter table public.ad_event_log enable row level security;
revoke all on public.ad_event_log from anon, authenticated;
grant select on public.ad_event_log to authenticated;
create policy "ad_event_log: admin reads"
  on public.ad_event_log for select to authenticated using (public.is_admin());

create or replace function public.ad_event(p_ad uuid, p_kind text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind not in ('impression','click') then raise exception 'bad kind'; end if;
  if auth.uid() is null or public.has_tier('member')
     or not exists (select 1 from public.ads where id = p_ad and active) then return; end if;
  insert into public.ad_event_log (ad_id, user_id, kind) values (p_ad, auth.uid(), p_kind)
    on conflict do nothing;
  if not found then return; end if;  -- already counted today
  insert into public.ad_stats_daily (ad_id, day, impressions, clicks)
  values (p_ad, current_date, (p_kind = 'impression')::int, (p_kind = 'click')::int)
  on conflict (ad_id, day) do update set
    impressions = public.ad_stats_daily.impressions + excluded.impressions,
    clicks      = public.ad_stats_daily.clicks + excluded.clicks;
end;
$$;

-- Comments: 200 per person per 24 hours.
create or replace function public.comment_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.comments where author_id = new.author_id
      and created_at > now() - interval '24 hours') >= 200 then
    raise exception 'daily_comment_limit' using hint = 'You can comment 200 times a day.';
  end if;
  return new;
end;
$$;
create trigger comments_limit before insert on public.comments
  for each row execute function public.comment_limit();

-- ── 9. Gym columns for signed-in users ─────────────────────
-- Everyone signed in reads the public columns (+ roster_visibility).
-- Owner/staff/admin read the rest through school_private(); admin lists
-- every gym through admin_schools().
revoke select on public.schools from authenticated;
grant select (id, name, slug, description, logo_path, address, city, state, zip,
              lat, lng, phone, website, instagram, status, verified_at, created_at,
              roster_visibility)
  on public.schools to authenticated;

create or replace function public.school_private(p_school uuid)
returns table (owner_id uuid, verification_notes text, verified_by uuid)
language sql stable security definer set search_path = ''
as $$
  select s.owner_id, s.verification_notes, s.verified_by from public.schools s
  where s.id = p_school
    and (s.owner_id = auth.uid() or public.is_school_staff(s.id) or public.is_admin());
$$;
create or replace function public.admin_schools()
returns setof public.schools
language sql stable security definer set search_path = ''
as $$
  select * from public.schools where public.is_admin() order by created_at desc;
$$;
grant execute on function public.school_private(uuid) to authenticated;
grant execute on function public.admin_schools() to authenticated;

-- ── 10. Reports: only things you can see ───────────────────
-- Same rules as reading: a post/comment/profile/gym you can't see can't be
-- reported (and you can't tell it apart from one that doesn't exist).
create or replace function public.report_check()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.reports where reporter_id = new.reporter_id
      and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'report_limit' using hint = 'You can send 20 reports a day.';
  end if;
  return new;
end;
$$;
drop policy "reports: report as yourself" on public.reports;
create policy "reports: report as yourself"
  on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and not public.is_banned()
    and case target_type
      when 'post'    then exists (select 1 from public.posts         where id = target_id)
      when 'comment' then exists (select 1 from public.comments      where id = target_id)
      when 'profile' then exists (select 1 from public.profile_cards where id = target_id)
      when 'school'  then exists (select 1 from public.schools       where id = target_id)
      else false end);

-- ── 11. Turning 18 ─────────────────────────────────────────
-- Clears is_minor once someone turns 18. 0025 runs it daily (optional).
create or replace function public.refresh_minors()
returns int language sql security definer set search_path = ''
as $$
  with done as (
    update public.profiles p set is_minor = false
    from public.profile_private pp
    where pp.user_id = p.id and p.is_minor and pp.birthdate <= current_date - interval '18 years'
    returning 1)
  select count(*)::int from done;
$$;

-- ── 12. Profile photos live in your own folder ─────────────
alter table public.profiles add constraint avatar_own_folder
  check (avatar_path is null or avatar_path like id::text || '/%');

-- ── 13. Who can call database functions ────────────────────
-- Logged-out visitors only need the two used by the map and gym pages.
-- Trigger functions are never called directly by anyone.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.prorettype = 'trigger'::regtype as is_trigger
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke execute on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;
grant execute on function public.school_is_visible(uuid) to anon;
grant execute on function public.school_has_tier(uuid) to anon;
revoke execute on function public.refresh_minors() from authenticated;  -- the daily job only
-- Functions created later aren't callable by visitors unless granted.
alter default privileges in schema public revoke execute on functions from public, anon;
