// Staff screens for one gym: members, roster (+ schedule/open mats re-exported).
// The database decides who may do what (RLS). These screens just show
// the error if someone without permission somehow gets here.
import { supabase } from './supabase.js';
import { me } from './state.js';
import {
  esc, setMsg, busy, friendlyError, formData, blank, options, cap,
  DAYS, KINDS, GI_NOGI, BELTS, KID_BELTS, fmtTime, fmtWhen, fmtFee, matOver,
} from './ui.js';
import { schoolName, fail } from './gym-schedule.js';

// Schedule + open mats live in gym-schedule.js (shared with MatMap).
export { scheduleView, openMatsView } from './gym-schedule.js';

// ── #/school/:id/members ──────────────────────────────────────
export async function membersView(root, [id], ctx) {
  ctx.title('Members');
  const [{ user }, name, { data: people, error }] = await Promise.all([
    me(), schoolName(id), supabase.rpc('school_people', { p_school: id }),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: members`);
  const myRow = people.find((p) => p.user_id === user?.id);
  const isStaff = myRow?.status === 'active' && ['coach', 'owner'].includes(myRow.role);
  const isOwner = isStaff && myRow.role === 'owner';
  const who = (p) => `<b>${esc(p.display_name || p.username || 'New user')}</b>
    <span class="small">@${esc(p.username || '…')}</span>
    <div class="small left">${esc(cap(p.belt))} belt${p.stripes ? ` · ${p.stripes} stripe${p.stripes > 1 ? 's' : ''}` : ''}${p.is_minor ? ' · minor' : ''}</div>`;

  if (!isStaff) {
    const active = people.filter((p) => p.status === 'active');
    root.innerHTML = active.length
      ? active.map((p) => `<div class="item"><div class="item-main">${who(p)}</div><span class="pill">${esc(p.role)}</span></div>`).join('')
      : '<p class="sub">The member list is private for this gym.</p>';
    return;
  }

  const requested = people.filter((p) => p.status === 'requested');
  const active = people.filter((p) => p.status === 'active');
  const removed = people.filter((p) => p.status === 'removed');
  // Only owners can change roles. Coaches approve, decline and remove plain members.
  // Coach/owner is adults only (the database enforces this too), so minors get no role picker.
  const roles = ['member', 'coach', 'owner'];
  const canSetRole = (p) => isOwner && !p.is_minor;
  const canTouch = (p) => p.user_id !== user.id && (isOwner || p.role === 'member');

  root.innerHTML = `
    <h2 class="mt0">Join requests</h2>
    ${requested.length ? requested.map((p) => `<div class="item"><div class="item-main">${who(p)}</div>
      <div class="item-acts"><button class="mini" data-set="${p.member_id}" data-status="active">Approve</button>
      <button class="mini red" data-set="${p.member_id}" data-status="removed">Decline</button></div></div>`).join('')
      : '<p class="sub">No requests right now.</p>'}
    <h2>Members (${active.length})</h2>
    ${active.map((p) => `<div class="item"><div class="item-main">${who(p)}</div>
      <div class="item-acts">${canTouch(p)
        ? `${canSetRole(p) ? `<select class="mini-sel" data-role="${p.member_id}">${options(roles, p.role)}</select>` : ''}
           <button class="mini red" data-set="${p.member_id}" data-status="removed">Remove</button>`
        : `<span class="pill">${esc(p.role)}</span>`}</div></div>`).join('')}
    ${removed.length ? `<h2>Removed / declined</h2>${removed.map((p) => `<div class="item cancelled"><div class="item-main">${who(p)}</div>
      <div class="item-acts"><button class="mini" data-set="${p.member_id}" data-status="active">Restore</button></div></div>`).join('')}` : ''}
    <p class="small">Kids without accounts go on the Roster instead.</p>`;

  root.querySelectorAll('[data-set]').forEach((b) => { b.onclick = async () => {
    if (b.dataset.status === 'removed' && !confirm('Are you sure?')) return;
    const { error: e } = await supabase.from('school_members').update({ status: b.dataset.status }).eq('id', b.dataset.set);
    if (e) return alert(friendlyError(e));
    ctx.reload();
  }; });
  root.querySelectorAll('[data-role]').forEach((sel) => { sel.onchange = async () => {
    if (sel.value === 'owner' && !confirm('Make them an owner too? Owners can manage everything.')) { ctx.reload(); return; }
    if (sel.value === 'coach' && !confirm("Make them a coach? Coaches can see the whole roster, including kids and guardian phone numbers.")) { ctx.reload(); return; }
    const { error: e } = await supabase.from('school_members').update({ role: sel.value }).eq('id', sel.dataset.role);
    if (e) alert(friendlyError(e));
    ctx.reload();
  }; });
}

// ── #/school/:id/roster ───────────────────────────────────────
export async function rosterView(root, [id], ctx) {
  ctx.title('Roster');
  const [name, { data: list, error }, { data: people }] = await Promise.all([
    schoolName(id),
    supabase.from('roster_entries').select('*').eq('school_id', id).order('active', { ascending: false }).order('display_name'),
    supabase.rpc('school_people', { p_school: id }),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: roster`);
  const members = (people || []).filter((p) => p.status === 'active');
  let editing = null;

  const draw = () => {
    const r = editing || { belt: 'white', stripes: 0, active: true };
    const belts = r.is_minor ? KID_BELTS : BELTS;
    root.innerHTML = `
      <p class="sub">Only staff can see this list. Kids don't need an account.</p>
      <form id="f" class="panel">
        <h2 class="mt0">${editing ? 'Edit student' : 'Add a student'}</h2>
        <label for="dn">Name</label>
        <input id="dn" name="display_name" required maxlength="60" placeholder="Maya R." value="${esc(r.display_name)}">
        <label class="check"><input id="minor" name="is_minor" type="checkbox" ${r.is_minor ? 'checked' : ''}> Kid (under 18)</label>
        <div class="row">
          <div><label for="belt">Belt</label><select id="belt" name="belt">${options(belts, r.belt)}</select></div>
          <div><label for="stripes">Stripes</label><select id="stripes" name="stripes">${options([0, 1, 2, 3, 4, 5, 6], r.stripes, String)}</select></div>
        </div>
        <div id="guardian" ${r.is_minor ? '' : 'hidden'}>
          <label for="gn">Parent / guardian name</label>
          <input id="gn" name="guardian_name" maxlength="60" value="${esc(r.guardian_name)}">
          <label for="ge">Guardian email</label>
          <input id="ge" name="guardian_email" type="email" autocapitalize="off" maxlength="120" value="${esc(r.guardian_email)}">
          <label for="gp">Guardian phone</label>
          <input id="gp" name="guardian_phone" type="tel" maxlength="30" value="${esc(r.guardian_phone)}">
        </div>
        <label for="link">Linked app account (optional)</label>
        <select id="link" name="linked_user_id"><option value="">None</option>${members.map((p) =>
          `<option value="${p.user_id}" ${p.user_id === r.linked_user_id ? 'selected' : ''}>@${esc(p.username)}</option>`).join('')}</select>
        <label for="notes">Notes</label>
        <textarea id="notes" name="notes" maxlength="500">${esc(r.notes)}</textarea>
        ${editing ? `<label class="check"><input name="active" type="checkbox" ${r.active ? 'checked' : ''}> Active student</label>` : ''}
        <button class="btn" type="submit">${editing ? 'Save' : 'Add to roster'}</button>
        ${editing ? '<button class="btn ghost" type="button" id="cancel">Cancel edit</button><button class="link red" type="button" id="del">Delete from roster</button>' : ''}
        <div class="msg"></div>
      </form>
      <h2>Students (${list.filter((x) => x.active).length} active)</h2>
      ${list.length ? list.map((x) => `<div class="item ${x.active ? '' : 'cancelled'}" data-edit="${x.id}">
        <div class="item-main"><b>${esc(x.display_name)}</b>${x.is_minor ? ' <span class="pill">kid</span>' : ''}${x.linked_user_id ? ' <span class="pill">app</span>' : ''}
          <div class="small left">${esc(cap(x.belt))} belt${x.stripes ? ` · ${x.stripes} stripe${x.stripes > 1 ? 's' : ''}` : ''}${x.guardian_name ? ` · guardian: ${esc(x.guardian_name)}` : ''}</div></div>
        <span class="chev">›</span></div>`).join('') : '<p class="sub">No students yet.</p>'}`;

    const minor = root.querySelector('#minor');
    minor.onchange = () => {
      root.querySelector('#guardian').hidden = !minor.checked;
      const sel = root.querySelector('#belt');
      const cur = sel.value;
      sel.innerHTML = options(minor.checked ? KID_BELTS : BELTS, cur);
    };
    root.querySelector('#cancel')?.addEventListener('click', () => { editing = null; draw(); });
    root.querySelector('#del')?.addEventListener('click', async () => {
      if (!confirm(`Delete ${editing.display_name} from the roster?`)) return;
      const { error: e } = await supabase.from('roster_entries').delete().eq('id', editing.id);
      if (e) return alert(friendlyError(e));
      ctx.reload();
    });
    root.querySelectorAll('[data-edit]').forEach((el) => { el.onclick = () => {
      editing = list.find((x) => x.id === el.dataset.edit); draw(); root.scrollIntoView?.();
    }; });
    root.querySelector('#f').onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      const row = {
        display_name: f.display_name, is_minor: f.is_minor, belt: f.belt, stripes: Number(f.stripes),
        guardian_name: f.is_minor ? blank(f.guardian_name) : null,
        guardian_email: f.is_minor ? blank(f.guardian_email) : null,
        guardian_phone: f.is_minor ? blank(f.guardian_phone) : null,
        linked_user_id: blank(f.linked_user_id), notes: blank(f.notes),
      };
      if (editing) row.active = f.active;
      busy(e.target.querySelector('.btn'), true, 'Saving…');
      const { error: e2 } = editing
        ? await supabase.from('roster_entries').update(row).eq('id', editing.id)
        : await supabase.from('roster_entries').insert({ ...row, school_id: id });
      if (e2) { busy(e.target.querySelector('.btn'), false, 'Try again'); return setMsg(root, friendlyError(e2)); }
      ctx.reload();
    };
  };
  draw();
}
