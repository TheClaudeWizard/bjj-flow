-- 0016_video_limits.sql
-- Phase 2b: videos, with per-plan limits enforced in the database
-- (OPEN_QUESTIONS #6):
--   Free:          30 s max, 3 videos a week
--   Member/School: 60 s max, 10 videos a week
--   Everyone:      50 MB max, 1 video per post (no mixing with photos)
-- The weekly count comes from video_uploads, which users can't edit or
-- delete, so deleting a post doesn't give a video back.

create table public.video_uploads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  media_id    uuid,  -- no FK: the log outlives the post
  duration_s  numeric(6,2),
  bytes       bigint,
  created_at  timestamptz not null default now()
);
create index on public.video_uploads (user_id, created_at desc);
alter table public.video_uploads enable row level security;

revoke all on public.video_uploads from anon, authenticated;
grant select on public.video_uploads to authenticated;
-- No insert/update/delete grants: only the trigger below writes.
create policy "video_uploads: read own or admin"
  on public.video_uploads for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- My limits right now. The app calls this before uploading; the trigger
-- below uses the same numbers, so the two can't disagree.
create or replace function public.video_quota()
returns table (tier text, max_seconds int, per_week int, used_this_week int, max_bytes bigint)
language sql stable security definer set search_path = ''
as $$
  select case when public.has_tier('member') then 'member' else 'free' end,
         case when public.has_tier('member') then 60 else 30 end,
         case when public.has_tier('member') then 10 else 3 end,
         (select count(*)::int from public.video_uploads
          where user_id = auth.uid() and created_at > now() - interval '7 days'),
         52428800::bigint;  -- 50 MB
$$;
revoke all on function public.video_quota() from public, anon;
grant execute on function public.video_quota() to authenticated;

-- Replaces 0013's version: photos AND videos now.
create or replace function public.media_limits()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare q record;
begin
  if new.kind = 'video' then
    select * into q from public.video_quota();
    if exists (select 1 from public.media where post_id = new.post_id) then
      raise exception 'one_video_per_post' using hint = 'A post can have 1 video, or up to 4 photos.';
    end if;
    if new.duration_s is null or new.duration_s <= 0 then
      raise exception 'video_duration_missing';
    end if;
    if new.duration_s > q.max_seconds + 0.5 then  -- half a second of slack for rounding
      raise exception 'video_too_long'
        using hint = format('Videos can be up to %s seconds on your plan.', q.max_seconds);
    end if;
    if new.bytes is null or new.bytes > q.max_bytes then
      raise exception 'video_too_big' using hint = 'Videos can be up to 50 MB.';
    end if;
    if new.thumb_path is null then
      raise exception 'video_poster_missing';
    end if;
    if q.used_this_week >= q.per_week then
      raise exception 'video_weekly_limit'
        using hint = format('You can post %s videos a week on your plan.', q.per_week);
    end if;
  else
    if exists (select 1 from public.media where post_id = new.post_id and kind = 'video') then
      raise exception 'one_video_per_post' using hint = 'A post can have 1 video, or up to 4 photos.';
    end if;
    if (select count(*) from public.media where post_id = new.post_id and kind = 'image') >= 4 then
      raise exception 'too_many_photos' using hint = 'Max 4 photos per post.';
    end if;
  end if;
  return new;
end;
$$;

-- Count each video once it's saved.
create or replace function public.log_video_upload()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.video_uploads (user_id, media_id, duration_s, bytes)
  values (new.owner_id, new.id, new.duration_s, new.bytes);
  return null;
end;
$$;
create trigger media_log_video after insert on public.media
  for each row when (new.kind = 'video') execute function public.log_video_upload();
