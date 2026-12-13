# Phase 2 setup + iPhone tests (all from your phone)

Phase 2 ships in 3 parts. Each one: run its SQL, merge its PR, test.

| Part | What | SQL files |
|---|---|---|
| **2a** | Follows, blocks, private profiles, posts with photos, likes, comments, profile photos | `0009`–`0015` |
| 2b | Video upload + playback | (coming) |
| 2c | Reports, admin moderation queue, ad slots | (coming) |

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
