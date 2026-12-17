// Profile tab: email-code sign-in → birthdate (16+) + agree to Terms → @username (set once) +
// display name → profile (display name, belt, my gyms). Students and owners.
import { supabase } from '../../js/supabase.js';
import { esc, setMsg, busy, friendlyError, ageFrom, options, cap, BELTS, toast } from '../../js/ui.js';
import { session, refresh, isReady, activeGyms, ownedGyms } from './session.js';
import { get, remove } from './store.js';

const MIN_AGE = 16;
const OWNER_MIN_AGE = 18;
let root;
let pendingEmail = '';
let codeSent = false;
let notice = '';   // shown above the sign-in form after we sign someone out

export async function showProfile(el) {
  root = el;
  let s;
  try { s = await session(); } catch (e) {
    root.innerHTML = `<div class="banner err">Couldn't load your account: ${esc(friendlyError(e))}</div>
      <button class="btn ghost" id="retry">Try again</button>`;
    root.querySelector('#retry').onclick = () => refresh();
    return;
  }
  if (root !== el) return;
  if (!s.user) return codeSent ? codeStep() : emailStep();
  codeSent = false;
  if (!s.profile) {
    root.innerHTML = '<div class="banner err">Couldn\'t find your profile.</div><button class="btn ghost" id="out">Sign out</button>';
    root.querySelector('#out').onclick = signOut;
    return;
  }
  if (s.profile.banned_at) {
    const reason = s.profile.ban_reason;
    notice = `<div class="banner err"><b>This account has been suspended.</b>${reason ? ` Reason: ${esc(reason)}` : ''}</div>`;
    await supabase.auth.signOut();
    return;
  }
  if (!s.birthdate) return birthdateStep();
  if (!s.profile.username) return usernameStep(s);
  // Came here from a gym's "Request to join": take them back to it.
  // (Only if they asked within the last 30 minutes.)
  const back = get('join-after');
  if (back) {
    remove('join-after');
    if (back.id && Date.now() - back.at < 30 * 60e3) { location.hash = `#/gym/${back.id}`; return; }
  }
  profileHome(s);
}

// ── Sign in ─────────────────────────────────────────────────
function emailStep() {
  root.innerHTML = `${notice}<h1>Sign in</h1>
    <p class="sub">Enter your email and we'll send you a code. New here? Same thing, it creates your account.</p>
    <form id="f">
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off"
             spellcheck="false" required value="${esc(pendingEmail)}">
      <button class="btn" type="submit">Send code</button>
      <div class="msg"></div>
    </form>
    <p class="small">Just looking for a gym? You don't need an account. Use the Map.</p>`;
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = root.querySelector('.btn');
    const email = root.querySelector('#email').value.trim().toLowerCase();
    busy(btn, true, 'Sending…');
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    busy(btn, false, 'Send code');
    if (error) return setMsg(root, friendlyError(error));
    pendingEmail = email;
    codeSent = true;
    notice = '';
    codeStep();
  };
}

function codeStep() {
  root.innerHTML = `<h1>Check your email</h1>
    <p class="sub">We sent a code to <b>${esc(pendingEmail)}</b>. Type it below. Don't tap any link in the email.</p>
    <form id="f">
      <label for="code">Code</label>
      <input id="code" class="code" type="text" inputmode="numeric" autocomplete="one-time-code"
             pattern="[0-9]{6,10}" maxlength="10" required>
      <button class="btn" type="submit">Sign in</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="back">Use a different email</button>`;
  root.querySelector('#code').focus();
  root.querySelector('#back').onclick = () => { codeSent = false; emailStep(); };
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Checking…');
    const { error } = await supabase.auth.verifyOtp({
      email: pendingEmail, token: root.querySelector('#code').value.trim(), type: 'email',
    });
    busy(btn, false, 'Sign in');
    if (error) return setMsg(root, "That code didn't work. It may have expired. Go back and send a new one.");
    codeSent = false;
    // SIGNED_IN refreshes the session and redraws this tab.
  };
}

// ── First-time setup ────────────────────────────────────────
function birthdateStep() {
  root.innerHTML = `<h1>One quick thing</h1>
    <p class="sub">What's your date of birth? It's kept private and only used to check eligibility.</p>
    <form id="f">
      <label for="dob">Date of birth</label>
      <input id="dob" type="date" required max="${localToday()}">
      <label class="mm-agree"><input id="agree" type="checkbox" required>
        <span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and
        <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a></span></label>
      <button class="btn" type="submit" disabled>Continue</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="out">Sign out</button>`;
  root.querySelector('#out').onclick = signOut;
  // New accounts only: everyone who already has a birthdate skips this step.
  const agree = root.querySelector('#agree');
  const go = root.querySelector('.btn');
  agree.onchange = () => { go.disabled = !agree.checked; };
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    if (!agree.checked) return setMsg(root, 'Tick the box to agree to the Terms and Privacy Policy.');
    const dob = root.querySelector('#dob').value;
    if (!dob) return setMsg(root, 'Pick a date.');
    if (ageFrom(dob) < MIN_AGE) {
      // Not saved: the birthdate can only be set once.
      notice = `<div class="banner">Sorry, MatMap accounts are for ages ${MIN_AGE} and up. You can still use the map without an account.</div>`;
      await supabase.auth.signOut();
      return;
    }
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.rpc('set_birthdate', { p_birthdate: dob });
    busy(btn, false, 'Continue');
    if (error) return setMsg(root, friendlyError(error));
    refresh();
  };
}

function usernameStep(s) {
  root.innerHTML = `<h1>Pick your name</h1>
    <p class="sub">Your @username is how gyms find you. You set it once.</p>
    <form id="f">
      <label for="display_name">Your name</label>
      <input id="display_name" required maxlength="50" autocomplete="name" value="${esc(s.profile.display_name)}">
      <label for="username">@username</label>
      <input id="username" required minlength="3" maxlength="20" autocapitalize="off" autocorrect="off"
             spellcheck="false" pattern="[a-z0-9_]{3,20}" placeholder="lowercase, numbers, _">
      <p class="small left">3–20 characters: lowercase letters, numbers and _. This can't be changed later.</p>
      <button class="btn" type="submit">Continue</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="out">Sign out</button>`;
  root.querySelector('#out').onclick = signOut;
  const u = root.querySelector('#username');
  u.oninput = () => { u.value = u.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); };
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const username = u.value.trim();
    const display_name = root.querySelector('#display_name').value.trim();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return setMsg(root, 'Use 3–20 lowercase letters, numbers or _.');
    if (!display_name) return setMsg(root, 'Add your name.');
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.from('profiles').update({ username, display_name }).eq('id', s.user.id);
    busy(btn, false, 'Continue');
    if (error) return setMsg(root, error.code === '23505' ? 'That @username is taken. Try another.' : friendlyError(error));
    refresh();
  };
}

// ── Profile ─────────────────────────────────────────────────
function profileHome(s) {
  const p = s.profile;
  const mine = activeGyms(s);
  // A belt set by a gym is locked (the database enforces it).
  const lockGym = p.belt_set_by === 'gym' && p.belt_set_school
    ? ((s.gyms || []).find((r) => r.school_id === p.belt_set_school)?.school || { name: s.beltGymName || 'your gym' }) : null;
  const pending = (s.gyms || []).filter((r) => r.status === 'requested');
  const owns = ownedGyms(s);
  const adult = s.birthdate && ageFrom(s.birthdate) >= OWNER_MIN_AGE && !p.is_minor;

  root.innerHTML = `
    <form id="f" class="card mm-profile">
      <div class="name">${esc(p.display_name || p.username)}</div>
      <div class="handle">@${esc(p.username)}</div>
      <label for="display_name">Display name</label>
      <input id="display_name" required maxlength="50" value="${esc(p.display_name)}">
      ${lockGym ? `<label>Belt</label>
        <div class="mm-belt"><span class="belt ${esc(p.belt)}">${esc(cap(p.belt))}${p.stripes ? ` · ${p.stripes} stripe${p.stripes > 1 ? 's' : ''}` : ''}</span>
        <span class="small left">Set by ${esc(lockGym.name)}</span></div>`
        : `<div class="row">
        <div><label for="belt">Belt</label><select id="belt">${options(BELTS, p.belt)}</select></div>
        <div><label for="stripes">Stripes</label><select id="stripes">${options([0, 1, 2, 3, 4, 5, 6], p.stripes, String)}</select></div>
      </div>`}
      <button class="btn" type="submit">Save</button>
      <div class="msg"></div>
    </form>

    <h2>My gyms</h2>
    ${mine.length || pending.length ? `<div class="menu">
      ${mine.map((r) => `<a href="${r.role === 'owner' ? `#/school/${r.school_id}` : `#/gym/${r.school_id}`}">
        ${esc(r.school.name)} <span class="pill ${r.role === 'owner' ? 'gold' : 'green'}">${r.role === 'owner' ? (r.school.status === 'verified' ? 'Owner' : 'Pending review') : 'Member'}</span></a>`).join('')}
      ${pending.map((r) => `<a href="#/gym/${r.school_id}">${esc(r.school.name)} <span class="pill">Requested</span></a>`).join('')}
    </div>` : '<p class="sub">Not in a gym yet. Find yours on the Map and tap "Request to join".</p>'}

    ${owns.length ? '' : adult ? `<h2>Own a gym?</h2>
      <div class="menu"><a href="#/list-gym">List your gym on MatMap</a></div>` : ''}

    <p class="small">Signed in as ${esc(s.user.email)}</p>
    <button class="btn ghost" id="out">Sign out</button>`;

  root.querySelector('#out').onclick = signOut;
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const row = { display_name: root.querySelector('#display_name').value.trim() };
    if (!row.display_name) return setMsg(root, 'Add your name.');
    if (!lockGym) {
      row.belt = root.querySelector('#belt').value;
      row.stripes = Number(root.querySelector('#stripes').value);
    }
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.from('profiles').update(row).eq('id', s.user.id);
    busy(btn, false, 'Save');
    if (error) return setMsg(root, friendlyError(error));
    toast('Saved');
    refresh();
  };
}

async function signOut() {
  remove('join-after');
  await supabase.auth.signOut();
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
