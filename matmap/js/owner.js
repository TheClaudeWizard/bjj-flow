// Gym owners: email-code sign-in → birthdate → list your gym → wait for
// approval → edit gym info, weekly classes, open mats. Nothing else.
// The database enforces the rules (adult owners, locked fields, who can edit).
import { supabase } from '../../js/supabase.js';
import { clearMe } from '../../js/state.js';
import { schoolForm, wireForm, mySchools } from '../../js/gym-form.js';
import { esc, setMsg, busy, friendlyError, ageFrom } from '../../js/ui.js';
import { refreshOwner } from './owner-state.js';
import { shareGym, gymShareUrl } from './listing.js';

const OWNER_MIN_AGE = 18;
let pendingEmail = '';

// ── #/owner (also #/school/:id, where the edit screen returns to) ──
export async function ownerView(root, _params, ctx) {
  ctx.title('Gym owner');
  const { data: { session } } = await supabase.auth.getSession();
  if (!ctx.alive()) return;
  if (!session) return emailStep(root, ctx);

  const uid = session.user.id;
  const [{ data: profile, error: e1 }, { data: priv, error: e2 }] = await Promise.all([
    supabase.from('profiles').select('id,username,is_minor,banned_at,ban_reason').eq('id', uid).maybeSingle(),
    supabase.from('profile_private').select('birthdate').eq('user_id', uid).maybeSingle(),
  ]);
  if (!ctx.alive()) return;
  if (e1 || e2 || !profile) {
    root.innerHTML = `<div class="banner err">Couldn't load your account: ${esc(friendlyError(e1 || e2 || 'No profile found.'))}</div>
      <button class="btn ghost" id="out">Sign out</button>`;
    root.querySelector('#out').onclick = () => signOut(ctx);
    return;
  }
  if (profile.banned_at) {
    await supabase.auth.signOut();
    clearMe();
    root.innerHTML = `<div class="banner err"><b>This account has been suspended.</b>${profile.ban_reason ? ` Reason: ${esc(profile.ban_reason)}` : ''}</div>`;
    return;
  }
  if (!priv?.birthdate) return birthdateStep(root, ctx);
  if (profile.is_minor) {
    root.innerHTML = `<p class="sub">Gym listings on MatMap are for owners 18 or older.</p>
      <button class="btn ghost" id="out">Sign out</button>`;
    root.querySelector('#out').onclick = () => signOut(ctx);
    return;
  }
  if (!profile.username) {
    const { error } = await ensureUsername(uid);
    if (error) {
      root.innerHTML = `<div class="banner err">${esc(friendlyError(error))}</div>`;
      return;
    }
  }

  const gyms = (await mySchools()).filter((r) => r.status === 'active' && ['owner', 'coach'].includes(r.role));
  if (!ctx.alive()) return;
  // Only rejected listings (or none): let them list again.
  if (!gyms.some((r) => r.school.status !== 'rejected')) return listGymStep(root, ctx, gyms.length > 0);
  await gymsHome(root, ctx, gyms, session.user.email);
}

async function gymsHome(root, ctx, gyms, email) {
  refreshOwner(); // a gym may have just been verified: update links + follow it
  const tiers = await Promise.all(gyms.map((r) => (r.school.status === 'verified'
    ? supabase.rpc('school_has_tier', { p_school: r.school.id }).then((x) => x.data === true)
    : Promise.resolve(false))));
  if (!ctx.alive()) return;
  root.innerHTML = gyms.map((r, i) => gymCard(r.school, tiers[i])).join('') + `
    <p class="small">Signed in as ${esc(email)}</p>
    <button class="btn ghost" id="out">Sign out</button>`;
  root.querySelector('#out').onclick = () => signOut(ctx);
  root.querySelectorAll('[data-recheck]').forEach((b) => { b.onclick = () => ctx.reload(); });
  root.querySelectorAll('[data-share]').forEach((b) => { b.onclick = () => shareGym(b.dataset.share, b.dataset.name); });
}

function gymCard(s, canPublish) {
  const where = [s.city, s.state].filter(Boolean).join(', ');
  if (s.status === 'pending') {
    return `<div class="card mm-wait">
      <div class="mm-wait-ico" aria-hidden="true">⏳</div>
      <div class="name">Waiting for approval</div>
      <p class="mm-p"><b>${esc(s.name)}</b>${where ? ` · ${esc(where)}` : ''}</p>
      <p class="mm-p">We check every gym before it goes on the map. This usually takes a day or two.
        You can still fix your details while you wait.</p>
      <div class="menu"><a href="#/school/${s.id}/edit">Edit gym details</a></div>
      <button class="btn ghost" data-recheck>Check again</button>
    </div>`;
  }
  if (s.status !== 'verified') {
    return `<div class="card"><div class="name">${esc(s.name)}</div>
      <p class="mm-p">This listing is ${esc(s.status === 'rejected' ? 'not approved' : s.status)}. Use "Send feedback" below if you think that's a mistake.</p></div>`;
  }
  return `<div class="card">
    <div class="name">${esc(s.name)} <span class="verified" title="Verified">✔</span></div>
    <div class="handle">${esc(where)} · on the map</div>
    ${canPublish ? '' : '<p class="mm-p">Classes and open mats switch on once MatMap activates your gym. We\'ll let you know.</p>'}
    <div class="menu mm-menu">
      <a href="#/school/${s.id}/edit">Edit gym info</a>
      ${canPublish ? `<a href="#/school/${s.id}/schedule">Weekly classes</a><a href="#/school/${s.id}/openmats">Open mats</a>` : ''}
    </div>
    <button class="btn" data-share="${s.id}" data-name="${esc(s.name)}">Share link with students</button>
    <p class="small left">Post it in your gym's group chat. It opens your gym in MatMap, no account needed. <span class="mm-link">${esc(gymShareUrl(s.id))}</span></p>
  </div>`;
}

// ── Sign-in steps ───────────────────────────────────────────
function emailStep(root, ctx) {
  root.innerHTML = `<h1>Gym owner sign in</h1>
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
    codeStep(root, ctx);
  };
}

function codeStep(root, ctx) {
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
  root.querySelector('#back').onclick = () => emailStep(root, ctx);
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Checking…');
    const { error } = await supabase.auth.verifyOtp({
      email: pendingEmail, token: root.querySelector('#code').value.trim(), type: 'email',
    });
    busy(btn, false, 'Sign in');
    if (error) return setMsg(root, "That code didn't work. It may have expired. Go back and send a new one.");
    clearMe();
    ctx.reload();
  };
}

function birthdateStep(root, ctx) {
  root.innerHTML = `<h1>One quick thing</h1>
    <p class="sub">What's your date of birth? It's kept private. Gym owners must be 18 or older.</p>
    <form id="f">
      <label for="dob">Date of birth</label>
      <input id="dob" type="date" required max="${localToday()}">
      <button class="btn" type="submit">Continue</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="out">Sign out</button>`;
  root.querySelector('#out').onclick = () => signOut(ctx);
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const dob = root.querySelector('#dob').value;
    if (!dob) return setMsg(root, 'Pick a date.');
    // Not saved if under 18: the birthdate can only be set once.
    if (ageFrom(dob) < OWNER_MIN_AGE) {
      root.innerHTML = `<p class="sub">Gym listings on MatMap are for owners 18 or older. You can still use the map without an account.</p>
        <button class="btn" id="out">OK</button>`;
      root.querySelector('#out').onclick = () => signOut(ctx);
      return;
    }
    const btn = root.querySelector('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.rpc('set_birthdate', { p_birthdate: dob });
    busy(btn, false, 'Continue');
    if (error) return setMsg(root, friendlyError(error));
    ctx.reload();
  };
}

// A gym listing needs a username on the profile. Owners never see it in
// MatMap, so pick one for them (they can change it in the full app).
async function ensureUsername(uid) {
  let error = null;
  for (let i = 0; i < 4; i++) {
    const name = `owner_${Math.random().toString(36).slice(2, 10)}`;
    ({ error } = await supabase.from('profiles').update({ username: name }).eq('id', uid));
    if (!error) { clearMe(); return { error: null }; }
    if (error.code !== '23505') break; // only retry when the name was taken
  }
  return { error };
}

// ── List your gym ───────────────────────────────────────────
function listGymStep(root, ctx, hadRejected = false) {
  ctx.title('List your gym');
  root.innerHTML = `${hadRejected ? '<div class="banner">Your last listing wasn\'t approved. You can send a new one, or use "Send feedback" to ask why.</div>' : ''}
    <h1>List your gym</h1>
    <p class="sub">We check every gym before it goes on the map. Until then only you can see it.</p>
    ${schoolForm()}`;
  const pin = { lat: null, lng: null };
  wireForm(root, pin, async (row) => {
    const { error } = await supabase.from('schools').insert(row);
    if (error) throw error;
    ctx.go('#/owner', { replace: true });
    ctx.reload();
  });
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function signOut(ctx) {
  await supabase.auth.signOut();
  clearMe();
  ctx.reload();
}
