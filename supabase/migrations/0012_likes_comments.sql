-- 0012_likes_comments.sql
-- Phase 2: likes and comments. You can only like/comment on posts you can
-- read. Counts on posts are kept up to date by triggers (users can't edit them).

create table public.likes (
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index on public.likes (user_id);

create table public.comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  author_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 500),
  removed_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index on public.comments (post_id, created_at);

alter table public.likes    enable row level security;
alter table public.comments enable row level security;

-- Keep posts.like_count / comment_count right.
create or replace function public.post_counts()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare d int := case when tg_op = 'INSERT' then 1 else -1 end;
begin
  if tg_table_name = 'likes' then
    update public.posts set like_count = greatest(like_count + d, 0)
    where id = coalesce(new.post_id, old.post_id);
  else
    update public.posts set comment_count = greatest(comment_count + d, 0)
    where id = coalesce(new.post_id, old.post_id);
  end if;
  return null;
end;
$$;
create trigger likes_count after insert or delete on public.likes
  for each row execute function public.post_counts();
create trigger comments_count after insert or delete on public.comments
  for each row execute function public.post_counts();

revoke all on public.likes    from anon, authenticated;
revoke all on public.comments from anon, authenticated;
grant select, delete on public.likes to authenticated;
grant insert (post_id) on public.likes to authenticated;
grant select, delete on public.comments to authenticated;
grant insert (post_id, body) on public.comments to authenticated;

-- "exists (select ... from posts)" only finds posts you're allowed to read.
create policy "likes: read if post is readable"
  on public.likes for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));

create policy "likes: like as yourself"
  on public.likes for insert to authenticated
  with check (user_id = (select auth.uid()) and not public.is_banned()
              and exists (select 1 from public.posts p where p.id = post_id));

create policy "likes: unlike"
  on public.likes for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "comments: read"
  on public.comments for select to authenticated
  using ((removed_at is null and not public.is_blocked((select auth.uid()), author_id)
          and exists (select 1 from public.posts p where p.id = post_id))
         or public.is_admin());

create policy "comments: comment as yourself"
  on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()) and not public.is_banned()
              and exists (select 1 from public.posts p where p.id = post_id));

-- Delete your own comment, or any comment on your own post.
create policy "comments: author or post author deletes"
  on public.comments for delete to authenticated
  using (author_id = (select auth.uid())
         or exists (select 1 from public.posts p
                    where p.id = post_id and p.author_id = (select auth.uid())));
