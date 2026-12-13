-- 0011_posts.sql
-- Phase 2: posts. Who can read one:
--   public    -> anyone signed in (but a private person's posts: followers only)
--   followers -> accepted followers
--   school    -> members of that school
-- Never: blocked people, removed posts, posts by banned users. Admin sees all.

create table public.posts (
  id              uuid primary key default gen_random_uuid(),
  author_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  school_id       uuid references public.schools (id) on delete cascade, -- set = posted as the school
  body            text not null default '' check (char_length(body) <= 2000),
  visibility      text not null default 'public' check (visibility in ('public','followers','school')),
  like_count      int not null default 0,
  comment_count   int not null default 0,
  removed_at      timestamptz,
  removed_by      uuid references public.profiles (id),
  removed_reason  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (visibility <> 'school' or school_id is not null),
  check (school_id is null or visibility in ('public','school'))
);
create index on public.posts (created_at desc);
create index on public.posts (author_id, created_at desc);
create index on public.posts (school_id, created_at desc);
alter table public.posts enable row level security;

create or replace function public.can_read_post(p_author uuid, p_vis text, p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_author = auth.uid() or public.is_admin() or (
    auth.uid() is not null
    and not public.is_blocked(auth.uid(), p_author)
    and exists (select 1 from public.profiles where id = p_author and banned_at is null)
    and case p_vis
      when 'public'    then p_school is not null or public.can_see_profile(p_author)
      when 'followers' then public.i_follow(p_author)
      when 'school'    then public.is_school_member(p_school)
      else false end
  );
$$;

-- Before a new post: daily limit, and minors' own posts are followers-only.
create or replace function public.post_before_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.posts where author_id = new.author_id
      and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'daily_post_limit' using hint = 'You can post 20 times a day.';
  end if;
  if new.school_id is null
     and (select is_minor from public.profiles where id = new.author_id) then
    new.visibility := 'followers';
  end if;
  return new;
end;
$$;
create trigger posts_before_insert before insert on public.posts
  for each row execute function public.post_before_insert();
create trigger posts_touch before update of body on public.posts
  for each row execute function public.touch_updated_at();

revoke all on public.posts from anon, authenticated;
grant select, delete on public.posts to authenticated;
grant insert (body, visibility, school_id) on public.posts to authenticated;
grant update (body) on public.posts to authenticated;

create policy "posts: read"
  on public.posts for select to authenticated
  using ((removed_at is null and public.can_read_post(author_id, visibility, school_id))
         or public.is_admin());

-- Post as yourself. Posting as a school needs staff of a verified school.
create policy "posts: create"
  on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()) and not public.is_banned()
    and (school_id is null or (public.is_school_staff(school_id)
         and exists (select 1 from public.schools s where s.id = school_id and s.status = 'verified'))));

create policy "posts: author edits"
  on public.posts for update to authenticated
  using (author_id = (select auth.uid()) and not public.is_banned())
  with check (author_id = (select auth.uid()));

create policy "posts: author deletes"
  on public.posts for delete to authenticated
  using (author_id = (select auth.uid()));
