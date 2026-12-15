-- 0024_admin_requires_2fa.sql
-- Admin powers need a 2-step sign-in (authenticator app).
-- RUN THIS ONLY AFTER you've set up 2-step sign-in in the app
-- (Account → Admin → "2-step sign-in") and logged in with a code once.
-- If you run it first, admin screens will just say "Admins only" until you do.

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles
                 where id = auth.uid() and role = 'admin' and banned_at is null);
$$;
