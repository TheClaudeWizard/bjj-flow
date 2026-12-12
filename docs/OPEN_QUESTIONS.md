# BJJ Flow: Open Questions

## Decisions (2026-12-12)

Craig said "go with your recommendations," so every recommendation below is now the plan:

| # | Decision |
|---|---|
| 1 | Minimum age **16** for v1. Under 18 = `is_minor` (private, followers-only, not searchable). Revisit 13+ before wide launch. |
| 2 | Founding schools free in beta → **$29/mo** → **$59–79/mo** once autopay ships. Founders locked at $29–39. |
| 3 | **Yes**, logged-out visitors see verified schools, school pages and open mats. Nothing else. |
| 4 | **Buy a domain.** Phase 0 runs on `theclaudewizard.github.io/bjj-flow` so nothing waits on it. When you buy one, we add a `CNAME` and change the Supabase Site URL (5 minutes). |
| 5 | House/sponsor ads only for v1 ($25–50/mo local sponsors). AdSense after domain + ~10k pageviews/mo. |
| 6 | Video: Free 30 s / 3 per week, Member+ 60 s / 10 per week, 50 MB cap, tap to play. |
| 7 | Email + 6-digit code in Phase 0. Optional password comes in Phase 1. Apple/Google later. |
| 8 | Free tier gets **1 flowchart + 10 journal entries**. |
| 9 | Adult member list **staff only** by default. Schools can switch it to members. Kids always staff only. |
| 10 | "Press Save" banner added to `/classic/index.html` in Phase 0. **Still need from Craig:** roughly how many people use the app besides you? |
| 11 | Simple Stripe subscriptions in **Phase 3**. Connect + gym autopay in Phase 4. |
| 12 | **Changed by Craig:** **one** Supabase project (`bjj-flow`) for everything, upgraded to Pro in Phase 2. Name test data `test_…` so it's easy to clear before launch. Migrations must be careful since there's no separate test database. `dev` branch for work in progress. |
| 13 | ToS / Privacy / community-rules drafts in Phase 2. Cheap legal review + LLC before Phase 4. |

---

Original questions and reasoning below, kept for reference.

**1. Minimum age for accounts?**
COPPA sets the federal floor at 13. Several states have added teen social-media rules (parental consent, feature limits) that keep changing in court.
**Rec:** **16+ for v1.** Kids and younger teens are covered by school rosters with no account. Revisit 13+ after a quick read of current Oklahoma/Texas rules, or a short consult with a lawyer, before any wide launch. If you'd rather go 13+ now, the minor protections in the data model (private by default, followers-only posts, not searchable, no DMs) are already designed in.

**2. School tier price and how to validate it?**
For reference, established gym software runs about **$49–75+/mo at entry level** (Kicksite from $49 for 0–25 students, Gymdesk from $75), and those products include billing.
**Rec:** **Free for 3–5 founding schools during the beta. Then $29/mo** while it's page + schedule + open mats + roster. **$59–79/mo once autopay ships**, with founders locked at $29–39 for life.
**Validation plan:** (1) In person, show the beta to 5–10 local owners. (2) Ask four questions: "too cheap to trust / a bargain / getting expensive / too expensive?" (3) The real test: ask them to *pre-commit* to the founding price starting when billing launches. 3+ yes = price is fine. Everyone says yes instantly = too low.

**3. Can logged-out visitors see the map, school pages and open mats?**
**Rec:** **Yes**, verified schools and open mats only (no posts, no rosters). It's the best growth hook: an owner can share their school link, and people find open mats without signing up first.

**4. Custom domain?**
GitHub Pages works on `theclaudewizard.github.io/bjj-flow`, but ad networks like AdSense need a domain you own, and a real domain looks trustworthy to gym owners. (The repo history shows you had a CNAME before.)
**Rec:** **Buy one now (~$12/yr)** and point GitHub Pages at it in Phase 0.

**5. Ad approach.**
**Rec:** **House/sponsor ads only for v1.** Sell local sponsor cards (gyms, comp promoters, gear shops) at a flat **$25–50/mo**. Apply to **Google AdSense** once you have the domain and about 10k+ monthly pageviews. Expect AdSense to pay little at small scale. Sponsors will likely earn more until then.

**6. Video limits OK?**
**Rec:** Free: 30 s, 3 videos/week. Member/School: 60 s, 10/week. Max 50 MB per upload. Tap to play, no autoplay. These numbers keep 1,000 users inside the $25 plan.

**7. Login method.**
**Rec:** **Email + 6-digit code** for v1 (magic links break in the home-screen app), with an optional password. Add Sign in with Apple and Google later.

**8. Free tier: journal/flowcharts fully locked, or a small free taste?**
**Rec:** Give Free users **one flowchart and 10 journal entries**, read/write. People subscribe to things they've already started using. A hard wall converts worse.

**9. Who can see a school's adult member list?**
**Rec:** Default **staff only**, with schools allowed to switch to "members can see adult members". Kids' roster entries are always staff-only.

**10. Existing users.**
The current app doesn't save automatically. Data only survives if someone pressed **Save** and kept the `.bjjflow` file.
**Rec:** Add a banner to the current app *now* (tiny change, separate from this plan) saying "Press Save to keep your data. Accounts are coming." How many people besides you use it today?

**11. Stripe timing.**
The brief puts Stripe in Phase 4, but the Member paywall (Phase 3) needs payments.
**Rec:** **Simple Stripe subscriptions in Phase 3** for Member. Connect and gym autopay stay in Phase 4.

**12. Staging vs. production.**
**Rec:** For now, **two Supabase projects**: a free one for building and testing, and Pro for real users from Phase 2. One GitHub Pages site, and a `dev` branch for work-in-progress. Add a separate staging site later only if testing on live gets risky.

**13. Business basics before real money (Phase 3).**
Terms of Service, Privacy Policy and community rules are needed before launch. You should probably also have an LLC before taking subscription and gym money.
**Rec:** Generate first drafts in Phase 2 and get a cheap legal review before Phase 4. I'm not a lawyer, so treat my drafts as starting points.
