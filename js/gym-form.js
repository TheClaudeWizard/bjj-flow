// Gym form + edit screen + "my gyms", shared by the full app and MatMap.
// Keep this free of feed/posts imports so MatMap stays small.
import { supabase } from './supabase.js';
import { me } from './state.js';
import { geocode, pinPicker } from './geo.js';
import { esc, setMsg, busy, friendlyError, formData, blank, safeUrl, options } from './ui.js';

// Columns logged-out visitors are allowed to read (see 0003_schools.sql).
export const PUBLIC_COLS = 'id,name,slug,description,logo_path,address,city,state,zip,lat,lng,phone,website,instagram,status,verified_at,created_at';

// Signed-in users read the public columns + roster_visibility. The owner,
// staff and admin also get the review note through school_private().
export async function loadSchool(id) {
  const { user } = await me();
  const res = await supabase.from('schools').select(user ? `${PUBLIC_COLS},roster_visibility` : PUBLIC_COLS)
    .eq('id', id).maybeSingle();
  if (user && res.data && res.data.status !== 'verified') {
    const { data: extra } = await supabase.rpc('school_private', { p_school: id });
    if (extra?.[0]) Object.assign(res.data, extra[0]);
  }
  return res;
}

// ── Shared form for submit + edit ─────────────────────────────
const FIND_LABEL = '📍 Find on map';
// findLabel: the "Find on map" button's text (MatMap passes one without the emoji).
export function schoolForm(s = {}, { edit = false, roster = true, findLabel = FIND_LABEL } = {}) {
  return `<form id="f">
    <label for="name">Gym name</label>
    <input id="name" name="name" required minlength="2" maxlength="80" value="${esc(s.name)}">
    <label for="address">Street address</label>
    <input id="address" name="address" maxlength="200" autocomplete="street-address" value="${esc(s.address)}">
    <div class="row">
      <div><label for="city">City</label><input id="city" name="city" required maxlength="80" value="${esc(s.city)}"></div>
      <div class="w-s"><label for="state">State</label><input id="state" name="state" required maxlength="40" value="${esc(s.state || 'OK')}"></div>
    </div>
    <label for="zip">ZIP</label>
    <input id="zip" name="zip" inputmode="numeric" maxlength="12" value="${esc(s.zip)}">
    <button type="button" class="btn ghost" id="find">${esc(findLabel)}</button>
    <div id="pinbox" class="pinbox" hidden>
      <div id="pinmap" class="pinmap"></div>
      <p class="small left">Drag the pin (or tap the map) to put it on the front door.</p>
    </div>
    <p class="small left">Proof it's a real gym (at least one helps us verify you faster):</p>
    <label for="website">Website</label>
    <input id="website" name="website" inputmode="url" autocapitalize="off" maxlength="200" value="${esc(s.website)}">
    <label for="instagram">Instagram</label>
    <input id="instagram" name="instagram" autocapitalize="off" maxlength="60" placeholder="@yourgym" value="${esc(s.instagram)}">
    <label for="phone">Phone</label>
    <input id="phone" name="phone" type="tel" maxlength="30" value="${esc(s.phone)}">
    <label for="description">About the gym</label>
    <textarea id="description" name="description" maxlength="1000">${esc(s.description)}</textarea>
    ${edit && roster ? `<label for="roster_visibility">Who can see the adult member list?</label>
      <select id="roster_visibility" name="roster_visibility">${options(
        { staff_only: 'Staff only', members: 'Members can see adult members' }, s.roster_visibility)}</select>
      <p class="small left">Kids on the roster are always staff only.</p>` : ''}
    <button class="btn" type="submit">${edit ? 'Save' : 'Submit for review'}</button>
    <div class="msg"></div>
  </form>`;
}

export function wireForm(root, pin, onSubmit, { locked = false, findLabel = FIND_LABEL } = {}) {
  let picker = null;
  const showPicker = async () => {
    root.querySelector('#pinbox').hidden = false;
    if (picker) return picker.move(pin);
    picker = await pinPicker(root.querySelector('#pinmap'), pin, (p) => Object.assign(pin, p));
  };
  if (pin.lat != null && !locked) showPicker().catch(() => {});

  if (locked) root.querySelector('#find').hidden = true;
  root.querySelector('#find').onclick = async (e) => {
    const f = formData(root.querySelector('#f'));
    if (!f.city) return setMsg(root, 'Fill in at least the city first.');
    busy(e.target, true, 'Looking up…');
    try {
      const hit = await geocode(f);
      if (!hit) { setMsg(root, "Couldn't find that address. Check it, or drag the pin by hand."); }
      else setMsg(root, '', 'ok');
      Object.assign(pin, hit || (pin.lat != null ? pin : { lat: 35.915, lng: -94.97 }));
      await showPicker();
    } catch (err) {
      setMsg(root, friendlyError(err));
    } finally {
      busy(e.target, false, findLabel);
    }
  };

  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    if (pin.lat == null) return setMsg(root, 'Tap "Find on map" and check the pin first.');
    const f = formData(e.target);
    const row = {
      name: f.name, address: blank(f.address), city: blank(f.city), state: blank(f.state),
      zip: blank(f.zip), phone: blank(f.phone), description: blank(f.description),
      website: f.website ? safeUrl(f.website) || null : null,
      instagram: f.instagram ? f.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, '') : null,
      lat: pin.lat, lng: pin.lng,
    };
    if (f.roster_visibility) row.roster_visibility = f.roster_visibility;
    const btn = e.target.querySelector('button[type=submit]');
    const label = btn.textContent;
    busy(btn, true, 'Saving…');
    try { await onSubmit(row); } catch (err) { setMsg(root, friendlyError(err)); }
    busy(btn, false, label);
  };
}

// ── #/school/:id/edit ─────────────────────────────────────────
// roster: false hides the member-list setting (MatMap has no members).
// brand: who to contact about locked fields.
export async function editView(root, [id], ctx, { roster = true, brand = 'BJJ Flow', findLabel = FIND_LABEL } = {}) {
  ctx.title('Edit gym');
  const { data: s, error } = await loadSchool(id);
  if (!ctx.alive()) return;
  if (error || !s) { root.innerHTML = `<p class="sub">${esc(error ? friendlyError(error) : 'Gym not found.')}</p>`; return; }
  // Verified gyms: name, address and map pin can only be changed by BJJ Flow.
  const locked = s.status === 'verified';
  const LOCKED = ['name', 'address', 'city', 'state', 'zip', 'lat', 'lng'];
  root.innerHTML = `${locked ? `<div class="banner">Name, address and map pin are locked on verified gyms. To change them, contact ${esc(brand)}.</div>` : ''}
    ${schoolForm(s, { edit: true, roster, findLabel })}`;
  if (locked) LOCKED.forEach((n) => { const el = root.querySelector(`#${n}`); if (el) el.disabled = true; });
  const pin = { lat: s.lat, lng: s.lng };
  wireForm(root, pin, async (row) => {
    if (locked) LOCKED.forEach((k) => delete row[k]);
    const { error: e2 } = await supabase.from('schools').update(row).eq('id', id);
    if (e2) throw e2;
    ctx.go(`#/school/${id}`, { replace: true });
  }, { locked, findLabel });
}

// For the Account tab: gyms I own, coach at, belong to or asked to join.
export async function mySchools() {
  const { user } = await me();
  if (!user) return [];
  const { data } = await supabase.from('school_members')
    .select('role,status,school:schools(id,name,status,city,state)')
    .eq('user_id', user.id).neq('status', 'removed');
  return (data || []).filter((r) => r.school);
}
