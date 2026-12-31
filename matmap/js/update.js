// "New version ready" bar. At launch and when the app comes back to the
// foreground, fetch js/config.js fresh, read MATMAP_VERSION and compare it to
// the running one. At most one check every 10 minutes. Skipped on the very first
// visit (no service worker in charge yet: everything just came from the network).
import { MATMAP_VERSION } from './config.js';
import { get, set } from './store.js';

const EVERY_MS = 10 * 60e3;
let checking = false;
let shown = false;

// "0.3.10-beta" → [0, 3, 10]. Only the numbers count.
const parts = (v) => String(v).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
export function isNewer(remote, local) {
  const a = parts(remote), b = parts(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

async function check() {
  if (checking || shown) return;
  if (!navigator.serviceWorker?.controller) return; // first install / first visit
  const last = get('update-checked', 0);
  if (typeof last === 'number' && Math.abs(Date.now() - last) < EVERY_MS) return;
  checking = true;
  set('update-checked', Date.now());
  try {
    const res = await fetch('js/config.js?mm-update-check=1', { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.text()).match(/MATMAP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (m && isNewer(m[1], MATMAP_VERSION)) showBar();
  } catch { /* offline: try again next time */ } finally {
    checking = false;
  }
}

function showBar() {
  shown = true;
  const bar = document.createElement('div');
  bar.className = 'mm-update';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>New version ready</span>
    <span class="mm-update-acts"><button type="button" class="mm-update-later">Later</button>
    <button type="button" class="mm-update-btn">Update</button></span>`;
  bar.querySelector('.mm-update-btn').onclick = () => location.reload();
  // Later: hide it (it covers the header and Back); the next check can show it again.
  bar.querySelector('.mm-update-later').onclick = () => { bar.remove(); shown = false; };
  document.body.appendChild(bar);
}

export function watchForUpdates() {
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
