# Phase 0 setup: Supabase + GitHub Pages + iPhone test

About 20 minutes. Supabase's dashboard moves buttons around now and then. If a label doesn't match exactly, look for the closest one in the left sidebar.

**Status (2026-12-12): sections A–D done.** We use **one** Supabase project, `bjj-flow`, for everything (testing and real users). Custom email (SMTP) through Resend is on, and both templates use `{{ .Token }}`.

## A. Create the project

1. Go to **supabase.com** → **Start your project** → sign in with GitHub (easiest).
2. If it asks for an organization: name it anything (e.g. `BJJ Flow`), plan **Free** → **Create organization**.
3. **New project**:
   - **Name:** `bjj-flow` (the only project; it gets upgraded to Pro before real users arrive in Phase 2)
   - **Database password:** click **Generate a password** → **copy it into your password manager now**. You rarely need it, but you can't view it again.
   - **Region:** **East US (North Virginia)**
   - → **Create new project**. Wait 1–2 minutes while it sets up.

## B. Run the first migration (creates the tables + security rules)

1. Left sidebar → **SQL Editor** (the `>_` icon).
2. Click **+ New query** (or "New SQL snippet").
3. On your PC, open `C:\Users\craig\bjj-flow\supabase\migrations\0001_profiles.sql` in Notepad → **Ctrl+A**, **Ctrl+C** → paste it into the editor.
4. Click **Run** (or **Ctrl+Enter**). If a "destructive operation" warning pops up (it reacts to the word `revoke`), click **Run this query**.
5. You should see **Success. No rows returned.**
6. Check: left sidebar → **Table Editor**. You should see `profiles` and `profile_private`, with **no** red "RLS disabled" / "Unrestricted" tag on them.

Run each migration file only once. If something errors halfway, copy me the error text. Don't re-run it blindly.

## C. Auth settings

1. Left sidebar → **Authentication** → **Sign In / Providers** (older layout: **Providers**) → **Email**:
   - **Enable Email provider:** on
   - **Confirm email:** on
   - **Email OTP Length:** `6`
   - **Email OTP Expiration:** `3600` (1 hour) is fine
   - **Save**
   - Also make sure **Allow new users to sign up** is on (same page, top section).
2. **Authentication** → **URL Configuration**:
   - **Site URL:** `https://theclaudewizard.github.io/bjj-flow/`
   - **Redirect URLs** → **Add URL**: `https://theclaudewizard.github.io/bjj-flow/**` and `http://localhost:8000/**` → **Save**
3. **Custom SMTP first.** Supabase only lets you edit email templates once custom SMTP is on. We use **Resend**:
   - **resend.com** → sign up → add and verify your sending domain (or use their test sender while it's just you) → **API Keys** → **Create API key** → copy it.
   - Supabase → **Authentication** → **Emails** → **SMTP Settings** → **Enable custom SMTP**:
     - **Host:** `smtp.resend.com` · **Port:** `465` · **Username:** `resend` · **Password:** the Resend API key
     - **Sender email / name:** your verified address, `BJJ Flow`
     - **Save**
   - The Resend key lives only in Supabase's settings. It never goes in the repo or the app.
4. **Authentication** → **Emails** (older layout: **Email Templates**). Edit **two** templates: **Confirm signup** (sent to brand-new accounts) and **Magic Link** (sent to returning accounts). For each one:
   - **Subject:** `Your BJJ Flow code`
   - **Body:** delete everything and paste:
     ```html
     <h2>Your BJJ Flow code</h2>
     <p>Type this code in the app:</p>
     <p style="font-size:32px;font-weight:bold;letter-spacing:6px;">{{ .Token }}</p>
     <p>It expires in 1 hour. If you didn't ask for it, ignore this email.</p>
     ```
   - **Save**.

   This matters: without `{{ .Token }}` the email only has a link, and links open in Safari instead of the home-screen app.

## D. Copy the two public keys

1. Click the **Connect** button at the top of the dashboard, *or* go to **Project Settings** (gear icon) → **Data API**. Copy the **Project URL** (looks like `https://abcdxyz.supabase.co`).
2. **Project Settings** → **API Keys** → copy the **Publishable key** (starts with `sb_publishable_`). If you only see "anon public" under a "Legacy" tab, that works too.
3. **Do not** copy or share anything labelled **secret** or **service_role**.
4. Paste both into chat (they're meant to be public) and I'll put them in `js/config.js`. Or edit that file yourself: replace `PASTE_PROJECT_URL_HERE` and `PASTE_PUBLISHABLE_KEY_HERE`, and keep the quotes.

## E. Email limits

With Resend on, codes go to any address, so a second test account works. Two limits still apply:
- **Supabase's own auth rate limit:** **Authentication** → **Rate Limits** → "emails sent per hour". Raise it (e.g. to 30) if testing trips "too many codes."
- **Resend's free plan:** about 100 emails/day and 3,000/month. Plenty until real launch.

**One project = test data and real data live together.** Use obvious names for test accounts and test gyms (e.g. `test_…`) so they're easy to delete before inviting real users.

## F. Make sure GitHub Pages is on

github.com → your `bjj-flow` repo → **Settings** → **Pages** → **Source: Deploy from a branch**, **Branch: `main`**, folder **`/ (root)`** → **Save**. The site is `https://theclaudewizard.github.io/bjj-flow/`. After each push, give it 1–2 minutes to update.

## G. (Optional) Make yourself admin

After you've signed up in the app once: **SQL Editor** → new query → run (with your email):
```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'YOUR_EMAIL_HERE');
```
The Account tab will then show "· admin" under your profile. Nothing uses it until Phase 1.

## H. Test on the iPhone

1. iPhone **Safari** → `theclaudewizard.github.io/bjj-flow/`
2. **Share** button (square with an arrow) → scroll → **Add to Home Screen** → **Add**.
3. Open it from the home screen. It should open **full-screen** (no Safari address bar) with the gold hexagon icon.
4. **Notebook** tab: the old flowchart/journal/calendar works, with the "Press Save" banner on top.
5. **Account** tab → enter your email → **Send code** → switch to Mail → copy the 6-digit code (don't tap any link) → back to the app → paste → **Log in**.
6. Enter your date of birth → pick a username → **Save**. Your profile card appears.
7. **Swipe the app away completely** (swipe up from the bottom, then flick it away) → reopen → you should still be logged in.
8. **Edit profile** → change belt/bio → **Save** → it sticks after closing and reopening.
9. Bonus: turn on Airplane Mode and open the app. The shell and Notebook should still load. Account will error, which is expected offline.

## I. If the app ever looks out of date

The version number is at the bottom of the **Account** tab. Compare it with what Claude says it deployed.

1. **Fully close and reopen.** Swipe up from the bottom, flick BJJ Flow away, then open it again. Every launch checks GitHub for fresh files, so this fixes it 99% of the time. (Switching away and back doesn't count: iOS often just un-pauses the old page.)
2. **Account tab → "Reload app (get latest version)".** This wipes the app's cached files and reloads. You stay logged in. Unsaved Notebook changes are lost, so press Save first.
3. **Last resort:** long-press the home-screen icon → **Remove App** → **Delete from Home Screen**, then re-add it from Safari. This also logs you out.

Right after a push, give GitHub Pages 1–2 minutes to publish before checking.
