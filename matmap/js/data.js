// Verified gyms with their weekly classes and upcoming open mats.
// Works logged out: the database only returns rows for verified gyms.
import { supabase } from '../../js/supabase.js';
import { PUBLIC_COLS } from '../../js/gym-form.js';
import { startOfToday } from '../../js/ui.js';

const FRESH_MS = 60_000;
let cache = null;
let loadedAt = 0;

export function invalidate() { cache = null; }

export function loadAll({ force = false } = {}) {
  if (!force && cache && Date.now() - loadedAt < FRESH_MS) return cache;
  const until = new Date(Date.now() + 8 * 86400e3).toISOString();
  cache = Promise.all([
    supabase.from('schools').select(PUBLIC_COLS).eq('status', 'verified').order('name'),
    supabase.from('classes')
      .select('id,school_id,title,day_of_week,start_time,end_time,kind,instructor')
      .eq('active', true).order('start_time'),
    supabase.from('open_mats')
      .select('id,school_id,starts_at,ends_at,title,details,gi_nogi,drop_in_fee_cents,status')
      .gte('starts_at', startOfToday()).lte('starts_at', until).order('starts_at'),
  ]).then(([s, c, o]) => {
    const err = s.error || c.error || o.error;
    if (err) throw err;
    // Signed-in gym staff can also read their own unverified gym's rows: drop them here.
    const gyms = (s.data || []).filter((g) => g.lat != null && g.lng != null);
    const ids = new Set(gyms.map((g) => g.id));
    loadedAt = Date.now();
    return {
      gyms,
      byId: new Map(gyms.map((g) => [g.id, g])),
      classes: (c.data || []).filter((x) => ids.has(x.school_id)),
      mats: (o.data || []).filter((x) => ids.has(x.school_id)),
    };
  });
  cache.catch(() => { cache = null; });
  return cache;
}

// Everything happening in the next `days` days (today first), as
// [{ date, items: [{ type: 'class'|'mat', gym, start: Date, end: Date|null, ... }] }].
export function upcoming({ byId, classes, mats }, { only = null, days = 7 } = {}) {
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
        kind: c.kind, instructor: c.instructor });
    }
    for (const m of mats) {
      const start = new Date(m.starts_at);
      if (start < date || start >= next || !keep(m.school_id)) continue;
      const end = m.ends_at ? new Date(m.ends_at) : null;
      if ((end || new Date(start.getTime() + 3 * 3600e3)) < now) continue;
      items.push({ type: 'mat', id: m.id, gym: byId.get(m.school_id), start, end, title: m.title || 'Open mat',
        gi_nogi: m.gi_nogi, fee: m.drop_in_fee_cents, details: m.details, cancelled: m.status === 'cancelled' });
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
