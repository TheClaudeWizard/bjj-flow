// Account tab: email-code or password login, age gate, profile, my gyms.
import { supabase, isConfigured } from './supabase.js';
import { clearMe } from './state.js';
import { ageFrom } from './ui.js';
import { mySchools } from './schools.js';
import { pendingCount } from './admin.js';
import { prepareAvatar, uploadBlob, removeFiles } from './media.js';
import { avatar } from './posts.js';
import { pendingRequests } from './social.js';
import { openReportCount } from './moderation.js';

const MIN_AGE = 16;
const AGE_BLOCK_KEY = 'bjjflow.ageBlocked';
const BANNED_KEY = 'bjjflow.banned'; // ban reason, shown after we sign a banned user out
const BELTS = ['white', 'blue', 'purple', 'brown', 'black'];

let root;
let pendingEmail = '';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => root.querySelector(sel);

function setMsg(text, kind = 'err') {
  const el = $('.msg');
  if (el) { el.textContent = text; el.className = `msg ${kind}`; }
}
function busy(btn, on, label) {
  btn.disabled = on;
  if (label) btn.textContent = label;
}

export function initAccount(el) {
  root = el;
  if (!isConfigured) {
    root.innerHTML = `<h1>Almost there</h1>
      <p class="sub">Supabase isn't connected yet. Paste your Project URL and publishable key into <b>js/config.js</b>.</p>`;
    return;
  }
  supabase.auth.onAuthStateChange((event) => {
    // Avoid awaiting Supabase calls inside this callback (can deadlock); defer.
    if (['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) {
      clearMe();
      setTimeout(render, 0);
    }
  });
}

// Called when the Account tab is opened: refresh gyms/admin counts.
// Skipped while logged out so a half-typed code isn't wiped.
export async function refreshAccount() {
  if (!root || !isConfigured) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (session) render();
}

async function render() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    return localStorage.getItem(AGE_BLOCK_KEY) ? renderBlocked() : renderEmail();
  }
  const uid = session.user.id;
  const [{ data: priv, error: e1 }, { data: profile, error: e2 }] = await Promise.all([
    supabase.from('profile_private').select('birthdate').eq('user_id', uid).maybeSingle(),
    supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
  ]);
  if (e1 || e2 || !profile) {
    root.innerHTML = `<h1>Something's off</h1>
      <p class="sub">Couldn't load your profile. ${esc((e1 || e2)?.message || 'No profile row found. Did the migration run?')}</p>
      <button class="btn ghost" id="out">Sign out</button>`;
    $('#out').onclick = () => supabase.auth.signOut();
    return;
  }
  // Banned: sign out and show why (every write is blocked by the database anyway).
  if (profile.banned_at) {
    localStorage.setItem(BANNED_KEY, profile.ban_reason || '');
    await supabase.auth.signOut();
    return;
  }
  localStorage.removeItem(BANNED_KEY);
  // The console is admin-only: app.js signs anyone else out, so show nothing of theirs.
  if (profile.role !== 'admin') { root.innerHTML = '<p class="sub">Checking…</p>'; return; }
  // Admins with 2-step sign-in on must enter their code (admin powers need it).
  if (profile.role === 'admin') {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') return renderMfaChallenge();
  }
  if (!priv?.birthdate) return renderBirthdate();
  if (!profile.username) return renderEdit(profile, true);
  renderProfile(profile, session.user.email);
}

// ── 2-step sign-in (authenticator app) for the admin ──────────
async function verifiedTotp() {
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp || []).find((f) => f.status === 'verified') || null;
}

function renderMfaChallenge() {
  root.innerHTML = `<h1>2-step sign-in</h1>
    <p class="sub">Open your authenticator app and type the 6-digit code for BJJ Flow.</p>
    <form id="f">
      <label for="code">Code</label>
      <input id="code" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
      <button class="btn" type="submit">Continue</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="out">Sign out</button>`;
  $('#out').onclick = () => supabase.auth.signOut();
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn');
    busy(btn, true, 'Checking…');
    const factor = await verifiedTotp();
    const { error } = factor
      ? await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: $('#code').value.trim() })
      : { error: new Error('No authenticator found on this account.') };
    busy(btn, false, 'Continue');
    if (error) return setMsg("That code didn't work. Codes change every 30 seconds; try the current one.");
    clearMe();
    render();
  };
}

async function renderMfaEnroll() {
  root.innerHTML = '<h1>Set up 2-step sign-in</h1><p class="sub">Loading…</p>';
  // Clear any half-finished setup first.
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of (list?.all || []).filter((x) => x.status !== 'verified')) {
    await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'BJJ Flow admin' });
  if (error) {
    root.innerHTML = `<h1>Set up 2-step sign-in</h1><p class="sub">${esc(friendly(error))}</p><button class="btn ghost" id="back">Back</button>`;
    $('#back').onclick = render;
    return;
  }
  root.innerHTML = `<h1>Set up 2-step sign-in</h1>
    <p class="sub">Admin tools will need a code from an authenticator app (the iPhone Passwords app, Google Authenticator, 1Password…).</p>
    <a class="btn" href="${esc(data.totp.uri)}">Add to my authenticator</a>
    <p class="small left">Or scan this from another device:</p>
    <img class="qr" src="${esc(data.totp.qr_code)}" alt="QR code">
    <p class="small left">Or type this key: <code class="secret">${esc(data.totp.secret)}</code></p>
    <form id="f">
      <label for="code">Then type the 6-digit code it shows</label>
      <input id="code" class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
      <button class="btn" type="submit">Turn on</button>
      <div class="msg"></div>
    </form>
    <button class="btn ghost" id="cancel">Cancel</button>`;
  $('#cancel').onclick = async () => { await supabase.auth.mfa.unenroll({ factorId: data.id }); render(); };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#f .btn');
    busy(btn, true, 'Checking…');
    const { error: e2 } = await supabase.auth.mfa.challengeAndVerify({ factorId: data.id, code: $('#code').value.trim() });
    busy(btn, false, 'Turn on');
    if (e2) return setMsg("That code didn't work. Codes change every 30 seconds; try the current one.");
    clearMe();
    render();
  };
}

function renderBlocked() {
  root.innerHTML = `<h1>BJJ Flow</h1>
    <p class="sub">Sorry, you're not able to create an account right now.</p>`;
}

function renderEmail() {
  const banned = localStorage.getItem(BANNED_KEY);
  root.innerHTML = `${banned !== null ? `<div class="banner err"><b>Your account has been suspended.</b>${banned ? ` Reason: ${esc(banned)}` : ''}</div>` : ''}
    <h1>Sign in</h1>
    <p class="sub">Private area. Enter your email and we'll send you a code.</p>
    <form id="f">
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="email" inputmode="email"
             autocapitalize="off" required value="${esc(pendingEmail)}">
      <button class="btn" type="submit">Send code</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="pw">Log in with a password instead</button>`;
  $('#pw').onclick = renderPassword;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn');
    const email = $('#email').value.trim().toLowerCase();
    busy(btn, true, 'Sending…');
    const { error } = await supabase.auth.signInWithOtp({
      email, options: { shouldCreateUser: false },
    });
    busy(btn, false, 'Send code');
    if (error) return setMsg(/rate limit|too many|security purposes/i.test(error.message || '') ? friendly(error) : "Couldn't send a code to that email.");
    pendingEmail = email;
    renderCode();
  };
}

// Optional password login (OPEN_QUESTIONS #7). Set a password from the
// Account tab after logging in with a code once.
function renderPassword() {
  root.innerHTML = `<h1>Log in</h1>
    <p class="sub">Only works if you've set a password on your account.</p>
    <form id="f">
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="username" inputmode="email"
             autocapitalize="off" required value="${esc(pendingEmail)}">
      <label for="password">Password</label>
      <input id="password" type="password" autocomplete="current-password" required>
      <button class="btn" type="submit">Log in</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="code">Email me a code instead</button>`;
  $('#code').onclick = renderEmail;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn');
    pendingEmail = $('#email').value.trim().toLowerCase();
    busy(btn, true, 'Logging in…');
    const { error } = await supabase.auth.signInWithPassword({
      email: pendingEmail, password: $('#password').value,
    });
    busy(btn, false, 'Log in');
    if (error) {
      return setMsg(/invalid login/i.test(error.message)
        ? "Wrong email or password. No password yet? Use 'Email me a code instead'."
        : friendly(error));
    }
    // onAuthStateChange(SIGNED_IN) re-renders.
  };
}

function renderCode() {
  root.innerHTML = `<h1>Check your email</h1>
    <p class="sub">We sent a code to <b>${esc(pendingEmail)}</b>. Type it below.
      Don't tap any link in the email, just copy the code.</p>
    <form id="f">
      <label for="code">Code</label>
      <input id="code" class="code" type="text" inputmode="numeric"
             autocomplete="one-time-code" pattern="[0-9]{6,10}" maxlength="10" required>
      <button class="btn" type="submit">Log in</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="back">Use a different email</button>`;
  $('#code').focus();
  $('#back').onclick = renderEmail;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn');
    busy(btn, true, 'Checking…');
    const { error } = await supabase.auth.verifyOtp({
      email: pendingEmail, token: $('#code').value.trim(), type: 'email',
    });
    busy(btn, false, 'Log in');
    if (error) return setMsg("That code didn't work. It may have expired. Go back and send a new one.");
    // onAuthStateChange(SIGNED_IN) re-renders.
  };
}

function renderBirthdate() {
  root.innerHTML = `<h1>One quick thing</h1>
    <p class="sub">What's your date of birth? It's kept private and only used to check eligibility.</p>
    <form id="f">
      <label for="dob">Date of birth</label>
      <input id="dob" type="date" required max="${new Date().toISOString().slice(0, 10)}">
      <button class="btn" type="submit">Continue</button>
      <div class="msg"></div>
    </form>
    <button class="link" id="out">Sign out</button>`;
  $('#out').onclick = () => supabase.auth.signOut();
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const dob = $('#dob').value;
    if (!dob) return setMsg('Pick a date.');
    if (ageFrom(dob) < MIN_AGE) return blockDevice();
    const btn = $('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.rpc('set_birthdate', { p_birthdate: dob });
    busy(btn, false, 'Continue');
    if (error) {
      if (error.message.includes('age_requirement')) return blockDevice();
      return setMsg(error.message);
    }
    render();
  };
}

async function blockDevice() {
  localStorage.setItem(AGE_BLOCK_KEY, '1');
  await supabase.auth.signOut(); // SIGNED_OUT re-renders into the blocked screen
}

function renderEdit(p, first = false) {
  const beltOpts = BELTS.map((b) =>
    `<option value="${b}" ${p.belt === b ? 'selected' : ''}>${b[0].toUpperCase() + b.slice(1)}</option>`).join('');
  const stripeOpts = [0, 1, 2, 3, 4, 5, 6].map((n) =>
    `<option value="${n}" ${p.stripes === n ? 'selected' : ''}>${n}</option>`).join('');
  root.innerHTML = `<h1>${first ? 'Set up your profile' : 'Edit profile'}</h1>
    <p class="sub">${first ? 'Pick a username. You can change all of this later.' : ''}</p>
    ${first ? '' : `<div class="av-edit">${avatar(p, 72)}
      <label class="btn ghost file-btn">Change photo<input id="avpick" type="file" accept="image/*" hidden></label></div>`}
    <form id="f">
      <label for="username">Username</label>
      <input id="username" autocapitalize="off" autocorrect="off" spellcheck="false"
             required minlength="3" maxlength="20" value="${esc(p.username)}"
             placeholder="lowercase, numbers, _">
      <label for="display_name">Display name</label>
      <input id="display_name" maxlength="50" value="${esc(p.display_name)}">
      <div class="row">
        <div><label for="belt">Belt</label><select id="belt">${beltOpts}</select></div>
        <div><label for="stripes">Stripes</label><select id="stripes">${stripeOpts}</select></div>
      </div>
      <label for="bio">Bio</label>
      <textarea id="bio" maxlength="300">${esc(p.bio)}</textarea>
      <label class="check"><input id="is_private" type="checkbox" ${p.is_private || p.is_minor ? 'checked' : ''}
        ${p.is_minor ? 'disabled' : ''}> Private profile</label>
      <button class="btn" type="submit">Save</button>
      <div class="msg"></div>
    </form>
    ${first ? '' : '<button class="btn ghost" id="cancel">Cancel</button>'}`;
  if (!first) $('#cancel').onclick = render;
  // Profile photo: square-cropped to 400px on the phone, then uploaded.
  $('#avpick')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const lbl = root.querySelector('.av-edit .file-btn');
    lbl.firstChild.textContent = 'Uploading…';
    try {
      const path = await uploadBlob('avatars', p.id, await prepareAvatar(file));
      const { error } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', p.id);
      if (error) throw error;
      if (p.avatar_path) removeFiles('avatars', [p.avatar_path]).catch(() => {});
      p.avatar_path = path;
      clearMe();
      root.querySelector('.av-edit .avatar').outerHTML = avatar(p, 72);
      lbl.firstChild.textContent = 'Change photo';
    } catch (err) {
      lbl.firstChild.textContent = 'Change photo';
      setMsg(friendly(err));
    }
  });
  $('#username').oninput = (e) => { e.target.value = e.target.value.toLowerCase(); };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const username = $('#username').value.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return setMsg('Username: 3–20 characters, lowercase letters, numbers or _ only.');
    }
    const btn = $('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.from('profiles').update({
      username,
      display_name: $('#display_name').value.trim() || null,
      belt: $('#belt').value,
      stripes: Number($('#stripes').value),
      bio: $('#bio').value.trim() || null,
      is_private: p.is_minor ? true : $('#is_private').checked,
    }).eq('id', p.id);
    busy(btn, false, 'Save');
    if (error) {
      if (error.code === '23505') return setMsg('That username is taken. Try another.');
      return setMsg(error.message);
    }
    clearMe();
    render();
  };
}

async function renderProfile(p, email) {
  const isAdmin = p.role === 'admin';
  root.innerHTML = `<div class="card">
      <div class="prof-top">${avatar(p, 56)}<div>
      <div class="name">${esc(p.display_name || p.username)}</div>
      <div class="handle">@${esc(p.username)}${p.is_private ? ' · 🔒 private' : ''}</div></div></div>
      <span class="belt ${esc(p.belt)}">${esc(p.belt)} belt${p.stripes ? ` · ${p.stripes} stripe${p.stripes > 1 ? 's' : ''}` : ''}</span>
      ${p.bio ? `<div class="bio">${esc(p.bio)}</div>` : ''}
    </div>
    <button class="btn" id="edit">Edit profile</button>
    <h2>People</h2>
    <div class="menu">
      <a href="#/u/${esc(p.username)}">My profile &amp; posts</a>
      <a href="#/search">Find people</a>
      <a href="#/requests">Follow requests <span id="reqs" class="pill gold" hidden></span></a>
      <a href="#/blocked">Blocked accounts</a>
    </div>
    ${isAdmin ? `<h2>Admin</h2><div class="menu">
      <a href="#/admin/reports">Moderation queue <span id="openreps" class="pill red" hidden></span></a>
      <a href="#/admin">Review gyms <span id="pending" class="pill gold" hidden></span></a>
      <a href="#/admin/ads">Ads</a>
      <a href="#/admin/log">Audit log</a></div>
      <div id="mfa"></div>` : ''}
    <h2>My gyms</h2>
    <div id="gyms"><p class="small left">Loading…</p></div>
    ${p.is_minor ? '' : '<div class="menu"><a href="#/submit">+ Add your gym</a></div>'}
    <h2>Password (optional)</h2>
    <p class="sub">Set one to log in without waiting for an email code.</p>
    <form id="pwf">
      <input type="email" autocomplete="username" value="${esc(email)}" hidden>
      <label for="np">New password</label>
      <input id="np" type="password" autocomplete="new-password" minlength="8" required>
      <button class="btn ghost" type="submit">Save password</button>
      <div class="msg"></div>
    </form>
    <button class="btn ghost" id="out">Sign out</button>
    <p class="small">Signed in as ${esc(email)}${isAdmin ? ' · admin' : ''}</p>`;
  $('#edit').onclick = () => renderEdit(p);
  $('#out').onclick = () => supabase.auth.signOut();
  $('#pwf').onsubmit = async (e) => {
    e.preventDefault();
    const pw = $('#np').value;
    if (pw.length < 8) return setMsg('Use at least 8 characters.');
    const btn = e.target.querySelector('.btn');
    busy(btn, true, 'Saving…');
    const { error } = await supabase.auth.updateUser({ password: pw });
    busy(btn, false, 'Save password');
    if (error) return setMsg(friendly(error));
    $('#np').value = '';
    setMsg('Password saved. Next time, tap "Log in with a password instead".', 'ok');
  };

  const [gyms, pending, reqs] = await Promise.all([
    mySchools().catch(() => []),
    isAdmin ? pendingCount().catch(() => 0) : 0,
    pendingRequests(p.id).catch(() => 0),
  ]);
  if (isAdmin) verifiedTotp().then((f) => {
    const el = $('#mfa');
    if (!el) return;
    el.innerHTML = f
      ? '<p class="small left">🔐 2-step sign-in is on.</p>'
      : '<div class="banner err">Admin tools need 2-step sign-in. <button class="link" id="mfa-go">Set it up</button></div>';
    $('#mfa-go')?.addEventListener('click', renderMfaEnroll);
  }).catch(() => {});
  if (isAdmin) openReportCount().then((n) => {
    const el = $('#openreps');
    if (el && n) { el.hidden = false; el.textContent = String(n); }
  }).catch(() => {});
  const reqEl = $('#reqs');
  if (reqEl && reqs) { reqEl.hidden = false; reqEl.textContent = String(reqs); }
  const gymsEl = $('#gyms');
  if (!gymsEl) return; // screen changed while loading
  const label = { pending: 'pending review', rejected: 'not approved', suspended: 'suspended' };
  gymsEl.innerHTML = gyms.length
    ? `<div class="menu">${gyms.map((g) => `<a href="#/school/${g.school.id}">${esc(g.school.name)}
        <span class="small">${esc(g.status === 'requested' ? 'request sent' : g.role)}${label[g.school.status] ? ` · ${label[g.school.status]}` : ''}</span></a>`).join('')}</div>`
    : '<p class="sub">None yet. Find your gym on the Map tab and tap "Request to join".</p>';
  const pend = $('#pending');
  if (pend && pending) { pend.hidden = false; pend.textContent = `${pending} waiting`; }
}

function friendly(error) {
  const m = error.message || '';
  // Our own database errors are short codes with a readable hint attached.
  if (error.hint && /^[a-z_]+$/.test(m)) return error.hint;
  if (/rate limit|too many|security purposes/i.test(m)) {
    return 'Too many codes sent. Wait a few minutes and try again.';
  }
  return m;
}
