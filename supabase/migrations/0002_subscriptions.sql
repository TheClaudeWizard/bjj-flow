-- 0002_subscriptions.sql
-- Phase 1: who has which plan. Manual grants only for now (founding
-- schools, comped testers). Stripe writes here from Phase 3.
-- Users can only READ their own rows, so has_tier() can be trusted.

create table public.subscriptions (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null references public.profiles (id) on delete cascade,
  tier                    text not null check (tier in ('member','school')),
  school_id               uuid,  -- FK added in 0003 once schools exists
  status                  text not null default 'active'
                          check (status in ('active','trialing','past_due','canceled')),
  source                  text not null default 'manual' check (source in ('stripe','manual')),
  stripe_customer_id      text,
  stripe_subscription_id  text,
  current_period_end      timestamptz,  -- null = no end (manual grants)
  created_at              timestamptz not null default now(),
  check (tier <> 'school' or school_id is not null)
);
create index on public.subscriptions (user_id);
create index on public.subscriptions (school_id);

alter table public.subscriptions enable row level security;

revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
-- no insert/update/delete grants: only admin functions and server code write.

create policy "subscriptions: read own or admin"
  on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- Is a subscription row live right now?
create or replace function public.sub_is_live(s public.subscriptions)
returns boolean language sql stable set search_path = ''
as $$
  select s.status in ('active','trialing')
     and (s.current_period_end is null or s.current_period_end > now());
$$;

-- has_tier('member') / has_tier('school'). Order: free < member < school.
create or replace function public.has_tier(t text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select t = 'free' or exists (
    select 1 from public.subscriptions s
    where s.user_id = auth.uid() and public.sub_is_live(s)
      and (s.tier = 'school' or t = 'member')
  );
$$;

-- Does this school have the School plan (paid or founding grant)?
create or replace function public.school_has_tier(p_school uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.school_id = p_school and s.tier = 'school' and public.sub_is_live(s)
  );
$$;

revoke all on function public.has_tier(text) from public, anon;
grant execute on function public.has_tier(text) to authenticated;
grant execute on function public.school_has_tier(uuid) to anon, authenticated;
