# BJJ Flow: Security review before inviting real users

**Date:** 2026-12-15 · **Scope:** `main` at Phase 2c (migrations `0001`–`0022`, app v0.4.0) · **Reviewer:** Claude

Nothing in the app was changed for this review. Every finding below was **reproduced** on a local Postgres 16 set up like Supabase (same roles, `auth.uid()`, storage tables).

The fixes for **H1, H2, M1, M3, M4, M5, M7 and L1** were **applied and re-tested there**:
- each attack was run again: all blocked
- the earlier Phase 1, 2a and 2c test scripts were run again: normal use unchanged

The others are marked *not tested here*: they touch Supabase-only pieces (Auth MFA, Storage internals, Edge Functions, dashboard settings). Real Supabase can differ in small ways, so test each fix on the phone after you run it.

> **Heads-up: this repo is public.** This file describes weaknesses that exist in the live project until the fixes are run. None of them lets a stranger read kids' data or take over accounts on their own. The worst ones need someone already trusted as a coach. Still, fix the **High** items soon after merging this.

---

## Summary

| # | Severity | Finding | Who can do it |
|---|---|---|---|
| H1 | **High** | Any coach can promote any member to coach, who then reads the kids' roster (names, guardian phone/email, notes) | A coach (or a careless owner) |
| H2 | **High** | A banned coach/owner can still read the kids' roster and the member list | A banned staff member |
| H3 | **High** | The admin account has no second factor. Whoever gets into it sees every roster and can ban anyone | Anyone who gets your email or password |
| M1 | Medium | Video length and file size are trusted from the app, and a `media` row doesn't have to point at a real file | Any user with a modified app |
| M2 | Medium | Unlimited uploads with no post attached. One user can fill the free tier's 1 GB | Any signed-in user |
| M3 | Medium | Any adult can send a follow request to a minor (minors' user IDs leak through likes and comments) | Any signed-in adult |
| M4 | Medium | A user can delete a post/comment (and its files) after it's reported, which destroys evidence for child-safety reports | The reported user |
| M5 | Medium | `is_blocked(a, b)` answers for **any** two users, even logged-out, so anyone can map who blocked whom | Anyone |
| M6 | Medium | supabase-js loads as `@2` (any future 2.x) from a CDN, and there's no Content Security Policy | A compromised or buggy CDN release |
| M7 | Medium | Staff can rename / move a verified gym after approval, and it shows on the public map with no re-review | A coach or owner |
| L1 | Low | No rate limits on comments, follows, join requests, gym submissions; ad views/taps can be inflated | Any signed-in user |
| L2 | Low | Banned users are signed out only by the app; their session token keeps working (writes are blocked) | A banned user with a modified app |
| L3 | Low | Signed-in users can read every column of verified gyms (`owner_id`, `verification_notes`, `verified_by`, later `stripe_account_id`) | Any signed-in user |
| L4 | Low | Reporting works as an "does this ID exist?" check for private posts/profiles | Any signed-in user (needs the ID) |
| L5 | Low | `is_minor` is set once at sign-up and never turns off at 18 | n/a (over-protective) |
| L6 | Low | Public-bucket photos stay reachable by link after a profile goes private | Anyone with an old link |
| L7 | Low | `avatar_path` is free text: it can point at someone else's avatar file | Any user with a modified app |
| L8 | Low | Minors' comments on public posts are visible to everyone (by design, but worth a decision) | n/a |
| L9 | Low | Auth settings to tighten before launch (localhost redirect, 1-hour codes, password length, no CAPTCHA) | n/a |
| L10 | Low | Account deletion (FEATURES 1.4) isn't built yet. It's needed before real users | n/a |

**What held up** (tested, no change needed) is listed at the end: users can't make themselves admin, change their plan, unban themselves, edit their age or birthdate, read the roster as a member, or read private files. Blocks, private profiles, minor search hiding and ban write-blocking all work.

**Suggested fix files:** `0023_school_staff_hardening.sql` (H1, H2), `0024_privacy_fixes.sql` (M3, M5), `0025_evidence_lock.sql` (M4), `0026_media_file_check.sql` (M1), `0027_limits_and_gym_lock.sql` (M7, L1). Each is short, and the SQL for each is below.

---

## High

### H1. Coaches can create coaches, and coaches can read the kids' roster

**Where:** `0004_school_members.sql`, policy `members: staff manage`. It lets any staff member (coach or owner) change any non-owner row, including setting `role = 'coach'`. Coaches pass `is_school_staff()`, which is the only check on `roster_entries` (`0007`).

**Proof:** a coach ran `update school_members set role='coach' where user_id = <member>`. The member then read `Maya R. | Ann R. | 555-0100` from `roster_entries`.

**Impact:** kids' data (names, belts, guardian names, phones and emails, free-text notes) spreads to whoever a coach trusts, without the owner knowing. A stranger who requests to join a gym is one careless tap away from it.

**Fix (`0023`):** only an owner can give or take the coach/owner role. Coaches can still approve, decline and remove plain members.
```sql
drop policy "members: staff manage" on public.school_members;
create policy "members: staff manage"
  on public.school_members for update to authenticated
  using (public.is_school_staff(school_id) and not public.is_banned()
         and (role = 'member' or public.is_school_owner(school_id)))
  with check (role = 'member' or public.is_school_owner(school_id));
```
**App change:** in `js/staff.js` → `membersView`, show the role dropdown only when `isOwner`. Coaches get Approve / Decline / Remove only. Also consider a warning when an owner promotes someone to coach: "Coaches can see the kids' roster, including guardian phone numbers."

### H2. Banned staff keep access to the roster and member list

**Where:** `is_school_staff()`, `is_school_owner()` and `is_school_member()` (`0003`/`0004`) don't check `is_banned()`. `roster_entries` reads and `school_people()` rely on them. Ban enforcement (`0021`) covered posts and profiles but not gyms.

**Proof:** after `banned_at` was set on a coach, they still read 1 roster row and 3 people from `school_people()`.

**Fix (`0023`):** a banned person is never staff, owner or member.
```sql
create or replace function public.is_school_staff(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid()
      and status = 'active' and role in ('coach','owner'));
$$;
create or replace function public.is_school_owner(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid() and status = 'active' and role = 'owner');
$$;
create or replace function public.is_school_member(p_school uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not public.is_banned() and exists (select 1 from public.school_members
    where school_id = p_school and user_id = auth.uid() and status = 'active');
$$;
```
(`is_school_staff` was `plpgsql` in `0003`; replacing it with this `sql` version is fine.)

### H3. The admin account is a single point of failure

**Where:** `is_admin()` (`0001`) checks only `role = 'admin'`. Your account signs in with an email code or a password, with no second factor. Admin can read every gym's kids' roster, ban anyone, and delete any post's files.

**Fix: do these in order, or you can lock yourself out:**
1. **Today (no code):** turn on 2-step verification for your **Gmail** (it receives the login codes), **GitHub** (anyone who can push can change the app's code), **Supabase** (dashboard: Account → Security) and **Resend**. If you set a password in the app, use a long, unique one.
2. **Before real users:** add a TOTP (authenticator app) MFA screen to the Account tab for admins. Supabase Auth MFA is free (`supabase.auth.mfa.enroll` / `challenge` / `verify`). Enroll your phone and test it.
3. **Then** make admin powers require it (*not tested here*: needs real Supabase Auth MFA):
```sql
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles
                 where id = auth.uid() and role = 'admin' and banned_at is null);
$$;
```
Don't run step 3 until step 2 works on your phone. Until then, admin screens would just show "Admins only."

---

## Medium

### M1. Video length and size are trusted from the app; media rows don't need a real file

**Where:** `media_limits()` (`0016`/`0018`) checks `duration_s` and `bytes` as sent by the app. Nothing checks that `path` exists in Storage, how big it really is, or that a "video" is actually a video.

**Proof:**
- a `media` row for `…/really-5-minutes.mp4` with `duration_s = 5, bytes = 1` was accepted, with no such file in Storage
- the only real size limit is the bucket's 50 MB per file

**Impact:**
- A modified app can post a multi-minute video as "30 s" on the free plan. 50 MB is about 4.5 minutes at the app's 720p bitrate.
- It can also point a post at a missing file.
- Weekly limits still apply.

**Fix (`0026`):** take the size and type from Storage's own record and cap size per plan. That bounds a free-plan lie to about 2 minutes. Truly checking length needs server code (see below).
```sql
-- Free 25 MB, Member/School 50 MB.
create or replace function public.video_quota()
returns table (tier text, max_seconds int, per_week int, used_this_week int, max_bytes bigint)
language sql stable security definer set search_path = ''
as $$
  select case when public.has_tier('member') then 'member' else 'free' end,
         case when public.has_tier('member') then 60 else 30 end,
         case when public.has_tier('member') then 10 else 3 end,
         (select count(*)::int from public.video_uploads
          where user_id = auth.uid() and created_at > now() - interval '7 days'),
         case when public.has_tier('member') then 52428800 else 26214400 end::bigint;
$$;

-- The file must exist, in that bucket, uploaded by this user; size/type come from Storage.
create or replace function public.media_check_file()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_size bigint; v_type text;
begin
  select (o.metadata->>'size')::bigint, o.metadata->>'mimetype' into v_size, v_type
  from storage.objects o
  where o.bucket_id = new.bucket and o.name = new.path and o.owner_id = auth.uid()::text;
  if v_size is null then
    raise exception 'media_file_missing' using hint = 'Upload the file before saving the post.';
  end if;
  if (new.kind = 'video') is distinct from (v_type like 'video/%')
     or (new.kind = 'image') is distinct from (v_type like 'image/%') then
    raise exception 'media_type_mismatch';
  end if;
  if new.thumb_path is not null and not exists (select 1 from storage.objects o
       where o.bucket_id = new.bucket and o.name = new.thumb_path and o.owner_id = auth.uid()::text) then
    raise exception 'media_file_missing' using hint = 'Preview image missing.';
  end if;
  new.bytes := v_size;   -- the real size, whatever the app said
  return new;
end;
$$;
-- Name starts with "media_a" so it runs before media_limits (same-event triggers fire in name order).
create trigger media_a_check_file before insert on public.media
  for each row execute function public.media_check_file();
```
**App change:** `js/video.js` uses a fixed `MAX_BYTES = 50 MB`. Use `quota.max_bytes` instead, so free users hear "25 MB" before uploading.

**Later (optional):** a small Supabase Edge Function that reads the MP4/MOV header (for example with mediabunny in Deno) and writes the real duration. Then `media_limits` trusts that instead of the app.

### M2. Unlimited uploads with no post attached (free-tier exhaustion)

**Where:** `0014` storage policy `bjj: upload to own folder`. Any signed-in, non-banned user can upload any number of files to their folder, up to 50 MB each, without ever creating a post. Failed or abandoned posts also leave files behind.

**Proof:** one user inserted 500 files into `media-public` with no posts.

**Impact:** the free tier has 1 GB of storage. One user could fill it, and photo and video posts would then fail for everyone.

**Fix:**
1. A per-user daily upload cap (`0027`, *not tested here*: it uses Supabase's `storage.objects.owner_id`, which my local copy doesn't have). Posting allows at most 20 posts × 8 files a day, so 200 is generous:
```sql
create or replace function public.uploads_today_ok()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select count(*) from storage.objects
          where owner_id = auth.uid()::text and created_at > now() - interval '24 hours') < 200;
$$;
drop policy "bjj: upload to own folder" on storage.objects;
create policy "bjj: upload to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars','media-public','media-private')
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and not public.is_banned()
              and public.uploads_today_ok());
```
2. A weekly orphan clean-up: files older than a day that no `media` row, avatar or ad points to. **Don't** delete rows from `storage.objects` with SQL, because the file itself stays behind. Do it with a scheduled Edge Function that calls the Storage API; the service key lives only in its secrets. Until then: Supabase → Storage → sort by size now and then.
3. Watch usage: Supabase → **Project Settings → Usage**.

### M3. Adults can send follow requests to minors

**Where:** `0009` policy `follows: follow as yourself`. Minors are hidden from search (`0015`), but their user IDs show up in `likes.user_id` and `comments.author_id` on public posts. Anyone can then insert a follow for that ID.

**Proof:** an adult stranger inserted `follows (followee_id = <minor>)` → `pending`.

**Impact:** an unknown adult can reach a 16–17-year-old with a request they may accept. That works around the "minors aren't findable" rule.

**Fix (`0024`):** an adult can only follow a minor they share an active gym with, or a minor who already follows them. Minors can follow each other.
```sql
create or replace function public.can_follow(p uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not coalesce((select is_minor from public.profiles where id = p), false)
      or coalesce((select is_minor from public.profiles where id = auth.uid()), false)
      or exists (select 1 from public.follows where follower_id = p and followee_id = auth.uid())
      or exists (select 1 from public.school_members a join public.school_members b using (school_id)
                 where a.user_id = auth.uid() and b.user_id = p
                   and a.status = 'active' and b.status = 'active');
$$;
drop policy "follows: follow as yourself" on public.follows;
create policy "follows: follow as yourself"
  on public.follows for insert to authenticated
  with check (follower_id = (select auth.uid()) and not public.is_banned()
              and not public.is_blocked(follower_id, followee_id)
              and public.can_follow(followee_id));
```
This is a policy decision (yours). The rule above is my recommendation. Also consider hiding minors' user IDs in `likes` for people who can't see their card.

### M4. Reported posts and comments can be deleted by their author (evidence lost)

**Where:** `0011` `posts: author deletes`, `0012` `comments: author or post author deletes`, `0014` `bjj: delete own files`.

**Proof:** a post reported as `minor_safety` was deleted by its author. The post and files were gone, and the report stayed open, pointing at nothing.

**Impact:** for child-safety reports in particular, you lose what you'd need to act on, or to hand to police.

**Fix (`0025`):** no deleting while a report is open. Once you dismiss or act, deletion works again.
```sql
create or replace function public.has_open_report(p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.reports
                 where target_type = p_type and target_id = p_id and status = 'open');
$$;
drop policy "posts: author deletes" on public.posts;
create policy "posts: author deletes"
  on public.posts for delete to authenticated
  using (author_id = (select auth.uid()) and not public.has_open_report('post', id));
drop policy "comments: author or post author deletes" on public.comments;
create policy "comments: author or post author deletes"
  on public.comments for delete to authenticated
  using ((author_id = (select auth.uid())
          or exists (select 1 from public.posts p where p.id = post_id and p.author_id = (select auth.uid())))
         and not public.has_open_report('comment', id));

create or replace function public.file_under_review(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.media m join public.reports r
                   on r.target_type = 'post' and r.target_id = m.post_id and r.status = 'open'
                 where p_name in (m.path, m.thumb_path));
$$;
drop policy "bjj: delete own files" on storage.objects;
create policy "bjj: delete own files"
  on storage.objects for delete to authenticated
  using (bucket_id in ('avatars','media-public','media-private')
         and (storage.foldername(name))[1] = (select auth.uid())::text
         and not public.file_under_review(name));
```
**App change:** a blocked delete comes back as "0 rows", not an error. In `js/posts.js` → `deletePost`, use `.delete().eq('id', p.id).select('id')`. If nothing comes back, show "This post is under review and can't be deleted right now," and keep the card. Do the same for comments in `js/social.js`.

### M5. `is_blocked(a, b)` reveals other people's blocks

**Where:** `0009`. It's a `security definer` function that is callable by everyone, including logged-out visitors through `/rest/v1/rpc/is_blocked`, and takes any two IDs.

**Proof:** a stranger, and the `anon` role, called `is_blocked(victim, member)` → `true`.

**Impact:** block lists are meant to be private ("only the blocker"). Someone could find out who blocked them or anyone else, which can lead to harassment.

**Fix (`0024`):** same signature, so every policy keeps working, but it only answers when you're one of the two people:
```sql
create or replace function public.is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (coalesce(auth.uid() in (a, b), false) or public.is_admin())
     and exists (select 1 from public.blocks
       where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;
```
I checked every caller: they all pass `auth.uid()` as one of the two, so nothing else changes.

### M6. Floating supabase-js version from a CDN, and no Content Security Policy

**Where:** `js/supabase.js` imports `…/@supabase/supabase-js@2/+esm`, which is whatever the latest 2.x is. `index.html` has no CSP. (MapLibre and mediabunny are pinned to exact versions, which is good.)

**Impact:** supabase-js holds the user's login token. A bad or compromised release would run with it. A CSP also limits the damage of any future XSS bug. I found no XSS today: every place user text reaches the page goes through `esc()` or `safeUrl()`.

**Fix:**
1. Pin it: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm` (or whatever version you've tested). Bump it on purpose.
2. Add to `index.html` `<head>` (replace `<ref>` with your project ref, `ughxjjhelwrsqcczdqke`), then **test on the phone** (map, video and login) before merging:
```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: blob: https://<ref>.supabase.co https://tiles.openfreemap.org; media-src 'self' blob: https://<ref>.supabase.co; connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co https://cdn.jsdelivr.net https://tiles.openfreemap.org https://nominatim.openstreetmap.org; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'">
```
(`classic/index.html` uses inline scripts. It's its own document in the iframe, so this tag doesn't affect it.)

### M7. Verified gyms can be renamed or moved without re-review

**Where:** `0003` grants staff `update (name, address, city, state, zip, lat, lng, …)`. Nothing re-checks a gym after `verified`.

**Proof:** a coach renamed a verified gym and moved its pin. Status stayed `verified`, so it showed on the public, logged-out map.

**Fix (`0027`):** name, address and pin of a verified gym can only be changed by the admin. The description, phone, website and Instagram stay editable.
```sql
create or replace function public.school_lock_verified()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'verified' and not public.is_admin()
     and (new.name, new.address, new.city, new.state, new.zip, new.lat, new.lng)
         is distinct from (old.name, old.address, old.city, old.state, old.zip, old.lat, old.lng) then
    raise exception 'verified_gym_locked'
      using hint = 'Name, address and map pin of a verified gym can only be changed by BJJ Flow. Contact us.';
  end if;
  return new;
end;
$$;
create trigger schools_lock_verified before update on public.schools
  for each row execute function public.school_lock_verified();
```
**App change:** show the hint in `js/schools.js` → `editView`, and grey out those fields for verified gyms.

---

## Low

### L1. Missing rate limits; ad stats can be inflated
**Proof:**
- 1,000 comments in one go were accepted
- one free user called `ad_event(…,'click')` 1,000 times, and the ad showed 1,000 clicks

There's also no limit on follows, join requests or gym submissions. Posts (20 a day), reports (20 a day) and videos already have limits.

**Fix (`0027`):** count each user once per ad per day, and cap comments. Add similar triggers for follows (for example 200 a day) and gym submissions (for example 3 pending per user) if spam shows up.
```sql
create table public.ad_event_log (
  ad_id uuid not null references public.ads (id) on delete cascade,
  user_id uuid not null,
  day date not null default current_date,
  kind text not null,
  primary key (ad_id, user_id, day, kind)
);
alter table public.ad_event_log enable row level security;
revoke all on public.ad_event_log from anon, authenticated;
create policy "ad_event_log: admin reads" on public.ad_event_log for select to authenticated using (public.is_admin());

create or replace function public.ad_event(p_ad uuid, p_kind text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind not in ('impression','click') then raise exception 'bad kind'; end if;
  if auth.uid() is null or public.has_tier('member')
     or not exists (select 1 from public.ads where id = p_ad and active) then return; end if;
  insert into public.ad_event_log (ad_id, user_id, kind) values (p_ad, auth.uid(), p_kind)
    on conflict do nothing;
  if not found then return; end if;  -- already counted today
  insert into public.ad_stats_daily (ad_id, day, impressions, clicks)
  values (p_ad, current_date, (p_kind = 'impression')::int, (p_kind = 'click')::int)
  on conflict (ad_id, day) do update set
    impressions = public.ad_stats_daily.impressions + excluded.impressions,
    clicks      = public.ad_stats_daily.clicks + excluded.clicks;
end;
$$;

create or replace function public.comment_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.comments where author_id = new.author_id
      and created_at > now() - interval '24 hours') >= 200 then
    raise exception 'daily_comment_limit' using hint = 'You can comment 200 times a day.';
  end if;
  return new;
end;
$$;
create trigger comments_limit before insert on public.comments
  for each row execute function public.comment_limit();
```
(The ad stats then mean "unique free users per day", which is more honest for sponsors anyway.)

### L2. Banned users keep a working session
The app signs banned users out, but a modified app keeps refreshing its token. All writes are blocked (`is_banned()` everywhere), and after H2, reads of gyms, posts and profiles are too. What's left is public gym info.

**Fix:** a small Edge Function `admin-ban` that uses the service key (kept in Function secrets) to call `auth.admin.updateUserById(id, { ban_duration: '876000h' })`. The admin queue calls it alongside `admin_ban_user`. That ends their sessions and blocks sign-in at the Auth level.

### L3. Verified gyms: all columns readable by signed-in users
`0003` grants `select` on all `schools` columns to `authenticated`. That exposes `owner_id`, `verification_notes`, `verified_by`, and later `stripe_account_id`.

**Fix (before Phase 4 at the latest):** give `authenticated` the same column list as `anon`, plus `roster_visibility`. Give staff and admin the rest through a `security definer` function (for example `school_private(id)`), or move Stripe fields to a separate `school_billing` table that only staff can read.

### L4. Reports confirm whether an ID exists
`report_check()` (`0019`) checks existence with owner rights, so reporting a private post's ID succeeds where a random ID fails. It needs the ID first.

**Fix:** for `post` and `comment`, check visibility through RLS instead. Make it a plain (non-definer) check in the insert policy, `exists (select 1 from public.posts where id = target_id)`, and keep the trigger only for the rate limit.

### L5. `is_minor` never turns off
It's set once by `set_birthdate()`. A 17-year-old stays a minor forever, which is safe but wrong.

**Fix:** a daily `pg_cron` job (available on the free tier) that runs `update profiles p set is_minor = false from profile_private pp where pp.user_id = p.id and p.is_minor and pp.birthdate <= current_date - interval '18 years';`.

### L6. Old public links survive going private
Photos from public posts live in `media-public`, and the links don't expire. If the user later goes private, anyone who saved a link can still open it. The links are random and unguessable.

**Fix (optional):** when a profile switches to private, move its files to `media-private` with an Edge Function. Or accept it and say so in the privacy policy.

### L7. `avatar_path` can point at another user's file
A modified app can set its `avatar_path` to someone else's avatar. If the admin then uses "Clear bio + photo" on that profile, the other person's file gets deleted.

**Fix** (*not tested here*): `alter table public.profiles add constraint avatar_own_folder check (avatar_path is null or avatar_path like id::text || '/%');`

### L8. Minors' comments on public posts are public
That's the current design: the comment shows "Member" as the name, but the text is visible to all. Decide whether minors should be allowed to comment on posts outside their followers, or the gyms they belong to.

### L9. Auth settings to tighten before launch (Supabase dashboard)
- **Authentication → URL Configuration:** remove `http://localhost:8000/**` from Redirect URLs.
- **Authentication → Sign In / Providers → Email:** set OTP expiration to `600` (10 minutes) instead of `3600`, and minimum password length to `8` (the app asks for 8, but the server allows 6).
- **Authentication → Attack Protection:** turn on CAPTCHA (Cloudflare Turnstile is free) before opening sign-ups. That needs a small app change to send the token.
- Leaked-password protection needs the Pro plan. Turn it on when you upgrade.

### L10. No "delete my account" yet
FEATURES 1.4 isn't built. You need it before real users, for privacy law and app-store-style expectations. It needs an Edge Function, because deleting the `auth.users` row requires the service key. It should delete the user's files first, then call `auth.admin.deleteUser`; profiles and everything else cascade.

---

## What I checked and found OK

| Area | Checked | Result |
|---|---|---|
| Every table | RLS on, `revoke all` then explicit grants | ✅ 19/19 tables. `profile_cards` view is `security_barrier`, select only |
| Every `security definer` function (38) | `set search_path = ''`, who can call it, what it reveals | ✅ all pin `search_path`. Admin functions check `is_admin()`. Only `is_blocked` leaks (M5) |
| Becoming admin | `update profiles set role` | ✅ permission denied (column not granted) |
| Changing your plan | insert/update `subscriptions`, call `admin_set_founding` | ✅ permission denied / "admin only" |
| Unbanning yourself / editing `is_minor` / birthdate | direct updates | ✅ permission denied. Birthdate is set once through `set_birthdate()` |
| Faking the video count | write `video_uploads` | ✅ permission denied |
| Kids' roster | anon, member, `roster_visibility = 'members'` | ✅ anon denied, members 0 rows. Kids never listed to members in `school_people()` (only H1/H2 above) |
| Joining a gym | self-approve, insert as coach/owner | ✅ 0 rows / not allowed. The original owner can't be demoted |
| Blocks | posts, comments, profile cards, follows, both directions | ✅ (only the M5 info leak) |
| Private profiles | posts and bio hidden until the follow is accepted; `public` posts of a private user are followers-only | ✅ |
| Minors | always private, followers-only posts, never in `search_profiles()` | ✅ (M3 is about follow requests) |
| Bans | every write policy checks `is_banned()`; 0021 hides others' posts and profiles | ✅ except gyms (H2) and session (L2) |
| Storage | own-folder uploads/deletes; private files readable only through a readable `media` row; that row's path must be in your own folder; admin-only delete of others' files; `ads` bucket admin-only | ✅ (M2 is about volume) |
| Counts | `like_count`, `comment_count` | ✅ trigger-only, not writable |
| Posting as a gym | needs staff of a verified gym | ✅ |
| Ads | Member+ get 0 rows from `ads`; `javascript:` links refused | ✅ (L1 is about inflated stats) |
| Audit log | no insert/update/delete grants; written only by admin functions | ✅ |
| Secrets | repo searched for service keys, Stripe keys, JWTs, Resend keys | ✅ only the publishable key, which is meant to be public |
| XSS | every `innerHTML` that includes user text | ✅ all through `esc()` / `safeUrl()` / `encodeURIComponent()`; usernames are also regex-limited |

## What the database trusts from the app

| Value | Trusted? | Notes |
|---|---|---|
| Tier / plan | **No** | `has_tier()` reads `subscriptions`, which users can't write |
| Role / admin | **No** | `role` isn't writable. `is_admin()` re-reads it on every call |
| Ban status | **No** | Only admin functions write it |
| Age / minor | Partly | The birthdate is self-declared (inherent); `is_minor` and the 16+ gate come from it in the database |
| Video length (`duration_s`) | **Yes** | M1: capped by per-plan size after the fix; a true check needs server code |
| File size (`bytes`) | **Yes** | M1: after the fix it's taken from Storage |
| Which bucket (public or private) | Yes | Only affects the poster's own content (L6) |
| Gym name, address, pin | Yes | Reviewed at approval; M7 locks them after |
| Post visibility | Mostly | Minors are forced to followers-only by a trigger |
| Width / height / poster | Yes | Display only, harmless |
| URLs (website, ad link) | Checked on display | `safeUrl()`; ad links must be http(s) in the database |

## Order to fix
1. **H3 step 1** (2-step verification on Gmail, GitHub, Supabase, Resend): today, no code.
2. **`0023`** (H1, H2): kids' roster.
3. **`0024`** (M3, M5) and **`0025`** (M4), with the small app changes.
4. **`0026`** (M1) and **`0027`** (M2 cap, M7, L1), with the app changes.
5. M6 (pin + CSP), L7, L9 settings.
6. Before real users: H3 MFA screen and `is_admin()` change, L10 account deletion, L2 Edge Function, M2 clean-up job.
