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

// One schedule row: [time | name + details | tag | add to calendar]. showDay: put the day in the details.
export function itemHtml(it, { showGym = true, showDay = false } = {}) {
  const sub = [showDay ? dayShort(it.start) : '', showGym ? it.gym.name : '', typeLabel(it),
    it.type === 'mat' ? fmtFee(it.fee) : it.instructor].filter(Boolean).join(' · ');
  const tag = it.type === 'mat'
    ? (it.cancelled ? '<span class="mm-tag off">Cancelled</span>' : '<span class="mm-tag mat">Open mat</span>')
    : '<span class="mm-tag">Class</span>';
  return `<div class="mm-srow${it.cancelled ? ' cancelled' : ''}">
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
  const text = `${name} on MatMap: see the class schedule and open mats. Tap Follow to keep them on your Classes tab.`;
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
