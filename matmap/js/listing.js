// How a class / open mat looks in MatMap, plus its "Add to Calendar" file.
import { esc, KINDS, GI_NOGI, fmtFee, safeUrl, toast } from '../../js/ui.js';

export const fmtClock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function dayLabel(date) {
  const today = new Date();
  const tmr = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const long = date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  return same(date, today) ? `Today · ${long}` : same(date, tmr) ? `Tomorrow · ${long}` : long;
}

const typeLabel = (it) => (it.type === 'mat' ? GI_NOGI[it.gi_nogi] : KINDS[it.kind]) || '';

export function itemHtml(it, { showGym = true } = {}) {
  const time = `${fmtClock(it.start)}${it.end ? `–${fmtClock(it.end)}` : ''}`;
  const sub = [showGym ? it.gym.name : '', typeLabel(it), it.type === 'mat' ? fmtFee(it.fee) : it.instructor]
    .filter(Boolean).join(' · ');
  return `<div class="item mm-item ${it.cancelled ? 'cancelled' : ''}">
    <div class="item-main">
      <b>${esc(time)}</b> ${esc(it.title)}
      ${it.type === 'mat' ? `<span class="pill ${it.cancelled ? 'red' : 'green'}">${it.cancelled ? 'Cancelled' : 'Open mat'}</span>`
        : '<span class="pill blue">Scheduled class</span>'}
      <div class="small left">${esc(sub)}</div>
    </div>
    ${it.cancelled ? '' : `<a class="mini mm-cal" href="${icsHref(it)}" data-name="${esc(slug(`${it.title}-${it.gym.name}`))}" aria-label="Add ${esc(it.title)} to calendar">+ Calendar</a>`}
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
