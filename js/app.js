// App shell: bottom tabs, a simple #/hash router for full-screen views,
// and the service worker.
import { initAccount, refreshAccount } from './auth.js';
import { showMap, invalidateMap } from './map.js';
import { submitView, schoolView, editView } from './schools.js';
import { scheduleView, openMatsView, membersView, rosterView } from './staff.js';
import { adminView } from './admin.js';
import { reportsView, adsView, logView } from './moderation.js';
import { showFeed } from './feed.js';
import { composeView } from './compose.js';
import { profileView, postView, searchView, requestsView, blockedView } from './social.js';
import { supabase } from './supabase.js';

// Bump on every deploy so you can see which version the phone is running.
const APP_VERSION = '0.6.0';

const TAB_KEY = 'bjjflow.tab';
const TABS = ['feed', 'map', 'notebook', 'account'];
const frame = document.getElementById('classic-frame');
const viewPage = document.getElementById('page-view');
const viewRoot = document.getElementById('view-root');
const viewTitle = document.getElementById('view-title');
let currentTab = 'notebook';

function showTab(name) {
  if (!TABS.includes(name)) name = 'notebook';
  currentTab = name;
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.id !== `page-${name}`; });
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  // Load the old app only the first time the Notebook tab is opened.
  if (name === 'notebook' && !frame.src) frame.src = 'classic/index.html';
  if (name === 'map') showMap();
  if (name === 'feed') showFeed();
  if (name === 'account') refreshAccount();
  localStorage.setItem(TAB_KEY, name);
}

// ── Router ────────────────────────────────────────────────────
// Each route: [pattern, view function, parent route for the Back button].
const toSchool = (id) => `#/school/${id}`;
const ROUTES = [
  [/^#\/submit$/, submitView, () => ''],
  [/^#\/admin$/, adminView, () => ''],
  [/^#\/admin\/reports$/, reportsView, () => ''],
  [/^#\/admin\/ads$/, adsView, () => ''],
  [/^#\/admin\/log$/, logView, () => ''],
  [/^#\/compose(?:\/([0-9a-f-]{36}))?$/, composeView, () => ''],
  [/^#\/post\/([0-9a-f-]{36})$/, postView, () => ''],
  [/^#\/u\/([a-z0-9_]{3,20})$/, profileView, () => ''],
  [/^#\/search$/, searchView, () => ''],
  [/^#\/requests$/, requestsView, () => ''],
  [/^#\/blocked$/, blockedView, () => ''],
  [/^#\/school\/([0-9a-f-]{36})$/, schoolView, () => ''],
  [/^#\/school\/([0-9a-f-]{36})\/edit$/, editView, toSchool],
  [/^#\/school\/([0-9a-f-]{36})\/schedule$/, scheduleView, toSchool],
  [/^#\/school\/([0-9a-f-]{36})\/openmats$/, openMatsView, toSchool],
  [/^#\/school\/([0-9a-f-]{36})\/members$/, membersView, toSchool],
  [/^#\/school\/([0-9a-f-]{36})\/roster$/, rosterView, toSchool],
];

let seq = 0;            // bumps on every render, so slow old loads don't overwrite new screens
let stack = [];         // hashes visited, so Back returns where you came from
let replacing = false;
let parent = '';

function closeView() {
  history.pushState(null, '', location.pathname + location.search);
  route();
}

function route() {
  const hash = location.hash;
  const match = ROUTES.map(([re, view, up]) => [hash.match(re), view, up]).find(([m]) => m);
  if (!match) {
    stack = [];
    viewPage.hidden = true;
    invalidateMap();
    showTab(currentTab);
    return;
  }
  if (replacing) { stack[stack.length - 1] = hash; replacing = false; }
  else if (stack[stack.length - 2] === hash) stack.pop();
  else if (stack[stack.length - 1] !== hash) stack.push(hash);

  const [m, view, up] = match;
  const params = m.slice(1);
  parent = up(...params);
  const my = ++seq;
  const ctx = {
    alive: () => my === seq,
    title: (t) => { if (my === seq) viewTitle.textContent = t; },
    reload: () => route(),
    go: (h, { replace = false } = {}) => {
      if (replace) { replacing = true; location.replace(h); } else location.hash = h;
    },
    tab: (name) => { currentTab = name; closeView(); },
  };
  document.querySelectorAll('.page').forEach((p) => { if (p !== viewPage) p.hidden = true; });
  viewPage.hidden = false;
  viewPage.scrollTop = 0;
  viewRoot.innerHTML = '<p class="sub">Loading…</p>';
  view(viewRoot, params, ctx).catch((e) => {
    console.error(e);
    if (my === seq) viewRoot.innerHTML = '<p class="sub">Something went wrong loading this screen. Check your connection and try again.</p>';
  });
}

document.getElementById('view-back').onclick = () => {
  if (stack.length > 1) history.back();
  else if (parent) { replacing = true; location.replace(parent); }
  else closeView();
};

document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => {
    currentTab = t.dataset.tab;
    if (location.hash) closeView(); else showTab(currentTab);
  };
});

// ── Private console gate ─────────────────────────────────────
// The full app is admin-only. Until an admin is signed in (with 2-step
// sign-in done, if they've set it up), only the Account page (sign-in) shows:
// no tab bar, no routes, nothing loaded. Anyone else is signed out and told
// where MatMap is.
const PRIVATE_KEY = 'bjjflow.private';
const note = document.getElementById('private-note');
let unlocked = false;

function lock() {
  document.body.classList.add('locked');
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.id !== 'page-account'; });
  if (note) note.hidden = !sessionStorage.getItem(PRIVATE_KEY);
}

// 'admin' | 'mfa' (admin, code still needed) | 'other' (not an admin) |
// 'none' (signed out) | 'unknown' (couldn't check, e.g. offline)
async function access() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return 'none';
    const { data: profile, error } = await supabase.from('profiles')
      .select('role').eq('id', session.user.id).maybeSingle();
    if (error || !profile) return 'unknown';
    if (profile.role !== 'admin') return 'other';
    const { data: aal, error: e2 } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (e2) return 'unknown';
    return aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2' ? 'mfa' : 'admin';
  } catch (e) {
    console.warn('gate', e);
    return 'unknown';
  }
}

async function gate() {
  const a = await access();
  if (a === 'other') {
    sessionStorage.setItem(PRIVATE_KEY, '1');
    if (unlocked) { location.replace(location.pathname); return; }
    lock();
    await supabase.auth.signOut({ scope: 'local' }); // this device only
    return;
  }
  if (a !== 'admin') {
    // Already in and the check just couldn't run (e.g. waking up offline): stay in.
    if (unlocked && a === 'unknown') return;
    // Signed out after being in: reload so nothing from the session stays on screen.
    if (unlocked) { location.replace(location.pathname); return; }
    lock();
    return;
  }
  sessionStorage.removeItem(PRIVATE_KEY);
  if (note) note.hidden = true;
  if (unlocked) return;
  unlocked = true;
  document.body.classList.remove('locked');
  route();
}

window.addEventListener('hashchange', () => { if (unlocked) route(); });
currentTab = localStorage.getItem(TAB_KEY) || 'feed';
lock();
initAccount(document.getElementById('account-root'));
supabase.auth.onAuthStateChange((event) => {
  // Don't await Supabase calls inside this callback (can deadlock); defer.
  if (['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT', 'MFA_CHALLENGE_VERIFIED'].includes(event)) setTimeout(gate, 0);
});

document.getElementById('app-version').textContent = `Version ${APP_VERSION}`;

if ('serviceWorker' in navigator) {
  // updateViaCache:'none' = always check sw.js itself on the network.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      // Home-screen apps on iPhone often resume from the background instead of
      // reloading, so also check for a new worker whenever the app comes back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch((e) => console.warn('SW failed', e));
}

// Escape hatch: wipe the service worker + cached files and reload.
// Login survives (it lives in localStorage, which we don't touch).
document.getElementById('hard-reload').onclick = async () => {
  if (!confirm('Reload the app with the latest version?\n\nUnsaved Notebook changes will be lost. Press Save in the Notebook first if you need them.')) return;
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) || [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } finally {
    location.reload();
  }
};
