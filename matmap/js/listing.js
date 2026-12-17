// How a class / open mat looks in MatMap, plus its "Add to Calendar" file.
import { esc, KINDS, GI_NOGI, fmtFee, safeUrl, toast } from '../../js/ui.js';


// "THU 17 DEC" (upper-cased by the CSS), with "Today" / "Tomorrow" in front.
export function dayLabel(date) {
  const today = new Date();
  const tmr = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const short = shortDay(date);
  return same(date, today) ? `Today · ${short}` : same(date, tmr) ? `Tomorrow · ${short}` : short;
}
const shortDay = (date) => `${date.toLocaleDateString([], { weekday: 'short' })} ${date.getDate()} ${date.toLocaleDateString([], { month: 'short' })}`;
// Just "Today", "Tomorrow" or "Thu 17 Dec": for rows that aren't under a day header.
export function dayShort(date) {
  const today = new Date();
  const d0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - d0) / 86400e3);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : shortDay(date);
}

// Departure-board clock: "06:00" plus "PM" on 12-hour phones (24-hour phones show "18:00").
export function clockParts(d) {
  const parts = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  // Older WebKit spells the AM/PM part "dayperiod".
  const pick = (t) => parts.find((x) => x.type.toLowerCase() === t.toLowerCase())?.value || '';
  return { hm: `${pick('hour')}:${pick('minute')}`, ap: pick('dayPeriod').toUpperCase() };
}
const clockHtml = (d) => { const c = clockParts(d); return `${esc(c.hm)}${c.ap ? `<small>${esc(c.ap)}</small>` : ''}`; };

const typeLabel = (it) => (it.type === 'mat' ? GI_NOGI[it.gi_nogi] : KINDS[it.kind]) || '';

const CAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg>';

// Gym colors for the Class Feed when you're in 2+ gyms: muted, never orange
// (orange means open mat / now). Each is 4.9:1 or more on the cream background.
// The class names match .mm-g0 … .mm-g5 in matmap.css.
export const GYM_COLORS = 6;
// saved: { gymId: colorIndex } from last time (stored by the caller). Gyms you
// already had keep their color; a new gym starts from its id and takes the next
// free color if that one is in use. Returns { classes: Map(id → 'mm-gN'), saved }
// (only your current gyms, so a gym you leave frees its color). 7+ gyms repeat colors.
export function gymColors(ids, saved = {}) {
  const keep = {};
  const used = new Set();
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const sorted = [...ids].sort();
  sorted.forEach((id) => {
    const c = saved?.[id];
    if (Number.isInteger(c) && c >= 0 && c < GYM_COLORS && !used.has(c)) { keep[id] = c; used.add(c); }
  });
  sorted.filter((id) => !(id in keep)).forEach((id) => {
    let c = hash(id) % GYM_COLORS;
    for (let i = 0; i < GYM_COLORS && used.has(c); i++) c = (c + 1) % GYM_COLORS;
    keep[id] = c;
    used.add(c);
  });
  return { classes: new Map(sorted.map((id) => [id, `mm-g${keep[id]}`])), saved: keep };
}

// One schedule row: [time | name + details | tag | add to calendar]. showDay: put the day in the details.
// gymClass: a color class from gymColors() (left bar), only when you're in 2+ gyms.
export function itemHtml(it, { showGym = true, showDay = false, gymClass = '' } = {}) {
  const sub = [showDay ? dayShort(it.start) : '', showGym ? it.gym.name : '', typeLabel(it),
    it.type === 'mat' ? fmtFee(it.fee) : it.instructor].filter(Boolean).join(' · ');
  const tag = it.type === 'mat'
    ? (it.cancelled ? '<span class="mm-tag off">Cancelled</span>' : '<span class="mm-tag mat">Open mat</span>')
    : '<span class="mm-tag">Class</span>';
  return `<div class="mm-srow${it.cancelled ? ' cancelled' : ''}${gymClass ? ` mm-gymbar ${gymClass}" data-gym="${esc(it.gym.id)}` : ''}">
    <div class="mm-time"><b>${clockHtml(it.start)}</b>${it.end ? `<span>→ ${clockHtml(it.end)}</span>` : ''}</div>
    <div class="mm-what"><b>${esc(it.title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
    <div class="mm-tagcol">${tag}</div>
    ${it.cancelled ? '<span class="mm-cal" aria-hidden="true"></span>' : `<a class="mm-cal" href="${icsHref(it)}" data-name="${esc(slug(`${it.title}-${it.gym.name}`))}" aria-label="Add ${esc(it.title)} to calendar" title="Add to calendar">${CAL_ICON}</a>`}
  </div>`;
}

// A link that opens MatMap on this gym (for a gym's group chat).
export const gymShareUrl = (id) => `${location.origin}${location.pathname}#/gym/${id}`;

// Phone share sheet when there is one; otherwise copy the link.
export async function shareGym(id, name) {
  const url = gymShareUrl(id);
  const text = `${name} on MatMap: class schedule and open mats. Tap Request to join; once the gym approves you, you'll see its announcements.`;
  if (navigator.share) {
    try { await navigator.share({ title: `${name} on MatMap`, text, url }); return; }
    catch (e) { if (e?.name === 'AbortError') return; } // closed the share sheet
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied. Paste it in your gym chat.');
  } catch {
    window.prompt('Copy this link:', url);
  }
}

// Directions / call / website links for a gym.
export function gymLinks(g) {
  const where = [g.address, g.city, g.state, g.zip].filter(Boolean).join(', ');
  const maps = `https://maps.apple.com/?q=${encodeURIComponent(g.name)}&ll=${g.lat},${g.lng}`;
  const tel = (g.phone || '').replace(/[^\d+]/g, '');
  const web = safeUrl(g.website);
  return { where, maps, tel, web };
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'matmap-event';

// ── .ics (opens the "Add to Calendar" screen on iPhone) ──────
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n|\r/g, '\\n').replace(/([,;])/g, '\\$1');
const icsUtc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function icsHref(it) {
  const end = it.end || new Date(it.start.getTime() + (it.type === 'mat' ? 2 : 1) * 3600e3);
  const { where } = gymLinks(it.gym);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MatMap//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${it.id}-${icsUtc(it.start)}@matmap`,
    `DTSTAMP:${icsUtc(new Date())}`,
    `DTSTART:${icsUtc(it.start)}`,
    `DTEND:${icsUtc(end)}`,
    `SUMMARY:${icsText(`${it.title} · ${it.gym.name}`)}`,
    where ? `LOCATION:${icsText(where)}` : '',
    `DESCRIPTION:${icsText([typeLabel(it), it.type === 'mat' ? fmtFee(it.fee) : it.instructor, it.details].filter(Boolean).join('\n'))}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.map(fold).join('\r\n'))}`;
}

// Calendar files want lines of at most 75 bytes; longer ones continue after CRLF + space.
function fold(line) {
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}
