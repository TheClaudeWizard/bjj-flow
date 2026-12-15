-- 0020_moderation.sql
-- Phase 2c: the admin's moderation actions. Each one checks is_admin(),
-- closes the matching open reports, and writes admin_actions (audit log).
-- Media files: the admin view deletes a removed post's files first (the
-- storage rules at the bottom let ONLY the admin do that), then calls
-- admin_remove_post(), which deletes the media rows.

-- Close every open report on one thing.
create or replace function public.admin_close_reports(p_type text, p_target uuid, p_status text, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_status not in ('actioned','dismissed') then raise exception 'bad status'; end if;
  update public.reports set status = p_status, action_taken = p_action,
         reviewed_by = auth.uid(), reviewed_at = now()
  where target_type = p_type and target_id = p_target and status = 'open';
  if p_status = 'dismissed' then
    insert into public.admin_actions (admin_id, action, target_type, target_id, note)
    values (auth.uid(), 'dismiss_reports', p_type, p_target, p_action);
  end if;
end;
$$;

create or replace function public.admin_remove_post(p_post uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.posts set removed_at = now(), removed_by = auth.uid(), removed_reason = p_reason
  where id = p_post;
  if not found then raise exception 'post not found'; end if;
  delete from public.media where post_id = p_post;
  perform public.admin_close_reports('post', p_post, 'actioned', 'removed');
  insert into public.admin_actions (admin_id, action, target_type, target_id, note)
  values (auth.uid(), 'remove_post', 'post', p_post, p_reason);
end;
$$;

create or replace function public.admin_remove_comment(p_comment uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.comments set removed_at = now() where id = p_comment;
  if not found then raise exception 'comment not found'; end if;
  perform public.admin_close_reports('comment', p_comment, 'actioned', 'removed');
  insert into public.admin_actions (admin_id, action, target_type, target_id, note)
  values (auth.uid(), 'remove_comment', 'comment', p_comment, p_reason);
end;
$$;

-- Wipe a profile's bio and photo (the admin view deletes the photo file first).
create or replace function public.admin_clear_profile(p_user uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.profiles set bio = null, avatar_path = null where id = p_user;
  perform public.admin_close_reports('profile', p_user, 'actioned', 'profile cleared');
  insert into public.admin_actions (admin_id, action, target_type, target_id, note)
  values (auth.uid(), 'clear_profile', 'profile', p_user, p_reason);
end;
$$;

-- Banned users can't write anything (every write rule checks is_banned()),
-- their posts and profile disappear for others, and the app signs them out.
create or replace function public.admin_ban_user(p_user uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_user = auth.uid() or exists (select 1 from public.profiles where id = p_user and role = 'admin') then
    raise exception 'cannot ban an admin';
  end if;
  update public.profiles set banned_at = now(), ban_reason = p_reason where id = p_user;
  if not found then raise exception 'user not found'; end if;
  perform public.admin_close_reports('profile', p_user, 'actioned', 'banned');
  insert into public.admin_actions (admin_id, action, target_type, target_id, note)
  values (auth.uid(), 'ban_user', 'profile', p_user, p_reason);
end;
$$;

create or replace function public.admin_unban_user(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update public.profiles set banned_at = null, ban_reason = null where id = p_user;
  insert into public.admin_actions (admin_id, action, target_type, target_id)
  values (auth.uid(), 'unban_user', 'profile', p_user);
end;
$$;

revoke all on function public.admin_close_reports(text, uuid, text, text) from public, anon;
revoke all on function public.admin_remove_post(uuid, text) from public, anon;
revoke all on function public.admin_remove_comment(uuid, text) from public, anon;
revoke all on function public.admin_clear_profile(uuid, text) from public, anon;
revoke all on function public.admin_ban_user(uuid, text) from public, anon;
revoke all on function public.admin_unban_user(uuid) from public, anon;
grant execute on function public.admin_close_reports(text, uuid, text, text) to authenticated;
grant execute on function public.admin_remove_post(uuid, text) to authenticated;
grant execute on function public.admin_remove_comment(uuid, text) to authenticated;
grant execute on function public.admin_clear_profile(uuid, text) to authenticated;
grant execute on function public.admin_ban_user(uuid, text) to authenticated;
grant execute on function public.admin_unban_user(uuid) to authenticated;

-- Only the admin may read/delete anyone's post files and profile photos.
create policy "bjj: admin reads user files"
  on storage.objects for select to authenticated
  using (bucket_id in ('avatars','media-public','media-private') and public.is_admin());
create policy "bjj: admin deletes user files"
  on storage.objects for delete to authenticated
  using (bucket_id in ('avatars','media-public','media-private') and public.is_admin());
