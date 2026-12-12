// App shell: bottom tabs + service worker.
import { initAccount } from './auth.js';

const TAB_KEY = 'bjjflow.tab';
const frame = document.getElementById('classic-frame');

function showTab(name) {
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.id !== `page-${name}`; });
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  // Load the old app only the first time the Notebook tab is opened.
  if (name === 'notebook' && !frame.src) frame.src = 'classic/index.html';
  localStorage.setItem(TAB_KEY, name);
}

document.querySelectorAll('.tab').forEach((t) => { t.onclick = () => showTab(t.dataset.tab); });
showTab(localStorage.getItem(TAB_KEY) || 'notebook');

initAccount(document.getElementById('account-root'));

// Bump on every deploy so you can see which version the phone is running.
const APP_VERSION = '0.0.2';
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
