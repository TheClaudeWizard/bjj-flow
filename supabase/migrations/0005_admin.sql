-- 0005_admin.sql
-- Phase 1: audit log + the functions the admin view calls.
-- Every admin decision goes through a function that also writes the log.

create table public.admin_actions (
  id           uuid primary key default gen_random_uuid(),
  admin_id     uuid not null references public.profiles (id),
  action       text not null,
  target_type  text not null,
  target_id    uuid,
  note         text,
  created_at   timestamptz not null default now()
);
alter table public.admin_actions enable row level security;

revoke all on public.admin_actions from anon, authenticated;
grant select on public.admin_actions to authenticated;
-- No insert/update/delete grants: only the functions below write, never edited.

create policy "admin_actions: admin reads"
  on public.admin_actions for select to authenticated
  using (public.is_admin());

-- Approve / reject / suspend a school.
create or replace function public.admin_set_school_status(
  p_school uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_status not in ('verified','rejected','suspended','pending') then
    raise exception 'bad status';
  end if;
  update public.schools set
    status = p_status,
    verification_notes = p_note,
    verified_at = case when p_status = 'verified' then now() end,
    verified_by = case when p_status = 'verified' then auth.uid() end
  where id = p_school;
  if not found then raise exception 'school not found'; end if;
  insert into public.admin_actions (admin_id, action, target_type, target_id, note)
  values (auth.uid(), 'school_' || p_status, 'school', p_school, p_note);
end;
$$;

-- Founding school grant: free School plan, no billing (roadmap Phase 1.6).
create or replace function public.admin_set_founding(p_school uuid, p_on boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_owner uuid;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select owner_id into v_owner from public.schools where id = p_school;
  if v_owner is null then raise exception 'school not found'; end if;
  if p_on then
    if not public.school_has_tier(p_school) then
      insert into public.subscriptions (user_id, tier, school_id, status, source)
      values (v_owner, 'school', p_school, 'active', 'manual');
    end if;
  else
    update public.subscriptions set status = 'canceled'
    where school_id = p_school and source = 'manual' and status <> 'canceled';
  end if;
  insert into public.admin_actions (admin_id, action, target_type, target_id)
  values (auth.uid(), case when p_on then 'grant_founding' else 'revoke_founding' end,
          'school', p_school);
end;
$$;

revoke all on function public.admin_set_school_status(uuid, text, text) from public, anon;
revoke all on function public.admin_set_founding(uuid, boolean) from public, anon;
grant execute on function public.admin_set_school_status(uuid, text, text) to authenticated;
grant execute on function public.admin_set_founding(uuid, boolean) to authenticated;
