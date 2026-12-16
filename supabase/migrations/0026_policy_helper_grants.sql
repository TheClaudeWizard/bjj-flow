-- 0026_policy_helper_grants.sql
-- Row rules run as the signed-in user, so every helper a rule calls needs
-- EXECUTE for `authenticated`. These helpers had relied on the default
-- PUBLIC grant, which 0023 removed. Logged-out visitors stay as in 0023.

grant execute on function
  public.is_school_staff(uuid),
  public.is_school_member(uuid),
  public.is_school_owner(uuid),
  public.school_can_publish(uuid),
  public.is_blocked(uuid, uuid),
  public.i_follow(uuid),
  public.can_see_profile(uuid),
  public.can_read_post(uuid, text, uuid),
  public.can_follow(uuid),
  public.has_open_report(text, uuid),
  public.file_under_review(text),
  public.uploads_today_ok()
to authenticated;

-- Only called inside has_tier() and school_has_tier(), which run as their
-- owner, so signed-in users don't need to run it directly.
revoke execute on function public.sub_is_live(public.subscriptions) from authenticated;
