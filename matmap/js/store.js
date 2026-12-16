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

// Gyms followed on this device (no account).
export const follows = () => { const f = get('follows', []); return Array.isArray(f) ? f : []; };
export const isFollowing = (id) => follows().includes(id);
export function toggleFollow(id) {
  const list = follows();
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  set('follows', next);
  return next.includes(id);
}
