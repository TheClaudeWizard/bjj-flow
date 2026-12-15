-- 0017_video_storage.sql
-- Phase 2b: let the post buckets take videos. 50 MB per file is also the
-- Supabase free tier's maximum upload size.
--   video/mp4        what the app makes when it re-encodes to 720p
--   video/quicktime  the iPhone original (.MOV), used when re-encoding isn't possible

update storage.buckets
set file_size_limit    = 52428800,
    allowed_mime_types = array['image/jpeg','image/webp','video/mp4','video/quicktime']
where id in ('media-public', 'media-private');
