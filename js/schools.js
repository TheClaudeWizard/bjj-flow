// School screens: submit a gym, the gym page, edit gym details.
import { supabase } from './supabase.js';
import { me, isReady } from './state.js';
import { geocode, pinPicker } from './geo.js';
import { postsQuery, loadPosts, renderPosts } from './posts.js';
import { report } from './report.js';
import {
  esc, setMsg, busy, friendlyError, formData, blank, safeUrl,
  DAYS, KINDS, GI_NOGI, fmtTime, fmtWhen, fmtFee, options,
  startOfToday, matOver, errorBox,
} from './ui.js';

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
function schoolForm(s = {}, { edit = false } = {}) {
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
    <button type="button" class="btn ghost" id="find">📍 Find on map</button>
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
    ${edit ? `<label for="roster_visibility">Who can see the adult member list?</label>
      <select id="roster_visibility" name="roster_visibility">${options(
        { staff_only: 'Staff only', members: 'Members can see adult members' }, s.roster_visibility)}</select>
      <p class="small left">Kids on the roster are always staff only.</p>` : ''}
    <button class="btn" type="submit">${edit ? 'Save' : 'Submit for review'}</button>
    <div class="msg"></div>
  </form>`;
}

function wireForm(root, pin, onSubmit, { locked = false } = {}) {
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
      busy(e.target, false, '📍 Find on map');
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

// ── #/submit ──────────────────────────────────────────────────
export async function submitView(root, _params, ctx) {
  ctx.title('Add your gym');
  const { user, profile } = await me();
  if (!ctx.alive()) return;
  if (!user || !isReady(profile)) {
    root.innerHTML = `<p class="sub">Sign in and finish your profile on the Account tab first.</p>
      <button class="btn" id="go">Go to Account</button>`;
    root.querySelector('#go').onclick = () => ctx.tab('account');
    return;
  }
  if (profile.is_minor) {
    root.innerHTML = '<p class="sub">Only adults can submit a gym.</p>';
    return;
  }
  root.innerHTML = `<p class="sub">We check every gym before it goes on the map. Until then it's only visible to you.</p>
    ${schoolForm()}`;
  const pin = { lat: null, lng: null };
  wireForm(root, pin, async (row) => {
    const { data, error } = await supabase.from('schools').insert(row).select('id').single();
    if (error) throw error;
    ctx.go(`#/school/${data.id}`, { replace: true });
  });
}

// ── #/school/:id/edit ─────────────────────────────────────────
export async function editView(root, [id], ctx) {
  ctx.title('Edit gym');
  const { data: s, error } = await loadSchool(id);
  if (!ctx.alive()) return;
  if (error || !s) { root.innerHTML = `<p class="sub">${esc(error ? friendlyError(error) : 'Gym not found.')}</p>`; return; }
  // Verified gyms: name, address and map pin can only be changed by BJJ Flow.
  const locked = s.status === 'verified';
  const LOCKED = ['name', 'address', 'city', 'state', 'zip', 'lat', 'lng'];
  root.innerHTML = `${locked ? '<div class="banner">Name, address and map pin are locked on verified gyms. To change them, contact BJJ Flow.</div>' : ''}
    ${schoolForm(s, { edit: true })}`;
  if (locked) LOCKED.forEach((n) => { const el = root.querySelector(`#${n}`); if (el) el.disabled = true; });
  const pin = { lat: s.lat, lng: s.lng };
  wireForm(root, pin, async (row) => {
    if (locked) LOCKED.forEach((k) => delete row[k]);
    const { error: e2 } = await supabase.from('schools').update(row).eq('id', id);
    if (e2) throw e2;
    ctx.go(`#/school/${id}`, { replace: true });
  }, { locked });
}

// ── #/school/:id ──────────────────────────────────────────────
export async function schoolView(root, [id], ctx) {
  ctx.title('Gym');
  root.innerHTML = '<p class="sub">Loading…</p>';
  const { user, profile } = await me();
  // From midnight today (phone's time zone), so today's open mats still show.
  const since = startOfToday();
  const [sRes, cRes, oRes, tRes, mRes] = await Promise.all([
    loadSchool(id),
    supabase.from('classes').select('*').eq('school_id', id).eq('active', true)
      .order('day_of_week').order('start_time'),
    supabase.from('open_mats').select('*').eq('school_id', id).gte('starts_at', since)
      .order('starts_at').limit(20),
    supabase.rpc('school_has_tier', { p_school: id }),
    user ? supabase.from('school_members').select('id,role,status')
      .eq('school_id', id).eq('user_id', user.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (!ctx.alive()) return;
  const s = sRes.data;
  if (sRes.error || !s) {
    root.innerHTML = `<p class="sub">${esc(sRes.error ? friendlyError(sRes.error) : "This gym isn't available.")}</p>`;
    return;
  }
  ctx.title(s.name);
  const mine = mRes.data;
  const isStaff = mine?.status === 'active' && ['coach', 'owner'].includes(mine.role);
  const isAdmin = profile?.role === 'admin';
  const canPublish = isStaff && s.status === 'verified' && tRes.data === true;
  const classes = cRes.data || [];
  const mats = oRes.data || [];
  if (tRes.error) console.error('school_has_tier', tRes.error);
  if (mRes.error) console.error('school_members', mRes.error);

  const statusBanner = {
    pending: '⏳ <b>Pending review.</b> Only you (and the admin) can see this gym until it\'s verified.',
    rejected: `✖ <b>Not approved.</b> ${esc(s.verification_notes || '')}`,
    suspended: `⚠ <b>Suspended.</b> ${esc(s.verification_notes || '')}`,
  }[s.status];

  const web = safeUrl(s.website);
  const tel = (s.phone || '').replace(/[^\d+]/g, '');
  const where = [s.address, s.city, s.state, s.zip].filter(Boolean).join(', ');
  const mapsLink = s.lat != null
    ? `https://maps.apple.com/?q=${encodeURIComponent(s.name)}&ll=${s.lat},${s.lng}`
    : `https://maps.apple.com/?q=${encodeURIComponent(where)}`;

  const byDay = DAYS.map((d, i) => [d, classes.filter((c) => c.day_of_week === i)]).filter(([, l]) => l.length);

  root.innerHTML = `
    ${statusBanner ? `<div class="banner">${statusBanner}</div>` : ''}
    <div class="card">
      <div class="name">${esc(s.name)} ${s.status === 'verified' ? '<span class="verified" title="Verified">✔</span>' : ''}</div>
      <div class="handle">${esc([s.city, s.state].filter(Boolean).join(', '))}</div>
      ${s.description ? `<div class="bio">${esc(s.description)}</div>` : ''}
      <div class="links">
        ${where ? `<a href="${esc(mapsLink)}" target="_blank" rel="noopener">📍 ${esc(where)}</a>` : ''}
        ${tel ? `<a href="tel:${esc(tel)}">📞 ${esc(s.phone)}</a>` : ''}
        ${web ? `<a href="${esc(web)}" target="_blank" rel="noopener">🌐 ${esc(web.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>` : ''}
        ${s.instagram ? `<a href="https://instagram.com/${encodeURIComponent(s.instagram)}" target="_blank" rel="noopener">📷 @${esc(s.instagram)}</a>` : ''}
      </div>
    </div>

    <h2>Open mats</h2>
    ${oRes.error ? errorBox('open mats', oRes.error) : mats.length ? mats.map((m) => `<div class="item ${m.status === 'cancelled' || matOver(m) ? 'cancelled' : ''}">
        <div class="item-main"><b>${esc(fmtWhen(m.starts_at))}</b>${m.status === 'cancelled' ? ' <span class="pill red">Cancelled</span>' : matOver(m) ? ' <span class="pill">Ended</span>' : ''}
          <div class="small left">${esc([m.title, GI_NOGI[m.gi_nogi], fmtFee(m.drop_in_fee_cents)].filter(Boolean).join(' · '))}</div>
          ${m.details ? `<div class="small left">${esc(m.details)}</div>` : ''}</div>
      </div>`).join('') : '<p class="sub">No upcoming open mats.</p>'}

    <h2>Schedule</h2>
    ${cRes.error ? errorBox('the schedule', cRes.error) : byDay.length ? byDay.map(([d, list]) => `<div class="day"><div class="day-name">${d}</div>
        ${list.map((c) => `<div class="item"><div class="item-main"><b>${esc(fmtTime(c.start_time))}${c.end_time ? `–${esc(fmtTime(c.end_time))}` : ''}</b> ${esc(c.title)}
          <div class="small left">${esc([KINDS[c.kind], c.instructor].filter(Boolean).join(' · '))}</div></div></div>`).join('')}
      </div>`).join('') : '<p class="sub">No classes posted.</p>'}

    ${user ? '<h2>Posts</h2><div id="gposts"><p class="small left">Loading…</p></div>' : ''}

    <div id="join"></div>
    ${user && !isStaff && s.status === 'verified' ? '<button class="link red" id="repgym">Report this gym</button>' : ''}
    ${isStaff ? `<h2>Staff tools</h2>
      ${!canPublish ? `<p class="sub">${s.status !== 'verified'
        ? 'Schedule and open mats unlock once the gym is verified.'
        : 'Schedule and open mats need the School plan. Founding gyms get it free during the beta.'}</p>` : ''}
      <div class="menu">
        ${s.status === 'verified' ? `<a href="#/compose/${id}">Post as the gym</a>` : ''}
        <a href="#/school/${id}/edit">Edit gym details</a>
        ${canPublish ? `<a href="#/school/${id}/schedule">Class schedule</a><a href="#/school/${id}/openmats">Open mats</a>` : ''}
        <a href="#/school/${id}/members">Members &amp; join requests</a>
        <a href="#/school/${id}/roster">Roster (staff only)</a>
      </div>` : isAdmin ? `<h2>Admin</h2>
      <div class="menu">
        <a href="#/school/${id}/members">Members (read only)</a>
        <a href="#/school/${id}/roster">Roster (read only)</a>
        <a href="#/admin">Review gyms</a>
      </div>` : ''}`;

  renderJoin(root.querySelector('#join'), { s, user, profile, mine, ctx, id });
  root.querySelector('#repgym')?.addEventListener('click', (e) => {
    report('school', id, 'gym').then((ok) => { if (ok) e.target.remove(); });
  });

  // The gym's own posts (public ones, plus members-only if you're a member).
  if (user) {
    const { posts, error } = await loadPosts(postsQuery().eq('school_id', id).limit(10));
    const el = root.querySelector('#gposts');
    if (!ctx.alive() || !el) return;
    if (error) el.innerHTML = errorBox('gym posts', error);
    else if (!posts.length) el.innerHTML = '<p class="sub">No posts yet.</p>';
    else renderPosts(el, posts);
  }
}

function renderJoin(el, { s, user, profile, mine, ctx, id }) {
  if (s.status !== 'verified') return;
  if (!user || !isReady(profile)) {
    el.innerHTML = `<button class="btn ghost" id="signin">Sign in to join this gym</button>`;
    el.querySelector('#signin').onclick = () => ctx.tab('account');
    return;
  }
  if (mine?.role === 'owner') return;
  if (mine?.status === 'active') {
    el.innerHTML = `<p class="small">You're a ${esc(mine.role)} here.</p>
      ${s.roster_visibility === 'members' ? `<div class="menu"><a href="#/school/${id}/members">Members</a></div>` : ''}
      <button class="link" id="leave">Leave this gym</button>`;
  } else if (mine?.status === 'requested') {
    el.innerHTML = `<p class="small">Join request sent. A coach will approve it.</p>
      <button class="link" id="leave">Cancel request</button>`;
  } else if (mine?.status === 'removed') {
    el.innerHTML = '';
    return;
  } else {
    el.innerHTML = '<button class="btn" id="joinbtn">Request to join</button><div class="msg"></div>';
  }
  const join = el.querySelector('#joinbtn');
  if (join) join.onclick = async () => {
    busy(join, true, 'Sending…');
    const { error } = await supabase.from('school_members').insert({ school_id: id });
    if (error) { busy(join, false, 'Request to join'); return setMsg(el, friendlyError(error)); }
    ctx.reload();
  };
  const leave = el.querySelector('#leave');
  if (leave) leave.onclick = async () => {
    if (!confirm('Are you sure?')) return;
    const { error } = await supabase.from('school_members').delete().eq('id', mine.id);
    if (error) return alert(friendlyError(error));
    ctx.reload();
  };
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
