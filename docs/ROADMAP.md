# BJJ Flow: Roadmap

Each phase ends with something you install and test on your iPhone 11. Rough sizes assume part-time evenings with Claude doing the coding.

## Phase 0: Setup (≈1 week)

**Goal:** a real installable app that can log you in. Nothing else changes yet.

1. **Keep the old app safe:** copy today's `index.html` to `/classic/index.html` so it keeps working, and add the "Press Save" banner (OPEN_QUESTIONS #10).
2. **Create the Supabase project.** Exact clicks: [`SETUP_SUPABASE.md`](SETUP_SUPABASE.md). One project, `bjj-flow`, for everything (OPEN_QUESTIONS #12). ✅ Done.
3. **Auth settings:** turn on Email with **OTP code** (not magic link), set the Site URL to the GitHub Pages address, turn on **custom SMTP (Resend)**, which Supabase requires before templates can be edited, and edit both email templates to show `{{ .Token }}`. ✅ Done.
4. **New app shell:** `index.html` becomes a small shell with a bottom tab bar (**Notebook** | **Account**), plus `/js` modules, `manifest.webmanifest`, icons and `sw.js`. Still no build step. The Notebook tab shows the classic app in a frame, so the flowchart/journal/calendar work exactly as before. Splitting the flowchart code into modules waits until Phase 3, when it gets ported to save to the account anyway (no point doing it twice).
5. **First migration:** `0001_profiles.sql`: `profiles` + `profile_private` + `is_admin()` / `is_banned()` + `set_birthdate()` + RLS, run in the Supabase SQL Editor.
6. Sign up / log in / profile edit screens, plus the 16+ age gate. Avatar upload waits for the media pipeline (Phase 2).

**Test on iPhone:** Safari → Share → Add to Home Screen → opens full-screen with an icon → sign up with a code → close and reopen and still be logged in → edit your profile.

## Phase 1: Accounts + schools + verification + map/open mats (≈3–4 weeks)

**Status (2026-12-12):** built on branch `claude/gracious-dirac-v4vp6i`. Setup and test steps: [`PHASE1_SETUP.md`](PHASE1_SETUP.md). Migrations are split into small files: `0002_subscriptions` … `0008_classes_open_mats`.

0. Optional password login (OPEN_QUESTIONS #7). Resend is still in test mode (it only delivers to your own address), so test accounts are created in the Supabase dashboard with a password.
1. Migrations: `schools`, `school_members`, `roster_entries`, `classes`, `open_mats`, `admin_actions`, `subscriptions` (manual grants only for now).
2. Submit-a-school flow with address → pin (geocoded once, owner confirms by dragging).
3. **Admin view** (only visible and only usable by `role = admin`): pending schools → approve or reject.
4. School page, schedule editor, open-mat editor, join requests, staff-only roster with kid entries.
5. Map tab: MapLibre + OpenFreeMap, verified gyms, "open mats this week" filter.
6. Founding schools get a **manual School grant** (no billing yet).

**Test on iPhone:** submit a test gym from a second account → approve it from your admin view → it appears on the map → post an open mat → see it on the map from the first account → add a kid to the roster and confirm a regular member can't see it.

**Real-world milestone:** get 3–5 local gyms (Tahlequah/Tulsa area) onto the map as founding schools.

## Phase 2: Social feed + media + moderation + ads (≈4–5 weeks)

**Status:** split into 3 PRs: **2a** follows/blocks/private profiles/posts with photos/likes/comments (migrations 0009–0014), **2b** video (0016–0017: per-plan limits in the database, 720p re-encode in the browser via WebCodecs/mediabunny, poster, tap to play), **2c** reports + moderation queue + ad slots (0019–0022: admin deletes media files via an admin-only storage rule instead of an Edge Function; ads hidden from Member+ by the read rule). Staying on the free tier for now. Steps: [`PHASE2_SETUP.md`](PHASE2_SETUP.md).

1. Migrations: `follows`, `blocks`, `posts`, `media`, `comments`, `likes`, `reports`, `ads`, `ad_stats_daily`, plus storage buckets and policies.
2. Photo pipeline (resize + thumbnail in browser). Video pipeline (length check, WebCodecs re-encode when available, poster frame, size cap).
3. Feed (Following / Discover), post composer, likes, comments, school posts.
4. Report button everywhere. Admin moderation queue (dismiss/remove/ban). Media cleanup on removal.
5. Block list, private profiles, follow requests.
6. `ad-slot` component with house ads you upload from the admin view.
7. Upgrade the existing `bjj-flow` project to **Pro ($25)** here, before inviting real users (no pausing, real backups, room for media). Same project, so the URL and keys don't change. Delete `test_…` accounts and gyms before launch.

**Test on iPhone:** post a photo and a 25-second video from the camera roll → watch upload progress → see it in a second account's feed → report it → remove it from admin → confirm the file is gone → block the second account and confirm you both vanish for each other.

## Phase 3: Member paywall + journal/flowcharts/progression + import (≈3–4 weeks)

> Note: this phase needs **Stripe for Member subscriptions** (simple Stripe Billing). Phase 4 then adds School billing and Connect. The brief put all Stripe in Phase 4, but a paywall can't take payment without it.

1. Stripe account (test mode first) → product "Member $5/mo" → edge functions `create-checkout` and `stripe-webhook` → `subscriptions` updates → `has_tier()` gates Member tables.
2. Migrations: `journal_entries`, `tags`, `journal_entry_tags`, `training_sessions`, `flowcharts`, `imports`.
3. Port the flowchart and journal to auto-save to the account. Calendar → training log.
4. Progression: heatmap, weekly streaks, technique/milestone timeline linked to journal days.
5. `.bjjflow` import with preview and duplicate protection.
6. Ads switch off for Members. Account settings → "Manage subscription" (Stripe portal).

**Test on iPhone:** subscribe with Stripe's test card `4242 4242 4242 4242` → Member features unlock → import your `.bjjflow` file → tag "triangle" in a journal entry → see it on the timeline → cancel in the portal → features become read-only at period end.

## Phase 4: School billing + gym autopay (≈4–6 weeks)

1. School tier subscription through Stripe Billing. Founding schools get their locked price.
2. **Stripe Connect** (Express accounts): gym onboarding from the school dashboard.
3. `membership_plans`, `dues_subscriptions`, `payments`. Enroll roster entries, with guardians paying for kids.
4. Staff dashboard: paid / past due / cancelled, failed-payment flags.
5. Legal and tax check before going live with real money (terms, refund policy, platform fee disclosure).

**Test on iPhone:** in Stripe test mode, onboard a test gym → create a $150/mo plan → enroll a test member → see the payment land in the gym's test account and show "Paid" on the dashboard.

## Later (not scheduled)
Push notifications (iOS supports web push for home-screen apps), Apple/Google sign-in, an Expo native app on the same Supabase backend, DMs (deliberately left out of v1 for minor safety), an ad network once traffic qualifies, and moving media to Cloudflare R2 if bandwidth costs climb.
