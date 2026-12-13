-- 0013_media.sql
-- Phase 2: photos (and later videos) attached to posts.
-- A media row is readable exactly when its post is readable.
-- Files live in Storage (buckets in 0014); this table points at them.

create table public.media (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  kind        text not null check (kind in ('image','video')),
  bucket      text not null check (bucket in ('media-public','media-private')),
  path        text not null,
  thumb_path  text,
  width       int,
  height      int,
  duration_s  numeric(6,2),
  bytes       bigint,
  position    smallint not null default 0,
  status      text not null default 'ready' check (status in ('uploading','ready','failed')),
  created_at  timestamptz not null default now()
);
create index on public.media (post_id);
alter table public.media enable row level security;

-- Limits: max 4 photos per post. Videos switch on in the video migration.
create or replace function public.media_limits()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'video' then
    raise exception 'video_not_enabled';
  end if;
  if (select count(*) from public.media where post_id = new.post_id and kind = 'image') >= 4 then
    raise exception 'too_many_photos' using hint = 'Max 4 photos per post.';
  end if;
  return new;
end;
$$;
create trigger media_limits before insert on public.media
  for each row execute function public.media_limits();

revoke all on public.media from anon, authenticated;
grant select, delete on public.media to authenticated;
grant insert (post_id, kind, bucket, path, thumb_path, width, height, duration_s, bytes, position)
  on public.media to authenticated;

create policy "media: read with its post"
  on public.media for select to authenticated
  using (owner_id = (select auth.uid())
         or exists (select 1 from public.posts p where p.id = post_id));

-- Only onto your own post, only pointing at files in your own folder.
create policy "media: add to your own post"
  on public.media for insert to authenticated
  with check (owner_id = (select auth.uid()) and not public.is_banned()
    and path like (select auth.uid())::text || '/%'
    and (thumb_path is null or thumb_path like (select auth.uid())::text || '/%')
    and exists (select 1 from public.posts p
                where p.id = post_id and p.author_id = (select auth.uid())));

create policy "media: owner deletes"
  on public.media for delete to authenticated
  using (owner_id = (select auth.uid()));
