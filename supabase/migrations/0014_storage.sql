-- 0014_storage.sql
-- Phase 2: file storage buckets + who can upload/read/delete.
-- Everyone uploads only into their own folder: "<user id>/file.jpg".
--   avatars        public   profile photos
--   media-public   public   photos on public posts by public profiles
--   media-private  private  everything else; read only through 1-hour signed links,
--                           and only if you can read the post (media table rules)
-- Size/type limits are set on the bucket too, as a second lock.
-- (Video types and the 50 MB limit are added in the video migration.)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars',       'avatars',       true,  2097152,  array['image/jpeg','image/webp']),
  ('media-public',  'media-public',  true,  10485760, array['image/jpeg','image/webp']),
  ('media-private', 'media-private', false, 10485760, array['image/jpeg','image/webp'])
on conflict (id) do nothing;

-- Upload / read / delete inside your own folder (all three buckets).
-- (Deleting a file needs read permission on it as well.)
create policy "bjj: upload to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars','media-public','media-private')
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and not public.is_banned());

create policy "bjj: read own files"
  on storage.objects for select to authenticated
  using (bucket_id in ('avatars','media-public','media-private')
         and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "bjj: delete own files"
  on storage.objects for delete to authenticated
  using (bucket_id in ('avatars','media-public','media-private')
         and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Private files: readable when the media row is readable (= you can read the post).
create policy "bjj: read private media you can see"
  on storage.objects for select to authenticated
  using (bucket_id = 'media-private'
         and exists (select 1 from public.media m
                     where m.bucket = 'media-private'
                       and (m.path = storage.objects.name or m.thumb_path = storage.objects.name)));
