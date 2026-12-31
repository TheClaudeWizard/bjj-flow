// Verified gyms with their weekly classes and upcoming open mats.
// Works logged out: the database only returns rows for verified gyms.
import { supabase } from '../../js/supabase.js';
import { PUBLIC_COLS } from '../../js/gym-form.js';
import { startOfToday, ymd, matSessions } from '../../js/ui.js';

const FRESH_MS = 60_000;
let cache = null;
let loadedAt = 0;

export function invalidate() { cache = null; }

// Test gyms stay off MatMap's public map (they still show in the full app).
// A gym counts as a test gym when its name starts with "test" + "_", "-",
// a space or the end, e.g. "test_Gym", "Test gym", "TEST". ("Testa BJJ" is fine.)
export const isTestGym = (g) => /^test(?:[\s_-]|$)/i.test((g?.name || '').trim());

export function loadAll({ force = false } = {}) {
  if (!force && cache && Date.now() - loadedAt < FRESH_MS) return cache;
  const p = fetchGyms(null).then((d) => { loadedAt = Date.now(); return d; });
  cache = p;
  p.catch(() => { if (cache === p) cache = null; });
  return p;
}

// Your own gyms for the Class Feed (test gyms included, so testing works).
export function loadGyms(ids) {
  return ids.length ? fetchGyms(ids) : Promise.resolve({ gyms: [], byId: new Map(), classes: [], mats: [], skips: new Set() });
}

async function fetchGyms(ids) {
  const until = new Date(Date.now() + 8 * 86400e3).toISOString();
  let s = supabase.from('schools').select(PUBLIC_COLS).eq('status', 'verified').order('name');
  let c = supabase.from('classes').select('id,school_id,title,day_of_week,start_time,end_time,kind,instructor')
    .eq('active', true).order('start_time');
  // One-off open mats in the window, plus weekly series that started earlier (0030).
  let o = supabase.from('open_mats')
    .select('id,school_id,starts_at,ends_at,title,details,gi_nogi,drop_in_fee_cents,status,repeat_days,repeat_until')
    .or(`starts_at.gte."${startOfToday()}",and(repeat_days.not.is.null,status.eq.scheduled,or(repeat_until.is.null,repeat_until.gte.${ymd(new Date())}))`)
    .lte('starts_at', until).order('starts_at');
  // Skipped dates of classes and open mat series.
  const today = new Date();
  let k = supabase.from('schedule_skips').select('class_id,open_mat_id,skip_date')
    .gte('skip_date', ymd(today)).lte('skip_date', ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 8)));
  if (ids) { s = s.in('id', ids); c = c.in('school_id', ids); o = o.in('school_id', ids); k = k.in('school_id', ids); }
  const [sr, cr, or, kr] = await Promise.all([s, c, o, k]);
  const err = sr.error || cr.error || or.error;
  if (err) throw err;
  // Signed-in gym staff can also read their own unverified gym's rows: drop them here.
  const gyms = (sr.data || []).filter((g) => g.lat != null && g.lng != null && (ids || !isTestGym(g)));
  const keep = new Set(gyms.map((g) => g.id));
  return {
    gyms,
    byId: new Map(gyms.map((g) => [g.id, g])),
    classes: (cr.data || []).filter((x) => keep.has(x.school_id)),
    // A cancelled weekly series drops off schedules (a cancelled one-off still shows once).
    mats: (or.data || []).filter((x) => keep.has(x.school_id) && (!x.repeat_until || x.repeat_until >= ymd(today))
      && !(x.repeat_days?.length && x.status === 'cancelled')),
    // "c:<class id>:<date>" / "m:<open mat id>:<date>". A failed skips load just shows no skips.
    skips: new Set((kr.error ? [] : kr.data || []).map((x) => (x.class_id ? `c:${x.class_id}` : `m:${x.open_mat_id}`) + `:${x.skip_date}`)),
  };
}

// Everything happening in the next `days` days (today first), as
// [{ date, items: [{ type: 'class'|'mat', gym, start: Date, end: Date|null, ... }] }].
export function upcoming({ byId, classes, mats, skips = new Set() }, { only = null, days = 7 } = {}) {
  const keep = (id) => (only ? only.includes(id) : true) && byId.has(id);
  const now = new Date();
  const out = [];
  for (let d = 0; d < days; d++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    const items = [];
    for (const c of classes) {
      if (c.day_of_week !== date.getDay() || !keep(c.school_id)) continue;
      const start = atTime(date, c.start_time);
      const end = c.end_time ? atTime(date, c.end_time) : null;
      if ((end || new Date(start.getTime() + 90 * 60e3)) < now) continue; // already over today
      items.push({ type: 'class', id: c.id, gym: byId.get(c.school_id), start, end, title: c.title,
        kind: c.kind, instructor: c.instructor, cancelled: skips.has(`c:${c.id}:${ymd(date)}`) });
    }
    for (const m of mats) {
      if (!keep(m.school_id)) continue;
      // One-off: its own date. Weekly series: each matching weekday (0030).
      for (const { start, end } of matSessions(m, date, next)) {
        if ((end || new Date(start.getTime() + 3 * 3600e3)) < now) continue;
        items.push({ type: 'mat', id: m.id, gym: byId.get(m.school_id), start, end, title: m.title || 'Open mat',
          gi_nogi: m.gi_nogi, fee: m.drop_in_fee_cents, details: m.details,
          cancelled: m.status === 'cancelled' || skips.has(`m:${m.id}:${ymd(date)}`) });
      }
    }
    items.sort((a, b) => a.start - b.start);
    if (items.length) out.push({ date, items });
  }
  return out;
}

// A class's "18:30:00" on a given day, in the phone's time zone.
function atTime(day, t) {
  const [h, m] = t.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
}
