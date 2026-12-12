# BJJ Flow: Plan

## Summary

BJJ Flow goes from a personal training notebook to a community app that solves two problems:

1. **Schools don't connect.** Verified gyms get a page (posts, roster, schedule, open mats), and every user gets a map of verified gyms and upcoming open mats.
2. **Practitioners don't connect.** A photo/video feed for BJJ content.

It stays an installable web app (PWA) on GitHub Pages. Supabase supplies accounts, the database and media storage. Stripe comes in for subscriptions (Phase 3) and gym dues (Phase 4). Hosting stays under about $25/month until roughly 1,000+ active users. Video is the one thing that can break that budget, so it is capped and compressed from day one.

## What I found in the current app (worth knowing before we start)

- **Nothing saves automatically.** All data lives in memory. Demo data loads on every page open, and the only way to keep your work is the **Save** button, which downloads a `bjj-flowchart.bjjflow` file. So the "one-time import" for existing users means **uploading that `.bjjflow` file**. If someone never hit Save, their data is already gone.
- **It isn't installable as a real PWA yet.** There's no `manifest` and no service worker, so "Add to Home Screen" just makes a bookmark. Phase 0 fixes that.
- The calendar already tracks training sessions as `attended / missed / scheduled` and has a graph. That data is the starting point for the progression chart.

## Architecture

```
                 iPhone (Safari / Home Screen PWA)
                 ┌────────────────────────────────┐
                 │  index.html + /js modules      │
                 │  service worker (offline shell)│
                 │  supabase-js (public key only) │
                 └───────┬───────────────┬────────┘
     static files        │               │  HTTPS (user's login token)
   ┌─────────────────────▼──┐     ┌──────▼──────────────────────────────┐
   │ GitHub Pages           │     │ Supabase                            │
   │ (HTML/CSS/JS, icons)   │     │  • Auth (email code login)          │
   └────────────────────────┘     │  • Postgres + Row Level Security    │
                                  │  • Storage (photos, videos)         │
                                  │  • Edge Functions (secret keys live │
                                  │    ONLY here: Stripe, admin jobs)   │
                                  └──────┬─────────────────▲────────────┘
                                         │ create checkout │ webhook
                                  ┌──────▼─────────────────┴──┐
                                  │ Stripe (Phase 3+)         │
                                  │  Billing → Member/School  │
                                  │  Connect → gym dues (P4)  │
                                  └───────────────────────────┘
   Map tiles: MapLibre + OpenFreeMap (free, no key) ─ gyms only
   Future Expo app → talks to the same Supabase project, same rules
```

**The main security idea:** the app only ever holds Supabase's *public* key. What a user can read or write is decided **inside the database** by Row Level Security (RLS) rules. Hiding a button is only a convenience. The database refuses the request anyway. That also means a future Expo app gets the same protection for free.

## Stack choices, in plain English

| Choice | Why |
|---|---|
| **Stay a PWA** | Installs from Safari, no App Store review, and no 15–30% Apple cut on subscriptions. |
| **Supabase** | One service covers login, database, file storage and server functions. It's real Postgres, so the data isn't locked in. The free tier is fine for building. |
| **Split the single file into plain JS modules, still no build tool** | One 65 KB file is fine for three tabs, but the feed, map, schools, admin and auth would push it past 300 KB and make it painful to edit. Browsers natively support `<script type="module">` and `import`, so we split into small files and load `supabase-js` from a CDN. **No npm, no bundler, no build step.** GitHub Pages serves it exactly as it does now. We only add a build tool (Vite) later if it's clearly needed. |
| **Log in with an email code (6 digits), not a magic link** | On iPhone, a magic link opens in Safari, *not* in the home-screen app, so the login lands in the wrong place. Typing a code avoids that. A password can be an option too. Apple/Google sign-in comes later. |
| **MapLibre + OpenFreeMap tiles** | Free, no API key, commercial use allowed. Fallback: Leaflet + MapTiler's free tier. Only gyms go on the map, never users. |
| **Stripe Checkout + Customer Portal** | Stripe hosts the payment and "manage subscription" pages, so we never touch card data. A webhook tells our database who is paid. |
| **Stripe Connect (Phase 4)** | Lets gyms collect dues into *their own* bank accounts, with an optional platform fee for BJJ Flow. |
| **Supabase Edge Functions** | A safe place for secret keys (Stripe secret, Supabase service key). They never go in the frontend or the repo. |

## Repo structure (target)

```
/index.html              app shell
/manifest.webmanifest    makes it installable
/sw.js                   service worker (offline shell + caching)
/icons/
/css/app.css
/js/
  app.js                 tabs/router
  supabase.js            client setup (public URL + publishable key)
  auth.js
  ui/ad-slot.js          swappable ad component
  feed/  schools/  map/  journal/  flowchart/  progress/  admin/
/supabase/
  migrations/            numbered .sql files (tables + RLS), source of truth
  functions/             edge functions (stripe-webhook, create-checkout…)
/classic/index.html      the current app, kept working until Phase 3 import ships
/docs/
```

## Media budget rules (built in from day one)

- **Photos:** resized in the browser to a max of 1600 px (about 300–500 KB) plus a 480 px thumbnail before upload. Originals are never uploaded.
- **Video:** 30 s max (Free) or 60 s max (Member/School), with a 50 MB upload ceiling. We re-encode to 720p at about 1.5 Mbps in the browser when Safari supports it (WebCodecs). Otherwise we upload as-is only if it's under the cap. Every video gets a poster image.
- **Playback:** tap to play, no autoplay, `preload="none"`. This alone cuts video bandwidth by more than 80% compared with autoplaying feeds.
- **Per-tier upload limits** are enforced in the database (see DATA_MODEL.md), not just in the UI.
- Supabase's bucket settings enforce the max file size and allowed file types, as a second lock.

## Monthly cost estimate

Assumptions: 30% of users open the app on a given day. Each daily user loads about 40 feed images and plays about 3 videos (about 18 MB/day, roughly 0.55 GB/month). 10% of users post weekly. Supabase Pro is $25/mo and includes 100 GB storage, 250 GB egress and 100k monthly active users. Extra egress costs $0.09/GB uncached or $0.03/GB cached through their CDN.

| Users | Bandwidth/mo | Supabase | Other | **Total** |
|---|---|---|---|---|
| **100** | ~16 GB | Free tier while building. **Pro $25** once real users are on it (free projects pause after 1 week idle and only allow 5 GB egress) | Domain ~$1 | **$0 in beta → ~$26** |
| **1,000** | ~165 GB | Pro $25 (inside included quotas) | Domain ~$1 | **~$26–30** |
| **10,000** | ~1.6 TB | Pro $25 + ~1.4 TB overage ($40–125 depending on cache hits) + bigger database compute (+$5–50) | Domain ~$1 | **~$75–200** |

At 10k users, moving media to **Cloudflare R2** (no bandwidth fees) brings this to about **$35–60**. It's a contained change because all media paths go through one `media` table. By then even 3% paying Members would be about $1,500/mo, so the bill isn't the risk. Video autoplay would be.

Stripe fees (2.9% + 30¢ per charge) come out of revenue, not hosting. On a $5 subscription that's about 45¢.

## Ground rules

- RLS is on for **every** table. No table ships without its policies.
- No secret keys in the frontend or the git repo. Only the Supabase URL and *publishable/anon* key (meant to be public).
- Everything is reverse-chronological and simple in v1. No algorithmic feed.
- Each phase ends with something you can install and use on your iPhone 11.
