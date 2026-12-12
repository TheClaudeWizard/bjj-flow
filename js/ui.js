// Small shared helpers for building screens.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const BELTS = ['white', 'blue', 'purple', 'brown', 'black'];
export const KID_BELTS = ['white', 'grey', 'yellow', 'orange', 'green', 'blue', 'purple', 'brown', 'black'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const KINDS = { gi: 'Gi', nogi: 'No-gi', kids: 'Kids', comp: 'Comp', other: 'Other' };
export const GI_NOGI = { both: 'Gi & no-gi', gi: 'Gi', nogi: 'No-gi' };

export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

export function options(list, selected, label = cap) {
  const entries = Array.isArray(list) ? list.map((v) => [v, label(v)]) : Object.entries(list);
  return entries.map(([v, l]) =>
    `<option value="${esc(v)}" ${String(v) === String(selected) ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

// "18:30:00" -> "6:30 PM"
export function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// ISO timestamp -> "Sat, Dec 14 · 10:00 AM"
export function fmtWhen(iso) {
  const d = new Date(iso);
  const day = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}

export const fmtFee = (cents) => (cents == null ? '' : cents === 0 ? 'Free' : `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)} drop-in`);

// Only allow http(s) links, so a pasted "javascript:" link can't run.
export function safeUrl(u) {
  if (!u) return '';
  const url = /^https?:\/\//i.test(u) ? u : `https://${u}`;
  try { const p = new URL(url); return p.protocol.startsWith('http') ? p.href : ''; } catch { return ''; }
}

export function setMsg(root, text, kind = 'err') {
  const el = root.querySelector('.msg');
  if (el) { el.textContent = text; el.className = `msg ${kind}`; }
}

export function busy(btn, on, label) {
  if (!btn) return;
  btn.disabled = on;
  if (label) btn.textContent = label;
}

export function friendlyError(error) {
  const m = error?.message || String(error || 'Something went wrong.');
  if (/row-level security|permission denied/i.test(m)) return "You don't have permission to do that.";
  if (/rate limit|too many|security purposes/i.test(m)) return 'Too many tries. Wait a few minutes and try again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Can't reach the server. Check your connection.";
  return m;
}

// Turn a form's named inputs into a plain object of trimmed strings.
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  return out;
}

export const blank = (v) => (v === '' || v == null ? null : v);
