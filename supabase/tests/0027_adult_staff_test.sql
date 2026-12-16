-- 0027_adult_staff_test.sql
-- Paste into the Supabase SQL Editor and Run, after 0027.
-- Nothing is saved: the block always ends with an error, which undoes it.
--   "PASS: …" (shown as an error) = every check passed.
--   "FAIL: …"                     = the first check that failed.

do $test$
declare
  u_owner  uuid := gen_random_uuid();   -- adult, owns the gym
  u_adult  uuid := gen_random_uuid();   -- adult member
  u_kid    uuid := gen_random_uuid();   -- 16-year-old member
  u_nodob  uuid := gen_random_uuid();   -- no birthdate yet
  v_school uuid;
  v_row    uuid;
  v_msg    text;
  v_n      int;
  v_role   text;
  r        record;
begin
  -- ── 1. Grant check ─────────────────────────────────────────
  -- Every public function a row rule calls must be runnable by each role
  -- the rule applies to (anon / authenticated).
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
  if to_regprocedure('public.is_adult(uuid)') is null then
    raise exception 'FAIL: 0027 has not been run yet';
  end if;
  if has_function_privilege('authenticated', 'public.is_adult(uuid)', 'execute') then
    raise exception 'FAIL: grant check: is_adult() should not be callable by signed-in users';
  end if;

  -- ── 2. Test people ─────────────────────────────────────────
  insert into auth.users (id, email) values
    (u_owner, 'test0027_owner@example.com'), (u_adult, 'test0027_adult@example.com'),
    (u_kid,   'test0027_kid@example.com'),   (u_nodob, 'test0027_nodob@example.com');
  update public.profiles set username = 't27_' || left(replace(id::text, '-', ''), 12)
    where id in (u_owner, u_adult, u_kid, u_nodob);
  update public.profile_private set birthdate = current_date - interval '30 years' where user_id in (u_owner, u_adult);
  update public.profile_private set birthdate = current_date - interval '16 years' where user_id = u_kid;

  if not (select is_minor from public.profiles where id = u_kid) then
    raise exception 'FAIL: a 16-year-old birthdate should mark the profile as a minor';
  end if;

  -- ── 3. Adult creates a gym (as themselves) → owner row ─────
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.schools (name, address, city, state, zip, lat, lng)
    values ('Test 0027 Gym', '1 Main St', 'Tulsa', 'OK', '74103', 36.15, -95.99)
    returning id into v_school;
  reset role;
  update public.schools set status = 'verified', verified_at = now() where id = v_school;
  if not exists (select 1 from public.school_members where school_id = v_school and user_id = u_owner
                 and role = 'owner' and status = 'active') then
    raise exception 'FAIL: the adult who created the gym should be its owner';
  end if;

  -- ── 4. Someone with no birthdate can't create a gym ────────
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_nodob, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schools (name, address, city, state, zip, lat, lng)
      values ('Test 0027 No DOB', '2 Main St', 'Tulsa', 'OK', '74103', 36.15, -95.99);
    raise exception 'FAIL: someone with no birthdate was able to create a gym';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg not in ('staff_must_be_adult', 'new row violates row-level security policy for table "schools"') then
      raise exception 'FAIL: unexpected error for no-birthdate gym: %', v_msg;
    end if;
  end;
  reset role;

  -- ── 5. Adult + kid join and get approved ───────────────────
  insert into public.school_members (school_id, user_id, role, status) values
    (v_school, u_adult, 'member', 'active'), (v_school, u_kid, 'member', 'active'), (v_school, u_nodob, 'member', 'active');

  -- ── 6. Owner promotes the kid → refused (coach and owner) ──
  foreach v_role in array array['coach', 'owner'] loop
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.school_members set role = v_role where school_id = v_school and user_id = u_kid;
      raise exception 'FAIL: the owner made a minor %', v_role;
    exception when others then
      get stacked diagnostics v_msg = message_text;
      if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
      if v_msg <> 'staff_must_be_adult' then
        raise exception 'FAIL: expected staff_must_be_adult for minor %, got: %', v_role, v_msg;
      end if;
    end;
    reset role;
  end loop;

  -- ── 7. Owner promotes someone with no birthdate → refused ──
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.school_members set role = 'coach' where school_id = v_school and user_id = u_nodob;
    raise exception 'FAIL: the owner made someone with no birthdate a coach';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'staff_must_be_adult' then raise exception 'FAIL: no-birthdate coach: %', v_msg; end if;
  end;
  reset role;

  -- ── 8. Owner promotes the adult → allowed ──────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.school_members set role = 'coach' where school_id = v_school and user_id = u_adult;
  get diagnostics v_n = row_count;
  reset role;
  if v_n <> 1 then raise exception 'FAIL: the owner could not make an adult a coach'; end if;

  -- ── 9. Dashboard edit: a minor as the listed owner → refused ──
  begin
    update public.schools set owner_id = u_kid where id = v_school;
    raise exception 'FAIL: a minor was set as the gym''s listed owner';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'staff_must_be_adult' then raise exception 'FAIL: minor owner_id: %', v_msg; end if;
  end;

  -- ── 10. Direct update (dashboard) of a minor to coach → refused ──
  begin
    update public.school_members set role = 'coach' where school_id = v_school and user_id = u_kid;
    raise exception 'FAIL: a minor was made coach by a direct update';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'staff_must_be_adult' then raise exception 'FAIL: direct minor coach: %', v_msg; end if;
  end;

  -- ── 11. Coach's birthdate corrected to 16 → loses coach ────
  update public.profile_private set birthdate = current_date - interval '16 years' where user_id = u_adult;
  if (select role from public.school_members where school_id = v_school and user_id = u_adult) <> 'member' then
    raise exception 'FAIL: a coach who became a minor kept the coach role';
  end if;
  if not (select is_minor from public.profiles where id = u_adult) then
    raise exception 'FAIL: a corrected birthdate did not mark the profile as a minor';
  end if;

  -- ── 12. Owner flagged as a minor → drops to member ─────────
  update public.profiles set is_minor = true where id = u_owner;
  if (select role from public.school_members where school_id = v_school and user_id = u_owner) <> 'member' then
    raise exception 'FAIL: the gym owner kept the owner role after becoming a minor';
  end if;

  raise exception 'PASS: all 0027 checks passed (nothing was saved)';
end
$test$;
