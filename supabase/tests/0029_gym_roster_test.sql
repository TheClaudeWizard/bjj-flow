-- 0029_gym_roster_test.sql
-- Paste into the Supabase SQL Editor and Run, after 0029.
-- Nothing is saved: the block always ends with an error, which undoes it.
--   "PASS: …" (shown as an error) = every check passed.
--   "FAIL: …"                     = the first check that failed.

do $test$
declare
  u_owner  uuid := gen_random_uuid();  -- owns gym 1 (white belt)
  u_blue   uuid := gen_random_uuid();  -- approved member of gym 1, blue
  u_black  uuid := gen_random_uuid();  -- approved member of gym 1, black
  u_pend   uuid := gen_random_uuid();  -- asked to join gym 1
  u_gone   uuid := gen_random_uuid();  -- removed from gym 1
  u_out    uuid := gen_random_uuid();  -- no gym
  u_owner2 uuid := gen_random_uuid();  -- owns gym 2
  u_other  uuid := gen_random_uuid();  -- approved member of gym 2
  u_ban    uuid := gen_random_uuid();  -- approved member of gym 1, banned
  u_coach  uuid := gen_random_uuid();  -- coach of gym 1 (full app role), purple
  u_teen   uuid := gen_random_uuid();  -- approved member of gym 1, under 18
  u_blk    uuid := gen_random_uuid();  -- approved member of gym 1 who blocked u_blue
  g1 uuid; g2 uuid;
  v_n int; v_names text; v_cols text; r record;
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
  if to_regprocedure('public.gym_roster(uuid)') is null then
    raise exception 'FAIL: 0029 has not been run yet';
  end if;
  if not has_function_privilege('authenticated', 'public.gym_roster(uuid)', 'execute') then
    raise exception 'FAIL: signed-in users can''t run gym_roster()';
  end if;
  if has_function_privilege('anon', 'public.gym_roster(uuid)', 'execute') then
    raise exception 'FAIL: logged-out visitors can run gym_roster()';
  end if;
  -- Only these columns come back.
  select pg_get_function_result('public.gym_roster(uuid)'::regprocedure) into v_cols;
  if v_cols <> 'TABLE(display_name text, username text, belt text, is_owner boolean)' then
    raise exception 'FAIL: gym_roster() returns unexpected columns: %', v_cols;
  end if;

  -- ── 2. People and gyms ─────────────────────────────────────
  insert into auth.users (id, email)
    select x, 'test0029_' || left(x::text, 8) || '@example.com'
    from unnest(array[u_owner, u_blue, u_black, u_pend, u_gone, u_out, u_owner2, u_other, u_ban, u_coach, u_teen, u_blk]) x;
  update public.profiles set username = 't29_' || left(replace(id::text, '-', ''), 12)
    where id in (u_owner, u_blue, u_black, u_pend, u_gone, u_out, u_owner2, u_other, u_ban, u_coach, u_teen, u_blk);
  update public.profiles set display_name = 'Owner', belt = 'white' where id = u_owner;
  update public.profiles set display_name = 'Blue', belt = 'blue' where id = u_blue;
  update public.profiles set display_name = 'Black', belt = 'black' where id = u_black;
  update public.profiles set display_name = 'Coach', belt = 'purple' where id = u_coach;
  update public.profiles set display_name = 'Teen', belt = 'white' where id = u_teen;
  update public.profiles set display_name = 'Blocker', belt = 'white' where id = u_blk;
  update public.profile_private set birthdate = current_date - interval '30 years'
    where user_id in (u_owner, u_blue, u_black, u_pend, u_gone, u_out, u_owner2, u_other, u_ban, u_coach, u_blk);
  update public.profile_private set birthdate = current_date - interval '16 years' where user_id = u_teen;
  update public.profiles set is_minor = true where id = u_teen;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0029 Gym One', 'Tulsa', 'OK', 36.1, -95.9, u_owner) returning id into g1;
  insert into public.schools (name, city, state, lat, lng, owner_id)
    values ('Test 0029 Gym Two', 'Tulsa', 'OK', 36.2, -95.8, u_owner2) returning id into g2;
  update public.schools set status = 'verified', verified_at = now() where id in (g1, g2);
  insert into public.school_members (school_id, user_id, role, status) values
    (g1, u_blue, 'member', 'active'), (g1, u_black, 'member', 'active'),
    (g1, u_pend, 'member', 'requested'), (g1, u_gone, 'member', 'removed'),
    (g2, u_other, 'member', 'active'), (g1, u_ban, 'member', 'active'),
    (g1, u_coach, 'coach', 'active'), (g1, u_teen, 'member', 'active'), (g1, u_blk, 'member', 'active');
  insert into public.blocks (blocker_id, blocked_id) values (u_blk, u_blue);
  update public.profiles set banned_at = now() where id = u_ban;

  -- ── 3. Owner, coach and adult members see the adult roster, owner first, then by belt ──
  -- (banned, pending and removed left out; the under-18 member isn't listed to adults)
  foreach who in array array[u_owner, u_black, u_coach] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*), string_agg(display_name, ',') into v_n, v_names from public.gym_roster(g1);
    reset role;
    if v_names is distinct from 'Owner,Black,Coach,Blue,Blocker' then
      raise exception 'FAIL: roster for user % should be Owner,Black,Coach,Blue,Blocker, got %', who, v_names;
    end if;
  end loop;
  -- The under-18 member sees the adults and themselves (white belts sort by name: Blocker, Teen).
  perform set_config('request.jwt.claims', json_build_object('sub', u_teen, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(display_name, ',') into v_names from public.gym_roster(g1);
  reset role;
  if v_names is distinct from 'Owner,Black,Coach,Blue,Blocker,Teen' then
    raise exception 'FAIL: the under-18 member should see the adults and themselves, got %', v_names;
  end if;
  -- No adult sees the under-18 member.
  foreach who in array array[u_owner, u_blue, u_black, u_coach, u_blk] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_n from public.gym_roster(g1) where display_name = 'Teen';
    reset role;
    if v_n <> 0 then raise exception 'FAIL: an adult (user %) can see the under-18 member on the roster', who; end if;
  end loop;
  -- Blocks: neither side sees the other; both still see the owner and themselves.
  perform set_config('request.jwt.claims', json_build_object('sub', u_blue, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(display_name, ',') into v_names from public.gym_roster(g1);
  reset role;
  if v_names is distinct from 'Owner,Black,Coach,Blue' then
    raise exception 'FAIL: blocked member should not see the person who blocked them; got %', v_names;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u_blk, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(display_name, ',') into v_names from public.gym_roster(g1);
  reset role;
  if v_names is distinct from 'Owner,Black,Coach,Blocker' then
    raise exception 'FAIL: a member who blocked someone should not see them; got %', v_names;
  end if;
  -- Blocking the owner doesn't hide the owner.
  insert into public.blocks (blocker_id, blocked_id) values (u_black, u_owner);
  perform set_config('request.jwt.claims', json_build_object('sub', u_black, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from public.gym_roster(g1) where is_owner;
  reset role;
  if v_n <> 1 then raise exception 'FAIL: the owner should stay on the roster even when blocked'; end if;

  -- ── 4. Everyone else sees nothing ──────────────────────────
  foreach who in array array[u_pend, u_gone, u_out, u_other, u_owner2, u_ban] loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_n from public.gym_roster(g1);
    reset role;
    if v_n <> 0 then
      raise exception 'FAIL: % can read gym 1''s roster',
        case who when u_pend then 'a pending member' when u_gone then 'a removed member'
                 when u_out then 'a non-member' when u_other then 'another gym''s member'
                 when u_owner2 then 'another gym''s owner' else 'a banned member' end;
    end if;
  end loop;

  -- Logged-out visitors can't call it.
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    set local role anon;
    select count(*) into v_n from public.gym_roster(g1);
    reset role;
    raise exception 'FAIL: logged-out visitors can read a roster';
  exception when insufficient_privilege then reset role;
  end;

  raise exception 'PASS: all 0029 checks passed (nothing was saved)';
end
$test$;
