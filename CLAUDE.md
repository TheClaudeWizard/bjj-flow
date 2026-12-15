# BJJ Flow — Claude Code context

Read `/docs` before doing anything: PLAN.md, DATA_MODEL.md, FEATURES.md, ROADMAP.md, OPEN_QUESTIONS.md. They are the approved plan (pending Craig's answers to OPEN_QUESTIONS.md).

## About the owner
- Craig is newer to backend work. Explain decisions in plain language and give exact clicks and commands (Windows / PowerShell).
- His laptop runs **Windows PowerShell 5.1**: always add `-UseBasicParsing` to `Invoke-WebRequest` (without it, 5.1 shows a "Script Execution Risk" prompt).
- He tests on an iPhone 11 in Safari. Every phase must end in something he can install and test there.
- Keep it direct and informal. Skip the lectures.

## Hard rules
- Work one roadmap phase at a time. Stop at the end of each phase for him to test and approve.
- No frameworks, no build step. Use plain ES modules (`<script type="module">`) and load supabase-js from a CDN. Ask before adding a build tool.
- Turn on Row Level Security for every table, with policies, in the same migration that creates it.
- Never put secret keys in the frontend or the repo. Only the Supabase URL and the publishable/anon key go in the app. Stripe and service keys live in Edge Function secrets.
- Migrations are numbered `.sql` files in `/supabase/migrations/`. They are the source of truth.
- Log in with email OTP codes, not magic links (magic links break in the iOS home-screen PWA).
- Keep the current app working at `/classic/index.html` until the Phase 3 `.bjjflow` import ships.
- Media: resize photos in the browser, cap video length and size per tier, tap to play, no autoplay.

## Current app facts
- Phases 0 and 1 are live on `main` and tested on the iPhone. Phase 2 ships as 3 PRs (2a social + photos, 2b video, 2c reports/moderation/ads). 2a (0009–0015) is live and tested. 2b video (0016–0018) is live and tested (re-encode to 720p works on the iPhone 11). 2c reports/moderation/ads (0019–0022, v0.4.0) is built. Steps in `docs/PHASE2_SETUP.md`. Stay on the Supabase **free tier** until Craig says otherwise (1 GB storage, 5 GB egress, 50 MB/file).
- `index.html` is the app shell (bottom tabs: Feed | Map | Notebook | Account) + a `#/…` hash router for full-screen views (`js/app.js`). Modules: `auth.js` (Account tab, code + optional password login), `state.js` (current user/profile cache), `ui.js` (helpers), `geo.js` (MapLibre loader, Nominatim lookup, pin picker), `map.js`, `schools.js` (submit/gym page/edit), `staff.js` (schedule, open mats, members, roster), `admin.js`, `media.js` (photo resize/upload/URLs), `posts.js` (load + draw post cards, likes, delete, block), `feed.js` (Feed tab), `compose.js`, `social.js` (profile, post+comments, search, follow requests, blocked), `report.js` (Report sheet; hides what you reported), `ad-slot.js` (the one ad component; feed inserts one every 8 posts), `moderation.js` (admin queue, ads manager, audit log), `video.js` (length from file metadata via mediabunny 1.66.7 from jsdelivr (lazy-loaded), else the player; poster: WebCodecs frame → player play/pause grab → generated placeholder, never throws; 720p re-encode; XHR upload with progress; playback links). Supabase keys are in `js/config.js`.
- Map: MapLibre GL 6.22.0 from jsdelivr (ESM, lazy-loaded) + OpenFreeMap `liberty` style. Address → pin uses OpenStreetMap Nominatim, once per "Find on map" tap.
- Logged-out visitors can only read the public `schools` columns (column grants), so query with `PUBLIC_COLS` from `schools.js`, never `select('*')`, when the user may be logged out.
- `profiles` is still own-row-only. Other people are read through the `profile_cards` view (safe columns; hides blocked, banned, and minors you don't follow each other with). Staff see member names through the `school_people()` RPC. Blocked names come from `my_blocks()`. Find people uses `search_profiles(q)` (0015), which also drops every minor. `profile_cards` is `security_barrier`.
- Photos: resized in the browser to 1600px + 480px thumb (JPEG). Public posts by public profiles go to the `media-public` bucket; everything else to `media-private` (1-hour signed URLs). Files live in `<user id>/…`. Posts are hard-deleted: the app removes the files first, then the post.
- Video: limits live in `video_quota()` + the `media_limits()` trigger (0016): Free 30 s / 3 a week, Member+ 60 s / 10 a week, 50 MB, 1 video per post, no mixing with photos. Weekly count is the `video_uploads` log (users can't edit it). Poster (`thumb_path`) is optional since 0018; the feed shows a dark box with ▶ when missing. Duration is reported by the app; the 50 MB cap is also enforced by the bucket. Feed shows a poster + ▶; the video URL is only fetched (and signed, if private) on tap; `preload="none"`, no autoplay.
- Moderation (0020): admin-only functions close reports and write `admin_actions`. Removing a post: the admin view deletes its files first (admin-only storage delete rule), then `admin_remove_post()`. Banned users: every write rule checks `is_banned()`, 0021 hides others' posts/profiles from them, and the app signs them out with the reason. Ads (0022): the `ads` read rule returns nothing to Member+ (`has_tier`), counted via `ad_event()`.
- Resend is in test mode: emails only reach Craig's own address. Test accounts are made in Supabase (Authentication → Users → Add user, Auto Confirm) and log in with a password.
- `classic/index.html` is the old single-file app (canvas flowchart, journal, calendar). It's shown in the Notebook tab in an iframe. It is copied from branch `claude/load-bjj-index-file-bxv93` (the iPhone-redesigned version that was live on Pages), NOT from old `main`. All state is in memory and seeded with demo data on load.
- Save and load in the classic app work only through a downloaded `bjj-flowchart.bjjflow` JSON file: `{version:3, nodes, edges, groups, journal, calEvents, idSeq}`.
- Service worker is network-first with `cache: 'no-cache'`, so deploys show up on the next launch. Bump `APP_VERSION` in `js/app.js` every deploy. Bump `CACHE` in `sw.js` only when the SHELL file list changes.
- OPEN_QUESTIONS are decided (recommendations accepted). Still unanswered: #10, how many people use the app besides Craig.

## End of each session
Add a short note to the Obsidian vault file `Claude Improvement Journal.md`. Record what was done and what Craig's questions showed about his knowledge level.
