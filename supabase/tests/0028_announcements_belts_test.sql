-- 0028_announcements_belts_test.sql
-- Paste into the Supabase SQL Editor and Run, after 0028.
-- Nothing is saved: the block always ends with an error, which undoes it.
--   "PASS: …" (shown as an error) = every check passed.
--   "FAIL: …"                     = the first check that failed.

do $test$
declare
  u_owner  uuid := gen_random_uuid();  -- owns gym 1
  u_owner2 uuid := gen_random_uuid();  -- owns gym 2
  u_stud   uuid := gen_random_uuid();  -- approved member of gym 1
  u_pend   uuid := gen_random_uuid();  -- asked to join gym 1
  u_gone   uuid := gen_random_uuid();  -- removed from gym 1
  u_out    uuid := gen_random_uuid();  -- no gym
  u_other  uuid := gen_random_uuid();  -- approved member of gym 2
  u_ban    uuid := gen_random_uuid();  -- approved member of gym 1, banned
  g1 uuid; g2 uuid; a1 uuid; a2 uuid;
  v_n int; v_m int; v_msg text; r record;
  who uuid;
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
  if to_regclass('public.gym_announcements') is null then
    raise exception 'FAIL: 0028 has not been run yet';
  end if;

  -- ── 2. People and gyms ─────────────────────────────────────
  insert into auth.users (id, email)
    select x, 'test0028_' || left(x::text, 8) || '@example.com'
    from unnest(array[u_owner, u_owner2, u_stud, u_pend, u_gone, u_out, u_other, u_ban]) x;
  update public.profiles set username = 't28_' || left(replace(id::text, '-', ''), 12)
    where id in (u_owner, u_owner2, u_stud, u_pend, u_gone, u_out, u_other, u_ban);
  update public.profile_private set birthdate = current_date - interval '30 years'
    where user_id in (u_owner, u_owner2, u_stud, u_pend, u_gone, u_out, u_other, u_ban);
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0028 Gym One', 'Tulsa', 'OK', 36.1, -95.9, u_owner) returning id into g1;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0028 Gym Two', 'Tulsa', 'OK', 36.2, -95.8, u_owner2) returning id into g2;
  update public.schools set status = 'verified', verified_at = now() where id in (g1, g2);
  insert into public.school_members (school_id, user_id, role, status) values
    (g1, u_stud, 'member', 'active'), (g1, u_pend, 'member', 'requested'),
    (g1, u_gone, 'member', 'removed'), (g2, u_other, 'member', 'active'), (g1, u_ban, 'member', 'active');
  update public.profiles set banned_at = now() where id = u_ban;

  -- A photo the owner uploaded (as Storage would record it).
  insert into storage.objects (bucket_id, name, owner_id, metadata)
    values ('media-private', u_owner::text || '/t28.jpg', u_owner::text, '{"mimetype":"image/jpeg","size":1000}');

  -- ── 3. Owners post to their own gym ────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.gym_announcements (school_id, body, photo_path)
    values (g1, 'No class Friday', u_owner::text || '/t28.jpg') returning id into a1;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.gym_announcements (school_id, body) values (g2, 'Gym two news') returning id into a2;
  reset role;

  -- ── 4. Who can read gym 1's announcement ───────────────────
  foreach who in array array[u_owner, u_stud] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_n from public.gym_announcements where id = a1;
    reset role;
    if v_n <> 1 then raise exception 'FAIL: the owner and an approved member should read the announcement (user %)', who; end if;
  end loop;
  foreach who in array array[u_pend, u_gone, u_out, u_other, u_ban] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_n from public.gym_announcements where id = a1;
    reset role;
    if v_n <> 0 then
      raise exception 'FAIL: % can read gym 1''s announcement',
        case who when u_pend then 'a pending member' when u_gone then 'a removed member'
                 when u_out then 'a non-member' when u_other then 'another gym''s member' else 'a banned member' end;
    end if;
  end loop;

  -- The photo follows the same rule.
  perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from storage.objects where name = u_owner::text || '/t28.jpg';
  reset role;
  if v_n <> 1 then raise exception 'FAIL: an approved member can''t read the announcement photo'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from storage.objects where name = u_owner::text || '/t28.jpg';
  reset role;
  if v_n <> 0 then raise exception 'FAIL: a non-member can read the announcement photo'; end if;

  -- Logged-out visitors get nothing.
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    set local role anon;
    select count(*) into v_n from public.gym_announcements;
    reset role;
    if v_n <> 0 then raise exception 'FAIL: logged-out visitors can read announcements'; end if;
  exception when insufficient_privilege then reset role;
  end;

  -- ── 5. Students can't post; owners can't touch another gym ──
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.gym_announcements (school_id, body) values (g1, 'student post');
    raise exception 'FAIL: a student posted an announcement';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
  end;
  reset role;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.gym_announcements (school_id, body) values (g2, 'wrong gym');
    raise exception 'FAIL: an owner posted to another gym';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
  end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.gym_announcements set body = 'changed' where id = a2;
  get diagnostics v_n = row_count;
  delete from public.gym_announcements where id = a2;
  get diagnostics v_m = row_count;
  v_n := v_n + v_m;
  reset role;
  if v_n <> 0 then raise exception 'FAIL: an owner edited or deleted another gym''s announcement'; end if;
  -- A student can't edit or delete their gym's announcement either.
  perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.gym_announcements set body = 'changed' where id = a1;
  get diagnostics v_n = row_count;
  delete from public.gym_announcements where id = a1;
  get diagnostics v_m = row_count;
  v_n := v_n + v_m;
  reset role;
  if v_n <> 0 then raise exception 'FAIL: a student edited or deleted an announcement'; end if;
  -- The owner can edit and delete their own.
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.gym_announcements set body = 'No class Friday (updated)' where id = a1;
  get diagnostics v_n = row_count;
  reset role;
  if v_n <> 1 then raise exception 'FAIL: the owner could not edit their announcement'; end if;

  -- ── 6. Belts ───────────────────────────────────────────────
  -- Students set their own belt…
  perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.profiles set belt = 'blue', stripes = 1 where id = u_stud;
  reset role;
  if (select belt_set_by from public.profiles where id = u_stud) <> 'self' then
    raise exception 'FAIL: a self-set belt should be recorded as self';
  end if;
  -- …the owner of their gym sets it…
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_member_belt(g1, u_stud, 'purple', 2::smallint);
  reset role;
  select belt, belt_set_by, belt_set_school, belt_set_user into r from public.profiles where id = u_stud;
  if r.belt <> 'purple' or r.belt_set_by <> 'gym' or r.belt_set_school <> g1 or r.belt_set_user <> u_owner then
    raise exception 'FAIL: the gym-set belt was not recorded (%)', row_to_json(r);
  end if;
  -- …and then the student can't change it.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.profiles set belt = 'black' where id = u_stud;
    raise exception 'FAIL: a student changed a gym-set belt';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'belt_locked' then raise exception 'FAIL: expected belt_locked, got %', v_msg; end if;
  end;
  reset role;
  -- Nor mark it as self-set by hand.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.profiles set belt_set_by = 'self' where id = u_stud;
    raise exception 'FAIL: a student changed belt_set_by';
  exception when insufficient_privilege then null;
  end;
  reset role;
  -- Other profile edits still work for them.
  perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.profiles set display_name = 'Student', belt = 'purple', stripes = 2 where id = u_stud;
  get diagnostics v_n = row_count;
  reset role;
  if v_n <> 1 then raise exception 'FAIL: a student with a gym-set belt could not edit their display name'; end if;

  -- An owner can't set belts at another gym, or for someone not in their gym.
  foreach v_msg in array array['other_gym', 'not_member'] loop
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
      set local role authenticated;
      if v_msg = 'other_gym' then perform public.set_member_belt(g2, u_other, 'black', 0::smallint);
      else perform public.set_member_belt(g1, u_other, 'black', 0::smallint); end if;
      raise exception 'FAIL: an owner set a belt (%)', v_msg;
    exception when others then
      get stacked diagnostics v_msg = message_text;
      if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    end;
    reset role;
  end loop;
  if (select belt from public.profiles where id = u_other) <> 'white' then
    raise exception 'FAIL: another gym''s member''s belt changed';
  end if;
  -- A pending member's belt can't be set either.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.set_member_belt(g1, u_pend, 'blue', 0::smallint);
    raise exception 'FAIL: an owner set a pending member''s belt';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
  end;
  reset role;

  -- Another gym the student also trains at can't overwrite gym 1's belt…
  insert into public.school_members (school_id, user_id, role, status) values (g2, u_stud, 'member', 'active');
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_owner2, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.set_member_belt(g2, u_stud, 'black', 0::smallint);
    raise exception 'FAIL: another gym overwrote a gym-set belt';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'belt_set_by_other_gym' then raise exception 'FAIL: expected belt_set_by_other_gym, got %', v_msg; end if;
  end;
  reset role;

  -- Leaving the gym doesn't unlock it for the student…
  update public.school_members set status = 'removed' where school_id = g1 and user_id = u_stud;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_stud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.profiles set belt = 'brown' where id = u_stud;
    raise exception 'FAIL: leaving the gym unlocked the belt';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
    if v_msg <> 'belt_locked' then raise exception 'FAIL: expected belt_locked after leaving, got %', v_msg; end if;
  end;
  reset role;
  -- …but then their other gym can take over.
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_member_belt(g2, u_stud, 'brown', 1::smallint);
  reset role;
  if (select belt_set_school from public.profiles where id = u_stud) <> g2 then
    raise exception 'FAIL: the student''s current gym could not set the belt';
  end if;

  raise exception 'PASS: all 0028 checks passed (nothing was saved)';
end
$test$;
