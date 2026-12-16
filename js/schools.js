// School screens: submit a gym, the gym page, edit gym details.
// The form, edit screen and mySchools() live in gym-form.js (shared with MatMap).
export { PUBLIC_COLS, loadSchool, editView, mySchools } from './gym-form.js';
import { supabase } from './supabase.js';
import { me, isReady } from './state.js';
import { loadSchool, schoolForm, wireForm } from './gym-form.js';
import { postsQuery, loadPosts, renderPosts } from './posts.js';
import { report } from './report.js';
import {
  esc, setMsg, busy, friendlyError, formData, blank, safeUrl,
  DAYS, KINDS, GI_NOGI, fmtTime, fmtWhen, fmtFee, options,
  startOfToday, matOver, errorBox,
} from './ui.js';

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
