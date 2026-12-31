-- 0030_recurring_skips_test.sql
-- Paste into the Supabase SQL Editor and Run, after 0030.
-- Nothing is saved: the block always ends with an error, which undoes it.
--   "PASS: …" (shown as an error) = every check passed.
--   "FAIL: …"                     = the first check that failed.

do $test$
declare
  u_owner  uuid := gen_random_uuid();  -- owns gym 1 (verified, School plan)
  u_owner2 uuid := gen_random_uuid();  -- owns gym 2 (verified, School plan)
  u_stud   uuid := gen_random_uuid();  -- approved member of gym 1
  u_owner3 uuid := gen_random_uuid();  -- owns gym 3 (not verified)
  g1 uuid; g2 uuid; g3 uuid;
  c1 uuid; c2 uuid; c3 uuid; m1 uuid; s1 uuid;
  v_n int; v_msg text; v_by uuid; r record;
begin
  -- ── 1. Grant check ─────────────────────────────────────────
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
  if to_regclass('public.schedule_skips') is null then
    raise exception 'FAIL: 0030 has not been run yet';
  end if;
  if has_table_privilege('anon', 'public.schedule_skips', 'insert')
     or has_table_privilege('authenticated', 'public.schedule_skips', 'update') then
    raise exception 'FAIL: schedule_skips grants are too wide';
  end if;
  if has_column_privilege('anon', 'public.schedule_skips', 'created_by', 'select')
     or has_column_privilege('authenticated', 'public.schedule_skips', 'created_by', 'select') then
    raise exception 'FAIL: who added a skip should not be readable';
  end if;

  -- ── 2. People, gyms, a class each ──────────────────────────
  insert into auth.users (id, email)
    select x, 'test0030_' || left(x::text, 8) || '@example.com'
    from unnest(array[u_owner, u_owner2, u_stud, u_owner3]) x;
  update public.profiles set username = 't30_' || left(replace(id::text, '-', ''), 12)
    where id in (u_owner, u_owner2, u_stud, u_owner3);
  update public.profile_private set birthdate = current_date - interval '30 years'
    where user_id in (u_owner, u_owner2, u_stud, u_owner3);
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0030 Gym One', 'Tulsa', 'OK', 36.1, -95.9, u_owner) returning id into g1;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0030 Gym Two', 'Tulsa', 'OK', 36.2, -95.8, u_owner2) returning id into g2;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0030 Gym Three', 'Tulsa', 'OK', 36.3, -95.7, u_owner3) returning id into g3;
  update public.schools set status = 'verified', verified_at = now() where id in (g1, g2);
  insert into public.subscriptions (user_id, tier, school_id, status, source) values
    (u_owner, 'school', g1, 'active', 'manual'), (u_owner2, 'school', g2, 'active', 'manual'),
    (u_owner3, 'school', g3, 'active', 'manual');
  insert into public.school_members (school_id, user_id, role, status) values (g1, u_stud, 'member', 'active');
  insert into public.classes (school_id, title, day_of_week, start_time) values (g1, 'Fundamentals', 1, '18:00') returning id into c1;
  insert into public.classes (school_id, title, day_of_week, start_time) values (g2, 'No-Gi', 2, '19:00') returning id into c2;
  insert into public.classes (school_id, title, day_of_week, start_time) values (g3, 'Hidden', 3, '19:00') returning id into c3;

  -- ── 3. Owner posts a weekly open mat ───────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.open_mats (school_id, starts_at, ends_at, repeat_days, repeat_until)
    values (g1, now() + interval '1 day', now() + interval '1 day 2 hours', array[2,6]::smallint[], current_date + 60)
    returning id into m1;
  reset role;
  if (select repeat_days from public.open_mats where id = m1) <> array[2,6]::smallint[] then
    raise exception 'FAIL: repeat_days not saved';
  end if;

  -- Bad repeat values are refused.
  begin
    insert into public.open_mats (school_id, starts_at, repeat_days) values (g1, now() + interval '1 day', array[7]::smallint[]);
    raise exception 'FAIL: repeat_days accepted 7';
  exception when check_violation then null; end;
  begin
    insert into public.open_mats (school_id, starts_at, repeat_until) values (g1, now() + interval '1 day', current_date + 10);
    raise exception 'FAIL: repeat_until accepted without repeat_days';
  exception when check_violation then null; end;
  begin
    insert into public.open_mats (school_id, starts_at, repeat_days) values (g1, now() + interval '1 day', '{}'::smallint[]);
    raise exception 'FAIL: repeat_days accepted an empty list';
  exception when check_violation then null; end;
  begin
    insert into public.open_mats (school_id, starts_at, repeat_days) values (g1, now() + interval '1 day', '{{1,2},{3,4}}'::smallint[]);
    raise exception 'FAIL: repeat_days accepted a nested list';
  exception when check_violation then null; end;

  -- ── 4. Owner skips dates of their own class and open mat ───
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.schedule_skips (school_id, class_id, skip_date, created_by)
    values (g1, c1, current_date + 7, u_stud) returning id into s1;
  insert into public.schedule_skips (school_id, open_mat_id, skip_date) values (g1, m1, current_date + 3);
  reset role;
  select created_by into v_by from public.schedule_skips where id = s1;
  if v_by <> u_owner then raise exception 'FAIL: created_by should be the person who added the skip'; end if;

  -- Same date twice: refused.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g1, c1, current_date + 7);
    raise exception 'FAIL: the same date was skipped twice';
  exception when unique_violation then null; end;
  reset role;

  -- Another gym's class under your gym's id: refused.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g1, c2, current_date + 2);
    raise exception 'FAIL: an owner skipped another gym''s class';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'skip_wrong_gym' then raise exception 'FAIL: expected skip_wrong_gym, got %', v_msg; end if;
  end;
  reset role;

  -- Another gym's id: refused by the row rule.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g2, c2, current_date + 2);
    raise exception 'FAIL: an owner added a skip to another gym';
  exception when insufficient_privilege then null; end;
  reset role;

  -- Far-off dates: refused.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g1, c1, current_date + 400);
    raise exception 'FAIL: a skip more than a year out was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'skip_date_range' then raise exception 'FAIL: expected skip_date_range, got %', v_msg; end if;
  end;
  reset role;

  -- A plain member can't add or remove skips.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g1, c1, current_date + 14);
    raise exception 'FAIL: a member added a skip';
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.schedule_skips where id = s1;
  reset role;
  if not exists (select 1 from public.schedule_skips where id = s1) then
    raise exception 'FAIL: a member removed a skip';
  end if;

  -- An unverified gym's owner can't add skips (same rule as the schedule).
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner3, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.schedule_skips (school_id, class_id, skip_date) values (g3, c3, current_date + 2);
    raise exception 'FAIL: an unverified gym added a skip';
  exception when insufficient_privilege then null; end;
  reset role;

  -- ── 5. Who can read skips ──────────────────────────────────
  perform set_config('request.jwt.claims', '', true);  -- as the dashboard (no signed-in user)
  insert into public.schedule_skips (school_id, class_id, skip_date) values (g3, c3, current_date + 2);  -- as the dashboard
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  select count(*) into v_n from public.schedule_skips where school_id = g1;
  reset role;
  if v_n <> 2 then raise exception 'FAIL: visitors should see a verified gym''s 2 skips, got %', v_n; end if;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  select count(*) into v_n from public.schedule_skips where school_id = g3;
  reset role;
  if v_n <> 0 then raise exception 'FAIL: visitors can see an unverified gym''s skips'; end if;

  -- ── 6. Owner removes a skip; deleting a class removes its skips ──
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.schedule_skips where id = s1;
  get diagnostics v_n = row_count;
  reset role;
  if v_n <> 1 then raise exception 'FAIL: the owner could not remove a skip'; end if;
  perform set_config('request.jwt.claims', '', true);
  insert into public.schedule_skips (school_id, class_id, skip_date) values (g1, c1, current_date + 21);
  delete from public.classes where id = c1;
  if exists (select 1 from public.schedule_skips where class_id = c1) then
    raise exception 'FAIL: deleting a class left its skips behind';
  end if;

  raise exception 'PASS: all 0030 checks passed (nothing was saved)';
end
$test$;
