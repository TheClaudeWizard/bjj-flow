-- matmap_visitor_read_test.sql
-- MatMap visitors are logged out (the anon role). They must see verified
-- gyms and their classes and open mats, and nothing from unverified gyms.
-- Paste into the Supabase SQL Editor and Run. Nothing is saved: the block
-- always ends with an error that undoes it. "PASS: …" = all good.

do $test$
declare
  u_owner   uuid := gen_random_uuid();
  g_ok      uuid;
  g_pending uuid;
  v_n       int;
  v_msg     text;
  r         record;
begin
  -- ── 1. Grant check (same as the other tests) ───────────────
  for r in
    select distinct pol.schemaname, pol.tablename, pol.policyname, rl.rolname, fn.proname, fn.oid
    from pg_policies pol
    cross join lateral unnest(pol.roles) as rl(rolname)
    cross join lateral regexp_matches(coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, ''),
                                      '(?:^|[^a-z_0-9.])(?:public\.)?([a-z_][a-z_0-9]*)\(', 'g') as m(name)
    join pg_proc fn on fn.proname = m.name[1]
    join pg_namespace n on n.oid = fn.pronamespace and n.nspname = 'public'
    where rl.rolname in ('anon', 'authenticated', 'public')
  loop
    if r.rolname = 'public' then
      if not has_function_privilege('anon', r.oid, 'execute')
         or not has_function_privilege('authenticated', r.oid, 'execute') then
        raise exception 'FAIL: grant check: rule "%" on %.% calls %() but anon/authenticated can''t run it',
          r.policyname, r.schemaname, r.tablename, r.proname;
      end if;
    elsif not has_function_privilege(r.rolname, r.oid, 'execute') then
      raise exception 'FAIL: grant check: rule "%" on %.% calls %() but % can''t run it',
        r.policyname, r.schemaname, r.tablename, r.proname, r.rolname;
    end if;
  end loop;

  -- ── 2. One verified gym and one pending gym, each with a class + open mat ──
  insert into auth.users (id, email) values (u_owner, 'test_matmap_owner@example.com');
  update public.profiles set username = 'tmm_' || left(replace(u_owner::text, '-', ''), 12) where id = u_owner;
  update public.profile_private set birthdate = current_date - interval '30 years' where user_id = u_owner;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test MatMap Verified', 'Tulsa', 'OK', 36.15, -95.99, u_owner) returning id into g_ok;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test MatMap Pending', 'Tulsa', 'OK', 36.16, -95.98, u_owner) returning id into g_pending;
  update public.schools set status = 'verified', verified_at = now() where id = g_ok;
  insert into public.classes (school_id, title, day_of_week, start_time) values
    (g_ok, 'Fundamentals', 1, '18:00'), (g_pending, 'Hidden class', 1, '18:00');
  insert into public.open_mats (school_id, starts_at) values
    (g_ok, now() + interval '1 day'), (g_pending, now() + interval '1 day');

  -- ── 3. Read as a logged-out visitor ───────────────────────
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;

  select count(*) into v_n from public.schools where id in (g_ok, g_pending);
  if v_n <> 1 then raise exception 'FAIL: visitors should see 1 of the 2 test gyms, saw %', v_n; end if;
  select count(*) into v_n from public.classes where school_id in (g_ok, g_pending);
  if v_n <> 1 then raise exception 'FAIL: visitors should see 1 class (verified gym only), saw %', v_n; end if;
  if exists (select 1 from public.classes where school_id = g_pending) then
    raise exception 'FAIL: visitors can see classes of an unverified gym';
  end if;
  select count(*) into v_n from public.open_mats where school_id in (g_ok, g_pending);
  if v_n <> 1 then raise exception 'FAIL: visitors should see 1 open mat (verified gym only), saw %', v_n; end if;

  -- The exact columns MatMap reads (PUBLIC_COLS in js/gym-form.js).
  perform id, name, slug, description, logo_path, address, city, state, zip, lat, lng,
          phone, website, instagram, status, verified_at, created_at
    from public.schools where id = g_ok;

  -- Private gym columns stay private.
  begin
    perform owner_id from public.schools where id = g_ok;
    raise exception 'FAIL: visitors can read schools.owner_id';
  exception when insufficient_privilege then null;
  end;

  -- Visitors can't write.
  begin
    insert into public.classes (school_id, title, day_of_week, start_time) values (g_ok, 'x', 1, '10:00');
    raise exception 'FAIL: a visitor added a class';
  exception when insufficient_privilege then null;
  end;
  reset role;

  raise exception 'PASS: MatMap visitor reads are correct (nothing was saved)';
end
$test$;
