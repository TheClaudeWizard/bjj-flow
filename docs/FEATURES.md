# BJJ Flow: Features

Format: **user story**, then the acceptance criteria (how we know it works). Tier tags: **[All]** = Free and up, **[M]** = Member and up, **[S]** = School, **[Admin]** = you.

## 1. Accounts & profiles [All]

**1.1 Sign up / log in.** As a new user, I sign up with my email and a 6-digit code, so I can log in from the home-screen app without links bouncing me to Safari.
- Entering an email sends a code. Entering the code logs me in *inside the installed app*.
- I stay logged in across app restarts.
- Signup asks for a birthdate (once, right after the first login). Under **16** is blocked with a neutral message, and the device remembers the block. The database re-checks the age, so the block can't be skipped. 16–17 is marked as a minor.
- I must accept the Terms and community rules before posting.

**1.2 Profile.** As a user, I set a username, display name, photo, belt/stripes and bio.
- Usernames are unique: 3–20 characters, lowercase letters, numbers or `_`. The avatar is resized before upload (avatar ships with the media pipeline in Phase 2).
- I can switch my profile between **public** and **private**. Private means follow requests need my approval.
- Minor accounts are private by default and can't be found in search.

**1.3 Follow / block.** As a user, I follow people and block anyone.
- Following a private account sends a request. I can accept or decline requests.
- Blocking hides each of us from the other completely (profile, posts, comments) and removes follows both ways.
- I can view and undo my blocks in Settings.

**1.4 Delete my account.** As a user, I can delete my account and content.
- This removes my profile, posts, media files, comments and likes. School rosters keep only the gym's own entry, unlinked from me.

## 2. Schools, map & open mats

**2.1 Submit/claim a school [All → S].** As a gym owner, I submit my school with its address and proof (website, Instagram, phone), so I can get verified.
- The submission shows "Pending review" to me and is invisible to everyone else.
- I confirm the map pin by dragging it if the address lookup is off.

**2.2 Verify schools [Admin].** As the admin, I review pending schools and approve or reject them with a note.
- Approving sets the school to verified and puts it on the map. Every decision is written to the audit log.

**2.3 School page [All view / S edit].** As anyone, I view a verified school's page: about, schedule, upcoming open mats, posts, location and contact.
- Staff can edit all fields. The page works logged out (if we choose public read).

**2.4 Class schedule [S].** As school staff, I add recurring weekly classes (day, time, gi/no-gi/kids, instructor).
- The schedule displays by day on the school page. Edits show up immediately.

**2.5 Open mats [S].** As school staff, I post open mats with date/time, gi/no-gi, drop-in fee and details. I can cancel one.
- Upcoming open mats appear on the school page and the map. Cancelled ones show as cancelled, then disappear once past.

**2.6 Map [All].** As any user, I see verified gyms on a map, with a toggle for "Open mats in the next 7 days".
- Only verified schools appear. **No user locations, ever.**
- Tapping a pin shows the school name, next open mat, and a link to the page.
- "Near me" uses phone location only to centre the map. It is never saved or sent.

**2.7 Join a school [All].** As a practitioner, I request to join my gym. Staff approve me.
- Approved members see "school" posts and, if the school allows it, the adult member list.

**2.8 Roster [S].** As school staff, I keep a roster that includes kids without accounts (name, belt, guardian contact).
- The roster is visible to staff only. Kids need no account and have no profile.
- I can link a roster entry to a member's account if they have one.
- I can choose whether adult members can see each other (`staff only` or `members`).

**2.9 Post as the school [S].** As staff, I post to the feed as my school (announcements, promotions, events).
- The post shows the school name and logo. Visibility can be public or members-only.

## 3. Social feed

**3.1 Feed [All].** As a user, I scroll a feed with two tabs: **Following** (people and schools I follow, plus my schools) and **Discover** (recent public posts).
- Newest first. Loads 20 at a time as I scroll. Blocked users never appear.
- Videos show a poster image and play only when tapped.

**3.2 Create a post [All].** As a user, I post text with up to 4 photos or 1 video.
- Photos are resized on the phone. Video length is checked before upload (30 s Free / 60 s Member+).
- Upload shows progress. A failed upload can be retried and leaves no half-post behind.
- I pick visibility: public / followers / my school. Minors are limited to followers.
- Daily and weekly limits show a clear message when hit.

**3.3 Like & comment [All].** As a user, I like posts and comment.
- Like counts update right away. I can delete my own comments. The post author can delete comments on their post.

**3.4 Report [All].** As a user, I report a post, comment, profile or school, with a reason.
- Reporting takes 2 taps and confirms "Thanks, we'll review it." The reported content is hidden *for me* right away.

**3.5 Moderation queue [Admin].** As the admin, I see open reports newest first, with the content in context.
- Actions: dismiss, remove content (with reason), ban user (with reason), unban.
- Removing content deletes its media files. Banned users are logged out and blocked from all writes.
- Every action goes in the audit log. `minor_safety` reports are pinned to the top.

**3.6 Ads [Free only].** As a Free user, I see a sponsor card about every 8 posts.
- Members and up never see ad slots (checked against their tier, not a hidden setting).
- The ad slot is one component (`ui/ad-slot.js`) that can show a house ad today and an ad-network unit later without touching the feed code.
- Impressions and clicks are counted per ad per day.

## 4. Member features [M]

**4.1 Subscribe.** As a Free user, I upgrade to Member for $5/mo through Stripe Checkout and manage or cancel it through Stripe's portal.
- After paying, Member features unlock within seconds (webhook updates `subscriptions`).
- Cancelling keeps access until the period ends. My data is never deleted when I lapse. It becomes read-only.

**4.2 Journal.** As a Member, I write journal entries dated to the day they happened and tag techniques and milestones.
- Tags autocomplete from ones I've used. I can filter entries by tag.
- Entries sync across devices.

**4.3 Flowcharts.** As a Member, I build technique flowcharts that save automatically to my account.
- Edits auto-save (debounced). Multiple charts are allowed. Export to `.bjjflow` still works.

**4.4 Training log + progression chart.** As a Member, I log sessions (attended/missed/scheduled, competitions) and see my consistency.
- A heatmap shows training days over 3/6/12 months.
- Streaks are counted in **weeks** (trained at least N times this week), not days, because rest days are part of BJJ. I set N (default 2).
- A timeline shows tagged techniques and milestones on the days they happened. Tapping a day opens that day's journal entries.

**4.5 Import old data.** As an existing user, I upload my `.bjjflow` file once and everything moves into my account.
- Shows a preview ("12 journal entries, 3 flowchart groups, 40 sessions") before importing.
- Importing the same file twice does nothing the second time.
- The old app stays available at `/classic/` until import ships.

## 5. School billing (Phase 4) [S]

**5.1 School subscription.** As a gym owner, I pay the School tier through Stripe.
**5.2 Collect dues.** As a gym owner, I connect my Stripe account (Connect onboarding), create plans, and enroll roster entries so members/guardians pay by autopay.
- Money goes to the gym's account. BJJ Flow takes an optional small platform fee.
- Staff see who's paid, past due or cancelled. Failed payments are flagged.
