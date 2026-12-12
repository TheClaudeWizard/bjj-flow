-- 0003_schools.sql
-- Phase 1: schools. Logged-out visitors can see verified ones
-- (OPEN_QUESTIONS #3). Run 0004 right after this one.

create table public.schools (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (char_length(name) between 2 and 80),
  slug                text unique,
  owner_id            uuid not null default auth.uid()
                      references public.profiles (id) on delete cascade,
  description         text check (char_length(description) <= 1000),
  logo_path           text,
  address             text check (char_length(address) <= 200),
  city                text check (char_length(city) <= 80),
  state               text check (char_length(state) <= 40),
  zip                 text check (char_length(zip) <= 12),
  lat                 double precision check (lat between -90 and 90),
  lng                 double precision check (lng between -180 and 180),
  phone               text check (char_length(phone) <= 30),
  website             text check (char_length(website) <= 200),
  instagram           text check (char_length(instagram) <= 60),
  status              text not null default 'pending'
                      check (status in ('pending','verified','rejected','suspended')),
  verification_notes  text,
  verified_at         timestamptz,
  verified_by         uuid references public.profiles (id),
  roster_visibility   text not null default 'staff_only'
                      check (roster_visibility in ('staff_only','members')),
  stripe_account_id   text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index on public.schools (status);
alter table public.schools enable row level security;

alter table public.subscriptions
  add foreign key (school_id) references public.schools (id) on delete cascade;

-- Staff check. plpgsql so it can name school_members, which 0004 creates.
create or replace function public.is_school_staff(p_school uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  return exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid()
      and status = 'active' and role in ('coach','owner'));
end;
$$;

-- New school gets a slug like "tahlequah-bjj-3f9a1".
create or replace function public.school_slug()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.slug := trim(both '-' from regexp_replace(lower(new.name), '[^a-z0-9]+', '-', 'g'))
              || '-' || substr(md5(random()::text), 1, 5);
  return new;
end;
$$;
create trigger schools_slug before insert on public.schools
  for each row execute function public.school_slug();
create trigger schools_touch before update on public.schools
  for each row execute function public.touch_updated_at();

-- Privileges. Logged-out: public columns only (no owner, no review notes).
-- Nobody can set status/verified_* directly: admin functions do (0005).
revoke all on public.schools from anon, authenticated;
grant select (id, name, slug, description, logo_path, address, city, state, zip,
              lat, lng, phone, website, instagram, status, verified_at, created_at)
  on public.schools to anon;
grant select on public.schools to authenticated;
grant insert (name, description, address, city, state, zip, lat, lng,
              phone, website, instagram) on public.schools to authenticated;
grant update (name, description, address, city, state, zip, lat, lng,
              phone, website, instagram, roster_visibility) on public.schools to authenticated;

create policy "schools: public sees verified"
  on public.schools for select to anon
  using (status = 'verified');

create policy "schools: verified, own, staff or admin"
  on public.schools for select to authenticated
  using (status = 'verified' or owner_id = (select auth.uid())
         or public.is_school_staff(id) or public.is_admin());

-- Adults with a finished profile can submit. Always starts as pending.
create policy "schools: adults submit"
  on public.schools for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'pending'
    and not public.is_banned()
    and exists (select 1 from public.profiles p where p.id = (select auth.uid())
                and not p.is_minor and p.username is not null));

create policy "schools: staff edit"
  on public.schools for update to authenticated
  using (public.is_school_staff(id) and not public.is_banned())
  with check (public.is_school_staff(id));
