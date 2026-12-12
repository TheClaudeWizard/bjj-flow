# Phase 1 setup + iPhone test (all from your phone)

About 30–40 minutes. Everything here works in iPhone Safari. You don't need the PC.

## Step 1. Run the 7 SQL files in Supabase (in order)

Files `0002` to `0008` in `supabase/migrations/`. Each one is short. Do them **in order**, **once each**.

For each file:

1. **Copy it.** In Safari, open the raw file link below → press and hold on the text → **Select All** → **Copy**.
2. **Paste it.** In another Safari tab: **supabase.com/dashboard** → project **bjj-flow** → ☰ menu (top left) → **SQL Editor** → **+** (new query). Tap in the editor → press and hold → **Paste**.
3. Tap **Run**. If it warns about a "destructive operation" (it reacts to the word `revoke`), tap **Run this query**.
4. You should see **Success. No rows returned.** Then go to the next file.

Raw links (branch `claude/gracious-dirac-v4vp6i`):

| # | File | What it adds |
|---|---|---|
| 1 | [0002_subscriptions.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0002_subscriptions.sql) | Plans (manual grants only for now) |
| 2 | [0003_schools.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0003_schools.sql) | Gyms |
| 3 | [0004_school_members.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0004_school_members.sql) | Who belongs to which gym |
| 4 | [0005_admin.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0005_admin.sql) | Audit log + approve/reject |
| 5 | [0006_school_people.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0006_school_people.sql) | Member names for staff |
| 6 | [0007_roster.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0007_roster.sql) | Staff-only roster (kids) |
| 7 | [0008_classes_open_mats.sql](https://raw.githubusercontent.com/theclaudewizard/bjj-flow/claude/gracious-dirac-v4vp6i/supabase/migrations/0008_classes_open_mats.sql) | Schedule + open mats |

(After the branch is merged, the same files are on `main`.)

**If one errors:** stop, screenshot the red error text and send it to Claude. Don't re-run it.

**Check:** ☰ → **Table Editor**. You should see `schools`, `school_members`, `roster_entries`, `classes`, `open_mats`, `admin_actions`, `subscriptions`, none with a red **Unrestricted** tag.

## Step 2. Make sure you're admin

Open the app → **Account**. At the bottom it should say "Signed in as … · admin". If it doesn't, run this in the SQL Editor (your email in the quotes):

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'YOUR_EMAIL');
```

## Step 3. Make two test accounts (no email needed)

Resend only delivers to your own address right now, so test accounts get a **password** instead of a code.

Supabase → ☰ → **Authentication** → **Users** → **Add user** → **Create new user**:

| Email | Password | Auto Confirm User |
|---|---|---|
| `yourgmail+owner@gmail.com` | pick one | ✅ on |
| `yourgmail+member@gmail.com` | pick one | ✅ on |

(Use your real Gmail name before the `+`. Gmail ignores the `+…` part, so nothing gets lost if an email ever does go out.)

## Step 4. Put the new app live

Merge the branch into `main` (Safari → github.com/theclaudewizard/bjj-flow → **Compare & pull request** → **Create pull request** → **Merge pull request** → **Confirm merge**). Wait 2 minutes.

Then **fully close** the app (swipe up, flick it away) and reopen. **Account** should show **Version 0.1.0**, and there's a new **Map** tab.

## Step 5. Test on the iPhone

Switch accounts with **Sign out** → **Log in with a password instead**.

1. **(You)** Account → **Password (optional)** → set one. Sign out, log back in with it. ✅ password login works.
2. **(Owner)** Log in as `+owner`. Date of birth → username `test_owner` → Save.
3. **(Owner)** Map → **+ Add your gym** → name `test_Gym`, a real local address → **Find on map** → drag the pin onto the building → **Submit for review**. You see **Pending review**.
4. **(Owner)** Map tab: the gym is **not** on the map yet. ✅
5. **(You)** Log in as yourself → Account → **Review gyms** → leave **Founding gym** ticked → **Approve**.
6. **(You)** Map → the gym's pin is there. Tap it → **View gym**. ✅
7. **(Owner)** Account → My gyms → `test_Gym` → **Open mats** → post one for tomorrow. **Class schedule** → add a class. **Roster** → add `Maya R.`, tick **Kid**, add a guardian name.
8. **(Member)** Log in as `+member` → set up as `test_member` → Map → tap **Open mats this week** → the pin is green → **View gym** → you see the open mat and class → **Request to join**.
9. **(Owner)** Gym → **Members & join requests** → **Approve** `test_member`.
10. **(Member)** Reopen the gym page. It says "You're a member here". There's **no** Staff tools and **no** Roster. ✅ kid hidden from regular members.
11. **Logged out:** sign out → Map still shows the gym and its open mat. ✅

**Note:** you're admin, so *you* can see every roster. That's why step 10 uses the member account.

## Cleanup before real users (Phase 2)

Delete the `test_…` gyms and the `+owner` / `+member` users (Authentication → Users → ⋯ → Delete user). Deleting a user also deletes their gym.
