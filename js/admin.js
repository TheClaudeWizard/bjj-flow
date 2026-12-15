// #/admin: review submitted gyms. Only admins see the link, and the
// database refuses everyone else anyway (is_admin() checks in 0005_admin.sql).
import { supabase } from './supabase.js';
import { me } from './state.js';
import { esc, friendlyError, safeUrl } from './ui.js';

export async function adminView(root, _params, ctx) {
  ctx.title('Admin: gyms');
  const { profile } = await me();
  if (!ctx.alive()) return;
  if (profile?.role !== 'admin') { root.innerHTML = '<p class="sub">Admins only.</p>'; return; }

  const [{ data: schools, error }, { data: subs }, { data: log }] = await Promise.all([
    supabase.rpc('admin_schools'), // every gym with owner + review fields (admin only)
    supabase.from('subscriptions').select('school_id,status,source,current_period_end').eq('tier', 'school'),
    supabase.from('admin_actions').select('action,note,created_at,target_id').order('created_at', { ascending: false }).limit(10),
  ]);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = `<p class="sub">${esc(friendlyError(error))}</p>`; return; }

  const ownerIds = [...new Set(schools.map((s) => s.owner_id))];
  const { data: owners } = ownerIds.length
    ? await supabase.from('profiles').select('id,username,display_name').in('id', ownerIds)
    : { data: [] };
  const ownerName = (id) => { const o = (owners || []).find((x) => x.id === id); return o ? `@${o.username || '(no username)'}` : '?'; };
  const hasPlan = (id) => (subs || []).some((x) => x.school_id === id && ['active', 'trialing'].includes(x.status)
    && (!x.current_period_end || new Date(x.current_period_end) > new Date()));
  const nameOf = (id) => schools.find((s) => s.id === id)?.name || '';

  const pending = schools.filter((s) => s.status === 'pending');
  const others = schools.filter((s) => s.status !== 'pending');
  const proof = (s) => {
    const web = safeUrl(s.website);
    return [
      web && `<a href="${esc(web)}" target="_blank" rel="noopener">🌐 website</a>`,
      s.instagram && `<a href="https://instagram.com/${encodeURIComponent(s.instagram)}" target="_blank" rel="noopener">📷 @${esc(s.instagram)}</a>`,
      s.phone && `<a href="tel:${esc(s.phone.replace(/[^\d+]/g, ''))}">📞 ${esc(s.phone)}</a>`,
      s.lat != null && `<a href="https://maps.apple.com/?ll=${s.lat},${s.lng}&q=${encodeURIComponent(s.name)}" target="_blank" rel="noopener">📍 pin</a>`,
    ].filter(Boolean).join(' ');
  };

  root.innerHTML = `
    <h2 class="mt0">Pending (${pending.length})</h2>
    ${pending.length ? pending.map((s) => `<div class="panel" data-id="${s.id}">
      <div class="name-sm"><a href="#/school/${s.id}">${esc(s.name)}</a></div>
      <div class="small left">${esc([s.address, s.city, s.state, s.zip].filter(Boolean).join(', '))}</div>
      <div class="small left">Submitted by ${esc(ownerName(s.owner_id))} · ${new Date(s.created_at).toLocaleDateString()}</div>
      <div class="links">${proof(s) || '<span class="small">No proof given</span>'}</div>
      ${s.description ? `<div class="small left">${esc(s.description)}</div>` : ''}
      <label class="check"><input type="checkbox" class="founding" checked> Founding gym (free School plan)</label>
      <div class="row"><button class="btn" data-approve>Approve</button><button class="btn ghost" data-reject>Reject</button></div>
    </div>`).join('') : '<p class="sub">Nothing waiting. 🎉</p>'}

    <h2>All other gyms</h2>
    ${others.map((s) => `<div class="item" data-id="${s.id}">
      <div class="item-main"><a href="#/school/${s.id}"><b>${esc(s.name)}</b></a>
        <span class="pill ${s.status === 'verified' ? 'green' : 'red'}">${esc(s.status)}</span>
        ${hasPlan(s.id) ? '<span class="pill gold">School plan</span>' : ''}
        <div class="small left">${esc([s.city, s.state].filter(Boolean).join(', '))} · ${esc(ownerName(s.owner_id))}</div></div>
      <div class="item-acts">
        ${s.status === 'verified'
          ? `<button class="mini" data-founding="${hasPlan(s.id) ? 'off' : 'on'}">${hasPlan(s.id) ? 'Remove plan' : 'Give plan'}</button>
             <button class="mini red" data-suspend>Suspend</button>`
          : '<button class="mini" data-reverify>Verify</button>'}
      </div></div>`).join('') || '<p class="sub">None yet.</p>'}

    <h2>Recent admin actions</h2>
    ${(log || []).map((a) => `<div class="small left">${new Date(a.created_at).toLocaleString()} · ${esc(a.action)} · ${esc(nameOf(a.target_id))}${a.note ? ` · “${esc(a.note)}”` : ''}</div>`).join('') || '<p class="sub">None yet.</p>'}`;

  const call = async (fn, args) => {
    const { error: e } = await supabase.rpc(fn, args);
    if (e) { alert(friendlyError(e)); return false; }
    return true;
  };
  const idOf = (el) => el.closest('[data-id]').dataset.id;

  root.querySelectorAll('[data-approve]').forEach((b) => { b.onclick = async () => {
    const id = idOf(b);
    const founding = b.closest('.panel').querySelector('.founding').checked;
    b.disabled = true;
    if (await call('admin_set_school_status', { p_school: id, p_status: 'verified', p_note: null })
        && (!founding || await call('admin_set_founding', { p_school: id, p_on: true }))) ctx.reload();
    b.disabled = false;
  }; });
  root.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = async () => {
    const note = prompt('Reason (the gym owner sees this):', "We couldn't confirm this gym. Add a website or Instagram and resubmit.");
    if (note === null) return;
    if (await call('admin_set_school_status', { p_school: idOf(b), p_status: 'rejected', p_note: note || null })) ctx.reload();
  }; });
  root.querySelectorAll('[data-suspend]').forEach((b) => { b.onclick = async () => {
    const note = prompt('Reason for suspending (the owner sees this):');
    if (note === null) return;
    if (await call('admin_set_school_status', { p_school: idOf(b), p_status: 'suspended', p_note: note || null })) ctx.reload();
  }; });
  root.querySelectorAll('[data-reverify]').forEach((b) => { b.onclick = async () => {
    if (await call('admin_set_school_status', { p_school: idOf(b), p_status: 'verified', p_note: null })) ctx.reload();
  }; });
  root.querySelectorAll('[data-founding]').forEach((b) => { b.onclick = async () => {
    if (await call('admin_set_founding', { p_school: idOf(b), p_on: b.dataset.founding === 'on' })) ctx.reload();
  }; });
}

// Count for the badge on the Account tab.
export async function pendingCount() {
  const { count } = await supabase.from('schools').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return count || 0;
}
