# BJJ Flow: Data Model

All tables live in Supabase Postgres. **RLS is on for every table.** Rules are written in plain words here. The SQL goes in `/supabase/migrations/`.

Every table also has `id` (uuid) and `created_at` unless noted. "Signed-in" means any logged-in, non-banned user.

## Helper functions (used by many rules)

Small SQL functions so every rule reads the same way:

| Function | Answers |
|---|---|
| `is_admin()` | Is the current user you (role = admin)? |
| `is_banned()` | Is the current user banned? Banned users can read nothing beyond their own profile and write nothing. |
| `has_tier(t)` | Does the user have an active subscription (or manual grant) at tier `t` or higher? Order: free < member < school. |
| `is_school_staff(school)` | Is the user an owner/coach of that school? |
| `is_school_member(school)` | Is the user an active member (any role) of that school? |
| `is_blocked(a, b)` | Has either user blocked the other? |
| `can_see_profile(p)` | Public profile, *or* an accepted follower, *or* self, *or* admin, and not blocked. |

---

## Accounts

### `profiles` (one per account; `id` = Supabase auth user id)
`username` (unique), `display_name`, `avatar_path`, `bio`, `belt` (white…black), `stripes`, `is_private` (bool), `is_minor` (bool, set from birthdate), `role` (user | admin), `banned_at`, `ban_reason`
- **Read:** anyone signed in sees the basics (username, display name, avatar, belt) unless blocked. Bio and posts follow `can_see_profile`. Minors' profiles are never shown in search or suggestions.
  - *Phase 0 (migration 0001):* you read only your own row (admin reads all).
  - *Phase 2 (0010):* `profiles` stays own-row-only; others are read through the `profile_cards` view (id, username, display name, avatar, belt, stripes, is_private, and bio only if `can_see_profile`). It hides blocked people (either direction), banned people (admin still sees them), and minors unless there's an accepted follow between you. It's a `security_barrier` view (0015). Search goes through `search_profiles(q)`, which never returns minors. Minors are always `is_private` (trigger).
- **Write:** you update your own row. You can't change `role`, `is_minor` or `banned_at` (only admin or server code can). This is enforced with column privileges: signed-in users may update only `username`, `display_name`, `bio`, `belt`, `stripes`, `is_private`.
- Rows are created automatically by a trigger when someone signs up (empty `username` until they finish setup).
- `username` must match `^[a-z0-9_]{3,20}$`. `belt` is white…black. `stripes` is 0–6.

### `profile_private` (sensitive fields, separate so they're never exposed by accident)
`user_id`, `birthdate`, `accepted_terms_at`
- **Read:** only yourself and admin. **Write:** nobody directly. `birthdate` is set once through the `set_birthdate(date)` function, which rejects under-16s and sets `profiles.is_minor` (under 18).

### `follows`
`follower_id`, `followee_id`, `status` (pending | accepted). Primary key: the pair.
- **Read:** the two people involved.
- **Insert:** you can only follow *as yourself*, and not if blocked. Following a private profile starts as `pending`. An adult can follow a minor only if they share an active gym, or the minor already follows them (`can_follow`).
- **Update:** only the followee can accept. **Delete:** either side.

### `blocks`
`blocker_id`, `blocked_id`
- **Read/write:** only the blocker. A trigger removes follows in both directions when a block is created.

---

## Schools

### `schools`
`name`, `slug`, `owner_id`, `description`, `logo_path`, `address`, `city`, `state`, `zip`, `lat`, `lng`, `phone`, `website`, `instagram`, `status` (pending | verified | rejected | suspended), `verification_notes`, `verified_at`, `verified_by`, `roster_visibility` (staff_only | members), `stripe_account_id` *(Phase 4, empty until then)*
- **Read:** everyone (even logged out) sees **verified** schools. Owners see their own pending/rejected school. Admin sees all.
- **Insert:** any signed-in adult can submit a school, which starts as `pending`.
- **Update:** staff can edit profile fields; once verified, name/address/pin are admin-only. Only admin can change `status`, `verified_*` or `stripe_account_id`, through `admin_set_school_status()`, which also writes `admin_actions`.
- **Columns:** signed-in users read the public columns + `roster_visibility`; `owner_id`/`verification_notes`/`verified_by` come from `school_private()` (owner/staff/admin). `admin_set_founding()` adds or cancels the manual School grant.
- Logged-out visitors get column grants on the public fields only (not `owner_id`, `verification_notes`, `verified_by`, `roster_visibility`, `stripe_account_id`).

### `school_members` (people *with accounts* who belong to a school)
`school_id`, `user_id`, `role` (member | coach | owner), `status` (requested | active | removed)
- **Read:** staff see all members of their school. Members see other *active adult* members only if `roster_visibility = members`. You always see your own row.
- **MatMap roster (0029):** `gym_roster(school)` lists a gym's active members (display name, @username, belt, owner flag) to that gym's active members and owners, whatever `roster_visibility` is. Banned people and anyone on either side of a block with the caller are left out (the owner always shows). Under-18 members are listed only to themselves (adults see adults); owners still see everyone through `school_people()`.
- **Insert:** a user can *request* to join (status `requested`, role `member`). Staff can add people.
- **Update:** staff approve or remove plain members. Only an owner can change roles (grant coach or owner). The school's original owner can't be demoted or removed (trigger). Banned users are never staff or members.
- *Phase 1:* names come from the `school_people(school)` function (username, display name, belt, role, status), since `profiles` is still own-row-only. Staff can't add people by username yet: members request to join and staff approve.

### `roster_entries` (the gym's actual student list, including kids with **no account**)
`school_id`, `display_name` (e.g., "Maya R."), `belt`, `stripes`, `is_minor`, `linked_user_id` (nullable), `guardian_name`, `guardian_email`, `guardian_phone`, `notes`, `active`
- **Read/write:** **staff of that school only** (plus admin read). Never public, never visible to other members.
- `belt` also allows kids' belts (grey, yellow, orange, green). A `linked_user_id` must be a member of the same school.
- Phase 4: this is who dues get billed for. The guardian is the payer for kids.

### `classes` (weekly schedule)
`school_id`, `title`, `day_of_week`, `start_time`, `end_time`, `kind` (gi | nogi | kids | comp | other), `instructor`, `active`
- **Read:** everyone, for verified schools. **Write:** that school's staff, and only if the school is verified *and* has School tier (or a founding-school grant).

### `open_mats`
`school_id`, `starts_at`, `ends_at`, `title`, `details`, `gi_nogi`, `drop_in_fee_cents`, `status` (scheduled | cancelled)
- **Read:** everyone, verified schools only. The map queries upcoming ones.
- **Write:** staff of a verified school with School tier.

---

## Social

### `posts`
`author_id`, `school_id` (set when posted *as* a school), `body`, `visibility` (public | followers | school), `like_count`, `comment_count` (trigger-maintained), `removed_at`, `removed_by`, `removed_reason`
- **Read:** not removed or deleted, not blocked, and: `public` → anyone signed in. `followers` → accepted followers. `school` → members of that school. Admin sees everything, including removed posts.
- **Insert:** as yourself, not banned, within daily limits (a trigger counts your posts today). Posting with `school_id` requires being staff of a verified school.
- **Update/Delete:** the author can edit the body or delete the post (hard delete; the app removes the files first). Admin sets `removed_*` (Phase 2c).
- A private person's `public` posts are still followers-only. `school` visibility needs `school_id`; school posts are `public` or `school`. Limit: 20 posts per 24 hours.
- **Minors:** posts by minors are forced to `followers` visibility by a trigger.

### `media`
`owner_id`, `post_id`, `kind` (image | video), `bucket`, `path`, `thumb_path`, `width`, `height`, `duration_s`, `bytes`, `status` (uploading | ready | failed)
- **Read:** same as its post. **Insert:** as yourself, onto your own post, with files in your own folder. A trigger enforces tier limits: Free videos ≤ 30 s and 3 videos/week. Member/School videos ≤ 60 s and 10/week. ≤ 50 MB. 1 video per post, or up to 4 images, never both. A video's poster (`thumb_path`) is optional (0018): the app always tries to make one, but a failed poster never blocks a post.

### `video_uploads` (0016)
`user_id`, `media_id`, `duration_s`, `bytes`, `created_at`
- The weekly video count. Written only by a trigger when a video is saved; users can read their own rows, never edit or delete them (so deleting a post doesn't refund a video).
- **Storage buckets:**
  - `media-public`: files for `public` posts. Uploads only into your own folder (`{user_id}/…`). Size and type limits are set on the bucket.
  - `media-private`: files for followers/school posts and anything by minors. Read only through **signed URLs** that expire after 1 hour.
  - `school-assets` (logos): staff write to their school's folder. Public read.
  - `ads`: admin write only. Public read.
  - When a post is removed, an edge function deletes its files.

### `comments`
`post_id`, `author_id`, `body`, `removed_at`, `deleted_at`
- **Read:** if you can read the post and aren't blocked by the commenter. **Insert:** if you can read the post, it's not blocked, and you're not banned. **Update/Delete:** the author. Admin can remove.

### `likes`
`post_id`, `user_id`. Primary key: the pair.
- **Read:** if you can read the post. **Insert/Delete:** only as yourself.

---

## Moderation

### `reports`
`reporter_id`, `target_type` (post | comment | profile | school), `target_id`, `reason` (spam | harassment | nudity | minor_safety | violence | other), `details`, `status` (open | actioned | dismissed), `reviewed_by`, `reviewed_at`, `action_taken`
- **Insert:** any signed-in user, as themselves; one per person per thing; 20 a day; the thing must exist. **Read:** your own reports, admin all. **Update:** only through admin functions (0020), which also close every open report on the same thing.
- Moderation functions: `admin_remove_post`, `admin_remove_comment`, `admin_clear_profile`, `admin_ban_user`, `admin_unban_user`, `admin_close_reports`. Banned users also can't read others' posts or profile cards (0021).

### `admin_actions` (audit log)
`admin_id`, `action` (remove_post | remove_comment | ban_user | unban_user | verify_school | reject_school | …), `target_type`, `target_id`, `note`
- **Read/insert:** admin only. Never updated or deleted.

---

## Money (designed now, mostly used in Phase 3–4)

### `subscriptions`
`user_id`, `tier` (member | school), `school_id` (for School tier), `status` (active | trialing | past_due | canceled), `source` (stripe | manual), `stripe_customer_id`, `stripe_subscription_id`, `current_period_end`
- **Read:** your own rows. Admin all. **Write:** **only server code** (Stripe webhook edge function) and admin (for `manual` grants such as founding schools or comped beta testers). Users can never write this table, which is why `has_tier()` can be trusted.

### Phase 4 tables (gym dues, via Stripe Connect)
- `membership_plans`: `school_id`, `name`, `price_cents`, `interval`, `stripe_price_id`, `active`. Staff of that school.
- `dues_subscriptions`: `school_id`, `roster_entry_id`, `plan_id`, `payer_email`, `stripe_customer_id`, `stripe_subscription_id`, `status`. Staff read. Server writes.
- `payments`: ledger of charges and refunds pulled from webhooks. Staff of that school read. Server writes.

### `ads` and `ad_stats_daily`
`ads`: `sponsor_name`, `image_path`, `link_url`, `headline`, `target_state`, `target_city`, `starts_at`, `ends_at`, `weight`, `active`
`ad_stats_daily`: `ad_id`, `day`, `impressions`, `clicks`
- **Read ads:** signed-in **free** users (not `has_tier('member')`), only active ones in their window; admin all. **Write:** admin. Stats are incremented through `ad_event(ad, 'impression'|'click')`, which ignores Member+ users, so users can't write rows directly. `link_url` must start with http(s). Images live in the public `ads` bucket (admin-only upload).

---

## Personal training (Member tier)

All of these are **owner-only**: you read and write only your own rows, and only while `has_tier('member')`. If a subscription lapses, the data is kept and stays readable/exportable, but new writes are blocked.

### `journal_entries`
`user_id`, `title`, `body`, `entry_date` (the day it happened, default today), `session_id` (nullable link to a training session), `legacy_id` (from `.bjjflow` import), `updated_at`

### `tags`
`user_id`, `name`, `kind` (technique | milestone), `flowchart_node_ref` (optional, links to a technique node). Unique per user + name.

### `journal_entry_tags`
`entry_id`, `tag_id`

### `training_sessions` (replaces calendar events)
`user_id`, `date`, `type` (training | competition), `status` (scheduled | attended | missed), `title`, `notes`, `school_id` (optional), `legacy_id`
- The progression heatmap = attended sessions per day. The timeline = tags from journal entries on those days.

### `flowcharts`
`user_id`, `title`, `data` (JSON: `{nodes, edges, groups}`, the same shape the app uses today), `updated_at`
- Stored as one JSON blob per chart. It matches the current code exactly and keeps import trivial.

### `imports`
`user_id`, `file_hash`, `counts` (JSON), `imported_at`
- Prevents importing the same `.bjjflow` file twice.

---

## Relationships at a glance

```
profiles ─┬─< follows >─ profiles        profiles ─< blocks >─ profiles
          ├─< posts ─┬─< media
          │          ├─< comments
          │          └─< likes
          ├─< school_members >─ schools ─┬─< roster_entries (kids, no account)
          │                              ├─< classes
          │                              ├─< open_mats
          │                              └─< membership_plans (P4)
          ├─< subscriptions
          ├─< reports / admin_actions
          └─< journal_entries >─< tags     training_sessions   flowcharts
```
