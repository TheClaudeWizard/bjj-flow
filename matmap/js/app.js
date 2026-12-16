// MatMap shell: Map + Classes tabs for visitors, a small owner area, and
// its own service worker. Separate from the full BJJ Flow app at the root.
import { MATMAP_VERSION, FEEDBACK_EMAIL } from './config.js';
import { showMap, openGym, sheetOpen, closeSheet, redrawFollows } from './map.js';
import { showClasses } from './classes.js';
import { ownerView } from './owner.js';
import { get, set } from './store.js';
import { onOwnerChange } from './owner-state.js';
import { editView } from '../../js/gym-form.js';
import { scheduleView, openMatsView } from '../../js/gym-schedule.js';

const TABS = ['map', 'classes'];
const viewPage = document.getElementById('page-view');
const viewRoot = document.getElementById('view-root');
const viewTitle = document.getElementById('view-title');
let currentTab = get('tab', 'map');
if (!TABS.includes(currentTab)) currentTab = 'map';

function showTab(name) {
  currentTab = TABS.includes(name) ? name : 'map';
  set('tab', currentTab);
  document.body.dataset.screen = currentTab;
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.id !== `page-${currentTab}`; });
  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.tab === currentTab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-current', on ? 'page' : 'false');
  });
  if (currentTab === 'map') showMap();
  if (currentTab === 'classes') showClasses(document.getElementById('classes-root'));
}

// ── Router (owner screens only) ───────────────────────────────
const toOwner = () => '#/owner';
const ROUTES = [
  [/^#\/owner$/, ownerView],
  [/^#\/school\/([0-9a-f-]{36})$/, ownerView],
  [/^#\/school\/([0-9a-f-]{36})\/edit$/, (r, p, c) => editView(r, p, c, { roster: false, brand: 'MatMap' })],
  [/^#\/school\/([0-9a-f-]{36})\/schedule$/, scheduleView],
  [/^#\/school\/([0-9a-f-]{36})\/openmats$/, openMatsView],
];

let seq = 0;
function route() {
  const hash = location.hash;
  // Shared gym link: open the map on that gym, then drop the link from the address.
  const gymLink = hash.match(/^#\/gym\/([0-9a-f-]{36})$/);
  if (gymLink) {
    history.replaceState(null, '', location.pathname + location.search);
    seq++;
    viewPage.hidden = true;
    currentTab = 'map';
    showTab('map');
    openGym(gymLink[1]);
    return;
  }
  const match = ROUTES.map(([re, view]) => [hash.match(re), view]).find(([m]) => m);
  if (!match) {
    viewPage.hidden = true;
    showTab(currentTab);
    return;
  }
  const [m, view] = match;
  const my = ++seq;
  const ctx = {
    alive: () => my === seq,
    title: (t) => { if (my === seq) viewTitle.textContent = t; },
    reload: () => route(),
    go: (h, { replace = false } = {}) => { if (replace) location.replace(h); else location.hash = h; },
    tab: (name) => { currentTab = name; closeView(); },
  };
  document.querySelectorAll('.page').forEach((p) => { if (p !== viewPage) p.hidden = true; });
  viewPage.hidden = false;
  document.body.dataset.screen = 'view';
  viewPage.scrollTop = 0;
  document.getElementById('view-back').dataset.up = hash === '#/owner' ? '' : toOwner();
  viewRoot.innerHTML = '<div class="skel skel-line w60"></div><div class="skel skel-item"></div><div class="skel skel-item"></div>';
  view(viewRoot, m.slice(1), ctx).catch((e) => {
    console.error(e);
    if (my === seq) viewRoot.innerHTML = '<p class="sub">Something went wrong loading this screen. Check your connection and try again.</p>';
  });
}

function closeView() {
  history.pushState(null, '', location.pathname + location.search);
  route();
}

document.getElementById('view-back').onclick = (e) => {
  const up = e.currentTarget.dataset.up;
  if (up) location.replace(up); else closeView();
};
document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => { currentTab = t.dataset.tab; if (location.hash) closeView(); else showTab(currentTab); };
});
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-tab-go]');
  if (go) { currentTab = go.dataset.tabGo; closeView(); }
});
// "+ Calendar": hand the phone a real .ics file (the data: link is the fallback).
document.addEventListener('click', (e) => {
  const a = e.target.closest('a.mm-cal');
  if (!a) return;
  try {
    const text = decodeURIComponent(a.getAttribute('href').split(',')[1]);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
    const dl = document.createElement('a');
    dl.href = url;
    dl.download = `${a.dataset.name || 'matmap-event'}.ics`;
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    e.preventDefault();
  } catch { /* let the data: link open instead */ }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen()) closeSheet(); });
window.addEventListener('hashchange', route);

// Signed in and running a gym: the footer link says "Manage my gym", and the
// open tab redraws if their own gym was just followed for them.
onOwnerChange((gyms, followed) => {
  const link = document.getElementById('owner-link');
  link.textContent = gyms.length ? 'Manage my gym' : 'Gym owner? Sign in';
  if (followed) redrawFollows();
  if (!location.hash && currentTab === 'classes') showClasses(document.getElementById('classes-root'));
});

// Footer bits: version, feedback.
document.querySelectorAll('.mm-version').forEach((el) => { el.textContent = `MatMap ${MATMAP_VERSION}`; });
document.querySelectorAll('.mm-feedback').forEach((a) => {
  a.href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(`MatMap ${MATMAP_VERSION} feedback`)}`;
});

// One-time "Add to Home Screen" hint for iPhone Safari visitors.
(function addToHomeHint() {
  const ios = /iP(hone|od|ad)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|GSA/.test(navigator.userAgent);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!ios || !safari || installed || get('a2hs-seen', false)) return;
  const el = document.getElementById('a2hs');
  el.hidden = false;
  el.querySelector('button').onclick = () => { el.hidden = true; set('a2hs-seen', true); };
}());

route();

if ('serviceWorker' in navigator) {
  // Its own worker, scoped to /matmap/ only. The full app's worker skips /matmap/.
  navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' })
    .then((reg) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    })
    .catch((e) => console.warn('SW failed', e));
}
