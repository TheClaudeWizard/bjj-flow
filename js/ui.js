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
  // Our own database errors are short codes with a readable hint attached.
  if (error?.hint && /^[a-z_]+$/.test(m)) return error.hint;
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

// Whole years old on today's date, from "YYYY-MM-DD".
export function ageFrom(iso) {
  const b = new Date(iso + 'T00:00:00');
  const t = new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
}

export const blank = (v) => (v === '' || v == null ? null : v);

// ── Open mat timing (all in the phone's own time zone) ───────
// Midnight at the start of today, as an ISO string for queries.
export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}
// An open mat is over at ends_at, or 3 hours after it starts if no end time.
export const matEnd = (m) => new Date(m.ends_at || new Date(m.starts_at).getTime() + 3 * 3600e3);
export const matOver = (m) => matEnd(m) < new Date();

// ── Weekly repeating open mats + skipped dates (0030) ────────
// "2026-01-05" for a Date, in the phone's time zone (skip_date / repeat_until use this).
export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const isRepeating = (m) => Array.isArray(m?.repeat_days) && m.repeat_days.length > 0;
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// Sessions of an open mat starting in [from, to), as [{ start, end }].
// One-off: its own time. Weekly: on repeat_days, from the first date on,
// up to repeat_until (inclusive), at the first session's time and length.
export function matSessions(m, from, to) {
  const s0 = new Date(m.starts_at);
  const len = m.ends_at ? new Date(m.ends_at) - s0 : null;
  if (!isRepeating(m)) return s0 >= from && s0 < to ? [{ start: s0, end: m.ends_at ? new Date(m.ends_at) : null }] : [];
  const out = [];
  for (let d = dayStart(new Date(Math.max(from, dayStart(s0)))); d < to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (m.repeat_until && ymd(d) > m.repeat_until) break;
    if (!m.repeat_days.includes(d.getDay())) continue;
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), s0.getHours(), s0.getMinutes());
    if (start < from || start >= to) continue;
    out.push({ start, end: len != null ? new Date(start.getTime() + len) : null });
  }
  return out;
}

// Over and done: a one-off that has ended, or a series past its last date.
export function seriesOver(m) {
  if (!isRepeating(m)) return matOver(m);
  if (!m.repeat_until) return false;
  const last = new Date(`${m.repeat_until}T23:59:59`);
  return last < new Date();
}

// The next `n` dates (Date at local midnight) a weekly class or a repeating
// open mat runs, from today on (sessions already over today are skipped).
export function nextDates(item, n = 6) {
  const now = new Date();
  const out = [];
  if ('day_of_week' in item) {
    // Over at its end time, or 90 minutes after the start (same as the schedule).
    const [h, mi] = (item.end_time || item.start_time).split(':').map(Number);
    const extra = item.end_time ? 0 : 90;
    for (let i = 0; out.length < n && i < 7 * n + 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      if (d.getDay() !== item.day_of_week) continue;
      if (i === 0 && new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mi + extra) < now) continue;
      out.push(d);
    }
    return out;
  }
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7 * n + 7);
  return matSessions(item, dayStart(now), to)
    .filter((x) => (x.end || new Date(x.start.getTime() + 3 * 3600e3)) > now)
    .slice(0, n).map((x) => dayStart(x.start));
}

// "Every Tue & Sat" (+ " · until Feb 28").
const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function repeatLabel(m) {
  const days = [...m.repeat_days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => SHORT[d]);
  const list = days.length === 7 ? 'day' : days.length > 1 ? `${days.slice(0, -1).join(', ')} & ${days[days.length - 1]}` : days[0];
  const until = m.repeat_until ? ` · until ${new Date(`${m.repeat_until}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : '';
  return `Every ${list}${until}`;
}
// "Mon, Jan 5"
export const fmtDay = (d) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

// A visible red box for a failed load, instead of silently showing nothing.
export function errorBox(what, error) {
  console.error(what, error);
  const code = error?.code ? ` (code ${error.code})` : '';
  return `<div class="banner err">Couldn't load ${esc(what)}: ${esc(friendlyError(error))}${esc(code)}</div>`;
}

// "3m", "2h", "5d", then a date.
export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// A bottom action sheet. items: [{label, value, danger}]. Resolves to value or null.
export function sheet(items, title = '') {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'sheet-wrap';
    el.innerHTML = `<div class="sheet">
      ${title ? `<div class="sheet-title">${esc(title)}</div>` : ''}
      ${items.map((it, i) => `<button data-i="${i}" class="${it.danger ? 'red' : ''}">${esc(it.label)}</button>`).join('')}
      <button data-i="-1" class="sheet-cancel">Cancel</button></div>`;
    const done = (v) => { el.remove(); resolve(v); };
    el.onclick = (e) => {
      const b = e.target.closest('button');
      if (b) done(b.dataset.i === '-1' ? null : items[Number(b.dataset.i)].value);
      else if (e.target === el) done(null);
    };
    document.body.appendChild(el);
  });
}

// Full-screen photo. Tap anywhere to close.
export function viewPhoto(src) {
  const el = document.createElement('div');
  el.className = 'viewer';
  el.innerHTML = `<img src="${esc(src)}" alt="">`;
  el.onclick = () => el.remove();
  document.body.appendChild(el);
}

// A short message at the top of the screen that fades by itself.
export function toast(text, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), ms - 400);
  setTimeout(() => el.remove(), ms);
}
