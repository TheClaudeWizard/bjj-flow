// Is the signed-in person running a gym? Drives the "Manage my gym" links
// and follows their own verified gym once, so it shows on the Classes tab.
// Visitors and plain members get an empty list: nothing changes for them.
import { supabase } from '../../js/supabase.js';
import { clearMe } from '../../js/state.js';
import { mySchools } from '../../js/gym-form.js';
import { get, set, follows } from './store.js';

let current = Promise.resolve([]);
const listeners = new Set();

// Gyms this person can manage (active owner or coach), as { id, name, status, … }.
export const managedGyms = () => current;
export function onOwnerChange(fn) { listeners.add(fn); }

async function load() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const rows = await mySchools();
  return rows.filter((r) => r.status === 'active' && ['owner', 'coach'].includes(r.role)).map((r) => r.school);
}

export function refreshOwner() {
  const p = load().catch((e) => { console.warn('owner check failed', e); return []; });
  current = p;
  p.then((gyms) => {
    if (p !== current) return; // a newer check started
    const followed = autoFollow(gyms);
    listeners.forEach((fn) => fn(gyms, followed));
  });
  return p;
}

// Follow each verified gym you run, once. If you unfollow it later, it stays unfollowed.
function autoFollow(gyms) {
  const doneRaw = get('auto-followed', []);
  const done = Array.isArray(doneRaw) ? doneRaw : [];
  const list = follows();
  const add = gyms.filter((g) => g.status === 'verified' && !done.includes(g.id)).map((g) => g.id);
  if (!add.length) return false;
  set('follows', [...new Set([...list, ...add])]);
  set('auto-followed', [...done, ...add]);
  return true;
}

supabase.auth.onAuthStateChange((event) => {
  if (['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) {
    clearMe();
    // Don't await Supabase inside this callback (it can deadlock): defer.
    setTimeout(refreshOwner, 0);
  }
});
