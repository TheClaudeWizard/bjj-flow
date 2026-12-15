# Phase 2 setup + iPhone tests (all from your phone)

Phase 2 ships in 3 parts. Each one: run its SQL, merge its PR, test.

| Part | What | SQL files |
|---|---|---|
| **2a** | Follows, blocks, private profiles, posts with photos, likes, comments, profile photos | `0009`–`0015` |
| **2b** | Video upload + playback | `0016`–`0017` |
| **2c** | Reports, admin moderation queue, ad slots | `0019`–`0022` |

We stay on the **Supabase free tier** for now: 1 GB of file storage, 5 GB of downloads a month, 50 MB max per file. Plenty for testing. The project pauses after a week with no activity (opening the app wakes it, after a minute). Upgrade to Pro before inviting real users.

---

## Part 2a

### Step 1. Run the 7 SQL files (in order, once each)

Same as Phase 1. For each file: open the raw link → press and hold → **Select All** → **Copy**. Supabase → ☰ → **SQL Editor** → **+** → press and hold → **Paste** → **Run**. If it warns about a "destructive operation", tap **Run this query**. You want **Success. No rows returned.**

| # | File | What it adds |
|---|---|---|
| 1 | [0009_follows_blocks.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0009_follows_blocks.sql) | Follow + block |
| 2 | [0010_profile_cards.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0010_profile_cards.sql) | Seeing other people's names/photos |
| 3 | [0011_posts.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0011_posts.sql) | Posts + who can read them |
| 4 | [0012_likes_comments.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0012_likes_comments.sql) | Likes + comments |
| 5 | [0013_media.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0013_media.sql) | Photos on posts |
| 6 | [0014_storage.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0014_storage.sql) | File buckets + upload rules |
| 7 | [0015_profile_cards_hardening.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0015_profile_cards_hardening.sql) | Locks down the people list; search never shows minors |

Already ran 0009–0014 before 0015 existed? Just run 0015 now. It's safe either way.

**If one errors:** stop and screenshot the red text. Don't re-run it.

**Checks:**
- ☰ → **Table Editor**: `follows`, `blocks`, `posts`, `likes`, `comments`, `media`, with no red **Unrestricted** tag. (`profile_cards` is a view and may show a "security definer" note. That's on purpose: it's how other people see only your safe columns.)
- ☰ → **Storage**: three buckets: `avatars`, `media-public` (public), `media-private` (private).

### Step 2. Put it live

Merge the PR (github.com/theclaudewizard/bjj-flow → **Pull requests** → the Phase 2a PR → **Merge pull request** → **Confirm merge**). Wait 2 minutes. Fully close the app and reopen it. **Account** should show **Version 0.2.0**, and there's a new **Feed** tab.

### Step 3. Test on the iPhone

Switch accounts with Account → **Sign out** → **Log in with a password instead**.

**Important:** you're admin, so *you* can see every post. Do the privacy checks with `test_owner` and `test_member`.

1. **(You)** Account → **Edit profile** → **Change photo** → pick one. It shows right away.
2. **(You)** Feed → **+ Post** → write something → **📷 Add photos** → pick 2 → Who can see this: **Everyone** → **Post**. It opens your post with both photos. Tap a photo: full screen. Tap again to close.
3. **(Member)** Feed → **Discover** → your post is there → tap **♡** (turns red, count goes up) → tap **💬** → add a comment.
4. **(Owner)** Account → Edit profile → tick **Private profile** → Save.
5. **(Member)** Feed → 🔍 → type `test_o` → open **test_owner** → it says private, no posts → **Request to follow** → button changes to **Requested**.
6. **(Owner)** Account → **Follow requests** (shows **1**) → **Accept**. Then Feed → + Post → a photo + text, **Followers only** → Post.
7. **(Member)** Feed → **Following** → the owner's followers-only post is there with its photo. ✅ followers see private posts.
8. **(You)** Open @test_owner (🔍): "This account is private". Because you're admin you'd still see the post if you open it directly, which is expected.
9. **(Member)** Open @test_owner → **⋯** → **Block**. → You land on Blocked accounts. Go to Feed: the owner's posts are gone. 🔍 `test_o` → nothing.
10. **(Owner)** 🔍 `test_m` → nothing. ✅ block hides you both. Then **(Member)** Account → **Blocked accounts** → **Unblock**. (The follow is gone; that's on purpose.)
11. **(Owner)** Open test_Gym → **Post as the gym** → **Gym members only** → Post. **(Member, who joined the gym)** Feed → Following → the gym post shows with 🏫 and "🏫 Members".
12. **(You)** On your post from step 2 → **⋯** → **Delete post** → gone. Supabase → Storage → `media-public` → your folder: the two photos (and their `_t` thumbnails) are gone.

Tell me what passes and what doesn't (screenshots of any red error box help a lot).

---

## Part 2b: video

**Rules** (enforced by the database, not just the app):

| | Free | Member / School |
|---|---|---|
| Max length | 30 s | 60 s |
| Videos per week | 3 | 10 |
| Max file size | 50 MB | 50 MB |

Plus: 1 video per post, and no mixing a video with photos. Deleting a post doesn't give a video back for the week. A gym owner with the founding School plan counts as Member.

**What the app does with a video:**
- It checks the length first.
- It re-encodes to **720p at about 1.5 Mbps** on the phone, using the browser's built-in video encoder. That's about 11 MB a minute.
- It grabs a **poster frame**.
- It uploads with a **progress bar**.
- In the feed you see the poster with ▶. **Nothing downloads until you tap it**, and nothing autoplays.

If the phone can't re-encode, it uploads the original, but only if it's under 50 MB.

### Step 1. Run 2 SQL files (in order, once each)

| # | File | What it adds |
|---|---|---|
| 1 | [0016_video_limits.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0016_video_limits.sql) | Per-plan video limits + weekly count |
| 2 | [0017_video_storage.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0017_video_storage.sql) | Buckets accept MP4/MOV up to 50 MB |

**Laptop shortcut (PowerShell):** this copies a file straight to your clipboard. Then in the Supabase SQL Editor: **+** → **Ctrl+V** → **Run**.

```powershell
$raw = "https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations"
(Invoke-WebRequest "$raw/0016_video_limits.sql" -UseBasicParsing).Content | Set-Clipboard
```
Run it, paste and run in Supabase, then do the same with `0017_video_storage.sql`.

**Check:** Supabase → **Storage** → `media-public` → **⋯** → **Edit bucket**. The file size limit is **50 MB**, and the allowed types include `video/mp4` and `video/quicktime`.

### Step 2. Put it live

Merge the Phase 2b PR → wait 2 minutes → fully close the app and reopen. Account → **Version 0.3.0**.

### Step 3. Test on the iPhone

Use real clips from your camera roll. Record a 15 s clip, a 45 s clip and a 55 s clip first.

1. **(test_member, Free)** Feed → **+ Post** → **🎬 Video** → pick the **15 s** clip. You'll see "Checking video…", then "Optimizing video… %" with a bar. The preview shows the length and a size line:
   - **"optimized to 720p"** means re-encoding works on the iPhone 11.
   - **"original file"** means it fell back. Tell me which one you got.
2. Tap **Post**. You see "Uploading video… %". The post opens with the poster, ▶ and the length. Tap it: it plays **inline with sound**. Scroll the feed: **nothing plays by itself**.
3. **(test_member)** Pick the **45 s** clip. You get "Videos can be up to 30 seconds on your plan", and nothing uploads.
4. **(test_member)** Post 2 more short videos (3 total). The 4th try says you've hit this week's limit, **before** uploading. Delete one of the posts and try again: still blocked. That's on purpose.
5. **(test_owner, founding School plan = Member)** Post the **55 s** clip. It works. The composer says "up to 60 s".
6. **(test_owner)** Post a video as **Followers only**. **(test_member, who follows them)** can play it. **(You, logged in as a non-follower)**: you're admin, so you'd see it anyway. Skip that one.
7. Delete a video post → Supabase → Storage → that user's folder: the `.mp4` (or `.mov`) and `_poster.jpg` are gone.
8. In Supabase → Storage, open a video file's details. A re-encoded 15 s clip should be roughly **3 MB**.

Tell me what passed. Screenshot any red error, and say whether you got "optimized to 720p" or "original file".

### 2b fix (v0.3.1): poster frame on iPhone

Uploading failed with "timed out waiting for seeked". The app now makes the preview image in up to 3 ways, and **never** lets it block the post:
1. It decodes a frame directly from the file (WebCodecs). No video player involved.
2. If that fails, it uses the phone's player: muted inline play → pause, then takes whatever frame is showing. It listens for several events, not just `seeked`.
3. If that fails too, it makes a plain dark preview with ▶. If even the preview upload fails, the post still goes through.

**SQL:** run [0018_video_poster_optional.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0018_video_poster_optional.sql) once. It lets a video save without a preview image; all other limits stay.
```powershell
$raw = "https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations"
(Invoke-WebRequest "$raw/0018_video_poster_optional.sql" -UseBasicParsing).Content | Set-Clipboard
```
Then Supabase → SQL Editor → **+** → **Ctrl+V** → **Run**. Merge the PR, fully close and reopen the app, and check that Account shows **Version 0.3.1**.

**Retest:** the 15 s clip in the **home-screen app** and in **Safari**. The line under the preview tells you what happened:
- "optimized to 720p" or "original file": whether re-encoding ran.
- "· plain preview image": only if both frame grabs failed.

---

## Part 2c: reports, moderation, ads

**What's new:**
- **Report** in the **⋯** menu on posts, comments and profiles, and "Report this gym" at the bottom of a gym page. Pick a reason and you're done. Whatever you reported disappears for you right away. Limits: 20 reports a day, one per thing.
- **Admin → Moderation queue:** one card per reported thing. **Child-safety reports are always at the top** (red border). Your options:
  - **Dismiss**
  - **Remove post**: its photo and video files are deleted first
  - **Remove comment**
  - **Clear bio + photo**
  - **Suspend gym**
  - **Ban / Unban**

  Every action goes in **Admin → Audit log**, which can't be edited.
- **Banned users** can't write anything, can't see other people's posts or profiles, and get signed out with the reason shown.
- **Admin → Ads:** upload house or sponsor ads (image, headline, link, dates, how often). An ad shows after about every 8 posts in the feed, **to free accounts only**. The database returns no ads at all to Member or School plans. Views and taps are counted per day.

Removing files: normally only the owner can delete their files. `0020` adds a storage rule that lets **only the admin** delete other people's post files and profile photos. That means no secret service key and no extra server code.

### Step 1. Run 4 SQL files (in order, once each)

| # | File | What it adds |
|---|---|---|
| 1 | [0019_reports.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0019_reports.sql) | Reports |
| 2 | [0020_moderation.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0020_moderation.sql) | Remove / ban / dismiss + admin file delete |
| 3 | [0021_banned_readers.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0021_banned_readers.sql) | Banned users can't read others either |
| 4 | [0022_ads.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0022_ads.sql) | Ads, daily stats, `ads` image bucket |

**PowerShell** (copies one file to the clipboard; change the file name for each):
```powershell
$raw = "https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations"
(Invoke-WebRequest "$raw/0019_reports.sql" -UseBasicParsing).Content | Set-Clipboard
```
Supabase → SQL Editor → **+** → **Ctrl+V** → **Run** → "Success". Then do `0020_moderation.sql`, `0021_banned_readers.sql` and `0022_ads.sql` the same way.

**Checks:**
- **Table Editor** shows `reports`, `ads` and `ad_stats_daily`, with no red **Unrestricted** tag.
- **Storage** has a new public bucket called `ads`.

### Step 2. Put it live
Merge the Phase 2c PR → wait 2 minutes → fully close the app and reopen it. Account → **Version 0.4.0**.

### Step 3. Test on the iPhone
Accounts: **you** (admin), **test_owner** (founding School plan = Member) and **test_member** (free).

1. **(You)** Account → Admin → **Ads** → fill in a sponsor, headline and link → **🖼 Image** → **Save ad**. It shows as **live**.
2. **(Anyone)** Make sure there are at least 9 public posts. Quick text posts are fine.
3. **(test_member, free)** Feed → **Discover**. After the 8th post there's a **Sponsored** card. Tap it and the link opens.
4. **(test_owner, Member via the School plan)** Feed → Discover: **no ads anywhere**. ✅ The plan check is in the database.
5. **(test_member)** Report:
   - one of the owner's posts (**⋯ → Report post → Spam**). You see "Thanks, we'll review it." and the post disappears for you.
   - another post as **"A child may be at risk"**
   - a comment (**⋯** next to it)
   - the owner's profile (**⋯** on their profile)
   - the gym ("Report this gym" at the bottom)
6. **(You)** Account → Admin → **Moderation queue** (shows a red count). The child-safety card is **first**, with a red border.
   - **Remove post** → type a reason → the post is gone for everyone. Check Supabase → Storage: its files are gone too.
   - **Remove comment** on the comment card.
   - **Clear bio + photo** on the profile card.
   - **Dismiss** on the gym card.
7. **(You)** On any card → **Ban @test_member** → type a reason.
8. **(test_member)** Reopen the app. You're signed out with "Your account has been suspended. Reason: …". Logging in again signs you straight back out.
9. **(You)** Queue → **Banned users** → **Unban**. test_member can log in again.
10. **(You)** Admin → **Audit log** lists every action above, and **Ads** shows views and taps for your ad.
