-- 0018_video_poster_optional.sql
-- Phase 2b fix: a video no longer needs a poster image to be saved.
-- The app always tries to make one (frame from the video, or a plain dark
-- frame with a play symbol), but if the poster upload itself fails the
-- post still goes through; the feed then shows a dark box with ▶.
-- Same as 0016's media_limits() with the 'video_poster_missing' check removed.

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
