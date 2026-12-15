-- 0022_ads.sql
-- Phase 2c: house/sponsor ads (OPEN_QUESTIONS #5). The admin uploads them.
-- FREE users only: the read rule itself returns no ads to Member/School
-- plans (has_tier), so paying users never even download an ad.
-- Impressions/clicks are counted per ad per day through ad_event().

create table public.ads (
  id            uuid primary key default gen_random_uuid(),
  sponsor_name  text not null check (char_length(sponsor_name) between 1 and 80),
  headline      text check (char_length(headline) <= 120),
  image_path    text,
  link_url      text check (link_url ~ '^https?://'),
  target_state  text,  -- stored for later; not used for picking yet
  target_city   text,
  starts_at     timestamptz not null default now(),
  ends_at       timestamptz,
  weight        smallint not null default 1 check (weight between 1 and 10),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.ad_stats_daily (
  ad_id        uuid not null references public.ads (id) on delete cascade,
  day          date not null default current_date,
  impressions  int not null default 0,
  clicks       int not null default 0,
  primary key (ad_id, day)
);

alter table public.ads            enable row level security;
alter table public.ad_stats_daily enable row level security;

revoke all on public.ads            from anon, authenticated;
revoke all on public.ad_stats_daily from anon, authenticated;
grant select, insert, update, delete on public.ads to authenticated;
grant select on public.ad_stats_daily to authenticated;

create policy "ads: free users see live ads; admin sees all"
  on public.ads for select to authenticated
  using (public.is_admin() or (
    active and starts_at <= now() and (ends_at is null or ends_at > now())
    and not public.has_tier('member') and not public.is_banned()));
create policy "ads: admin adds"    on public.ads for insert to authenticated with check (public.is_admin());
create policy "ads: admin edits"   on public.ads for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "ads: admin deletes" on public.ads for delete to authenticated using (public.is_admin());

create policy "ad stats: admin reads"
  on public.ad_stats_daily for select to authenticated
  using (public.is_admin());

-- Count a view or a tap. Only for live ads, only from free users.
create or replace function public.ad_event(p_ad uuid, p_kind text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind not in ('impression','click') then raise exception 'bad kind'; end if;
  if public.has_tier('member') or not exists (select 1 from public.ads where id = p_ad and active) then
    return;
  end if;
  insert into public.ad_stats_daily (ad_id, day, impressions, clicks)
  values (p_ad, current_date, (p_kind = 'impression')::int, (p_kind = 'click')::int)
  on conflict (ad_id, day) do update set
    impressions = public.ad_stats_daily.impressions + excluded.impressions,
    clicks      = public.ad_stats_daily.clicks + excluded.clicks;
end;
$$;
revoke all on function public.ad_event(uuid, text) from public, anon;
grant execute on function public.ad_event(uuid, text) to authenticated;

-- Ad images: public to read, only the admin uploads/deletes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ads', 'ads', true, 2097152, array['image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "bjj: admin manages ad images"
  on storage.objects for all to authenticated
  using (bucket_id = 'ads' and public.is_admin())
  with check (bucket_id = 'ads' and public.is_admin());
