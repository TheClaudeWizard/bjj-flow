-- 0009_follows_blocks.sql
-- Phase 2: follow people, block people.
-- Following a private profile starts as a request (pending).
-- Blocking removes follows both ways and hides you from each other.

create table public.follows (
  follower_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  followee_id  uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending','accepted')),
  created_at   timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index on public.follows (followee_id);

create table public.blocks (
  blocker_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index on public.blocks (blocked_id);

alter table public.follows enable row level security;
alter table public.blocks  enable row level security;

-- Has either user blocked the other?
create or replace function public.is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;

-- Do I (the signed-in user) follow this person, accepted?
create or replace function public.i_follow(p uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.follows
    where follower_id = auth.uid() and followee_id = p and status = 'accepted');
$$;

-- New follow: accepted right away for public profiles, pending for private.
create or replace function public.follow_set_status()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.status := case when (select is_private from public.profiles where id = new.followee_id)
                     then 'pending' else 'accepted' end;
  return new;
end;
$$;
create trigger follows_status before insert on public.follows
  for each row execute function public.follow_set_status();

-- New block: drop follows in both directions.
create or replace function public.block_drop_follows()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.follows
  where (follower_id = new.blocker_id and followee_id = new.blocked_id)
     or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  return new;
end;
$$;
create trigger blocks_drop_follows after insert on public.blocks
  for each row execute function public.block_drop_follows();

revoke all on public.follows from anon, authenticated;
revoke all on public.blocks  from anon, authenticated;
grant select, delete on public.follows to authenticated;
grant insert (followee_id) on public.follows to authenticated;
grant update (status) on public.follows to authenticated;
grant select, delete on public.blocks to authenticated;
grant insert (blocked_id) on public.blocks to authenticated;

create policy "follows: the two people read"
  on public.follows for select to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));

create policy "follows: follow as yourself"
  on public.follows for insert to authenticated
  with check (follower_id = (select auth.uid()) and not public.is_banned()
              and not public.is_blocked(follower_id, followee_id));

create policy "follows: followee accepts"
  on public.follows for update to authenticated
  using (followee_id = (select auth.uid()))
  with check (followee_id = (select auth.uid()) and status = 'accepted');

create policy "follows: either side removes"
  on public.follows for delete to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));

create policy "blocks: blocker only"
  on public.blocks for select to authenticated
  using (blocker_id = (select auth.uid()));

create policy "blocks: block as yourself"
  on public.blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()));

create policy "blocks: unblock"
  on public.blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));
