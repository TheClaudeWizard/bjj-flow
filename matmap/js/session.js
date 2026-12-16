// Who is signed in, their profile, and their gyms. One place for every tab.
// Visitors (signed out) get { user: null }.
import { supabase } from '../../js/supabase.js';
import { clearMe } from '../../js/state.js';

let current = null;
const listeners = new Set();

export function onSession(fn) { listeners.add(fn); }

// { user, profile, birthdate, gyms: [{ school_id, role, status, school: {id,name,status,city,state} }] }
export function session({ fresh = false } = {}) {
  if (!current || fresh) {
    const p = load();
    current = p;
    p.catch(() => { if (current === p) current = null; });
  }
  return current;
}

export function refresh() {
  clearMe();
  const p = session({ fresh: true });
  p.then((s) => { if (p === current) listeners.forEach((fn) => fn(s)); }).catch(() => {});
  return p;
}

async function load() {
  const { data: { session: auth } } = await supabase.auth.getSession();
  if (!auth) return { user: null, profile: null, birthdate: null, gyms: [] };
  const uid = auth.user.id;
  const [p, pp, m] = await Promise.all([
    supabase.from('profiles').select('id,username,display_name,belt,stripes,is_minor,banned_at,ban_reason,belt_set_by,belt_set_school,belt_set_at').eq('id', uid).maybeSingle(),
    supabase.from('profile_private').select('birthdate').eq('user_id', uid).maybeSingle(),
    supabase.from('school_members').select('school_id,role,status,school:schools(id,name,status,city,state)').eq('user_id', uid),
  ]);
  const err = p.error || pp.error || m.error;
  if (err) throw err;
  // Name of the gym that set your belt, if you're no longer in it.
  let beltGymName = null;
  const bs = p.data?.belt_set_school;
  if (p.data?.belt_set_by === 'gym' && bs && !(m.data || []).some((r) => r.school_id === bs && r.school)) {
    const { data } = await supabase.from('schools').select('name').eq('id', bs).maybeSingle();
    beltGymName = data?.name || null;
  }
  return {
    user: auth.user,
    beltGymName,
    profile: p.data,
    birthdate: pp.data?.birthdate || null,
    gyms: (m.data || []).filter((r) => r.school),
  };
}

// Helpers on a loaded session.
export const isReady = (s) => !!(s?.user && s.birthdate && s.profile?.username);
export const activeGyms = (s) => (s?.gyms || []).filter((r) => r.status === 'active');
// MatMap has no coach role: only owners manage a gym.
export const ownedGyms = (s) => activeGyms(s).filter((r) => r.role === 'owner');
export const membership = (s, schoolId) => (s?.gyms || []).find((r) => r.school_id === schoolId) || null;

supabase.auth.onAuthStateChange((event) => {
  if (['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) {
    // Don't await Supabase inside this callback (it can deadlock): defer.
    setTimeout(refresh, 0);
  }
});
