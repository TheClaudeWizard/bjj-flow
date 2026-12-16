// How a class / open mat looks in MatMap, plus its "Add to Calendar" file.
import { esc, KINDS, GI_NOGI, fmtFee, safeUrl } from '../../js/ui.js';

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
      ${it.type === 'mat' ? `<span class="pill ${it.cancelled ? 'red' : 'green'}">${it.cancelled ? 'Cancelled' : 'Open mat'}</span>` : ''}
      <div class="small left">${esc(sub)}</div>
    </div>
    ${it.cancelled ? '' : `<a class="mini mm-cal" href="${icsHref(it)}" aria-label="Add ${esc(it.title)} to calendar">+ Calendar</a>`}
  </div>`;
}

// Directions / call / website links for a gym.
export function gymLinks(g) {
  const where = [g.address, g.city, g.state, g.zip].filter(Boolean).join(', ');
  const maps = `https://maps.apple.com/?q=${encodeURIComponent(g.name)}&ll=${g.lat},${g.lng}`;
  const tel = (g.phone || '').replace(/[^\d+]/g, '');
  const web = safeUrl(g.website);
  return { where, maps, tel, web };
}

// ── .ics (opens the "Add to Calendar" screen on iPhone) ──────
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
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
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join('\r\n'))}`;
}
