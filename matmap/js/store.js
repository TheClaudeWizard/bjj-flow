// Device storage for MatMap. Every key starts with "matmap:" (the full app
// shares this origin). Private browsing / full storage must never break the app.
const P = 'matmap:';

export function get(key, fallback = null) {
  try {
    const v = localStorage.getItem(P + key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}

export function set(key, value) {
  try { localStorage.setItem(P + key, JSON.stringify(value)); return true; } catch { return false; }
}

export function remove(key) {
  try { localStorage.removeItem(P + key); } catch { /* ignore */ }
}
