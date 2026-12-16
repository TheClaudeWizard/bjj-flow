// Gym owner screens: gym home, Members (approve/decline, belts), post or
// edit an announcement, and List your gym. Owner role only (no coaches in
// MatMap). The database enforces who can do what; these screens just show it.
import { supabase } from '../../js/supabase.js';
import { schoolForm, wireForm } from '../../js/gym-form.js';
import { esc, setMsg, busy, friendlyError, options, cap, BELTS, toast, ageFrom } from '../../js/ui.js';
import { preparePhoto, uploadBlob, removeFiles } from '../../js/media.js';
import { session, refresh, ownedGyms, isReady } from './session.js';
import { shareGym, gymShareUrl } from './listing.js';

const BUCKET = 'media-private';

// The gym this signed-in owner runs, or a "not yours" message.
async function myGym(root, id, ctx) {
  const s = await session({ fresh: true });
  if (!ctx.alive()) return null;
  if (!s.user) { root.innerHTML = '<p class="sub">Sign in on the Profile tab first.</p>'; return null; }
  const r = ownedGyms(s).find((x) => x.school_id === id);
  if (!r) { root.innerHTML = '<p class="sub">Only this gym\'s owner can manage it.</p>'; return null; }
  return { s, gym: r.school };
}

// ── #/school/:id ─────────────────────────────────────────────
export async function gymHome(root, [id], ctx) {
  ctx.title('My gym');
  const mine = await myGym(root, id, ctx);
  if (!mine) return;
  const { gym } = mine;
  ctx.title(gym.name);
  if (gym.status !== 'verified') {
    root.innerHTML = gym.status === 'pending' ? `<div class="card mm-wait">
        <div class="mm-kicker">Under review</div>
        <div class="name">Waiting for approval</div>
        <p class="mm-p"><b>${esc(gym.name)}</b></p>
        <p class="mm-p">We check every gym before it goes on the map. This usually takes a day or two.
          You can still fix your details while you wait.</p>
        <div class="menu"><a href="#/school/${id}/edit">Edit gym details</a></div>
        <button class="btn ghost" id="recheck">Check again</button>
      </div>` : `<div class="card"><div class="name">${esc(gym.name)}</div>
        <p class="mm-p">This listing is ${esc(gym.status === 'rejected' ? 'not approved' : gym.status)}. Use "Send feedback" if you think that's a mistake.</p></div>`;
    root.querySelector('#recheck')?.addEventListener('click', () => ctx.reload());
    return;
  }
  const [{ data: tier }, { data: people }] = await Promise.all([
    supabase.rpc('school_has_tier', { p_school: id }),
    supabase.rpc('school_people', { p_school: id }),
  ]);
  if (!ctx.alive()) return;
  const canPublish = tier === true;
  const requests = (people || []).filter((p) => p.status === 'requested').length;
  root.innerHTML = `<div class="card">
      <div class="mm-kicker">Verified · on the map</div>
      <div class="name">${esc(gym.name)}</div>
      <div class="handle">${esc([gym.city, gym.state].filter(Boolean).join(', '))}</div>
      ${canPublish ? '' : '<p class="mm-p">Classes and open mats switch on once MatMap activates your gym. We\'ll let you know.</p>'}
      <div class="menu mm-menu">
        <a href="#/school/${id}/members">Members ${requests ? `<span class="pill hot">${requests} waiting</span>` : ''}</a>
        <a href="#/school/${id}/post">Post an announcement</a>
        ${canPublish ? `<a href="#/school/${id}/schedule">Weekly classes</a><a href="#/school/${id}/openmats">Open mats</a>` : ''}
        <a href="#/school/${id}/edit">Edit gym info</a>
      </div>
      <button class="btn" id="share">Share link with students</button>
      <p class="small left">Post it in your gym's group chat. Students open it, sign in and tap "Request to join".
        <span class="mm-link">${esc(gymShareUrl(id))}</span></p>
    </div>`;
  root.querySelector('#share').onclick = () => shareGym(id, gym.name);
}

// ── #/school/:id/members ─────────────────────────────────────
export async function membersView(root, [id], ctx) {
  ctx.title('Members');
  const mine = await myGym(root, id, ctx);
  if (!mine) return;
  const [{ data: people, error }, { data: belts }] = await Promise.all([
    supabase.rpc('school_people', { p_school: id }),
    supabase.rpc('school_belts', { p_school: id }),
  ]);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = `<div class="banner err">${esc(friendlyError(error))}</div>`; return; }
  ctx.title(`${mine.gym.name}: members`);
  const setBy = new Map((belts || []).map((b) => [b.user_id, b]));
  const who = (p) => `<b>${esc(p.display_name || p.username || 'New member')}</b>
    <span class="small">@${esc(p.username || '…')}</span>
    <div class="small left">${esc(cap(p.belt))} belt${p.stripes ? ` · ${p.stripes} stripe${p.stripes > 1 ? 's' : ''}` : ''}${p.is_minor ? ' · under 18' : ''}${
      setBy.get(p.user_id)?.set_by_this_gym ? ' · set by your gym' : ''}</div>`;
  const requested = people.filter((p) => p.status === 'requested');
  const active = people.filter((p) => p.status === 'active');
  const removed = people.filter((p) => p.status === 'removed');
  root.innerHTML = `
    <h2 class="mt0">Join requests</h2>
    ${requested.length ? requested.map((p) => `<div class="item"><div class="item-main">${who(p)}</div>
      <div class="item-acts"><button class="mini" data-set="${p.member_id}" data-status="active">Approve</button>
      <button class="mini red" data-set="${p.member_id}" data-status="removed">Decline</button></div></div>`).join('')
      : '<p class="sub">No requests right now.</p>'}
    <h2>Members (${active.length})</h2>
    ${active.map((p) => (p.role === 'owner'
      ? `<div class="item"><div class="item-main">${who(p)}</div><span class="pill gold">Owner</span></div>`
      : `<div class="item mm-member"><div class="item-main">${who(p)}
          <div class="mm-beltrow">
            <select class="mini-sel" data-belt="${p.user_id}" aria-label="Belt">${options(BELTS, p.belt)}</select>
            <select class="mini-sel" data-stripes="${p.user_id}" aria-label="Stripes">${options([0, 1, 2, 3, 4, 5, 6], p.stripes, (n) => `${n} stripe${n === 1 ? '' : 's'}`)}</select>
            <button class="mini" data-savebelt="${p.user_id}">Set belt</button>
          </div></div>
          <div class="item-acts"><button class="mini red" data-set="${p.member_id}" data-status="removed">Remove</button></div>
        </div>`)).join('')}
    ${removed.length ? `<h2>Removed / declined</h2>${removed.map((p) => `<div class="item cancelled"><div class="item-main">${who(p)}</div>
      <div class="item-acts"><button class="mini" data-set="${p.member_id}" data-status="active">Restore</button></div></div>`).join('')}` : ''}
    <p class="small">When you set a member's belt, it's locked on their profile and shows "Set by ${esc(mine.gym.name)}".</p>`;

  root.querySelectorAll('[data-set]').forEach((b) => { b.onclick = async () => {
    if (b.dataset.status === 'removed' && !confirm(b.textContent === 'Decline' ? 'Decline this request?' : 'Remove this member? They\'ll stop seeing your announcements.')) return;
    busy(b, true);
    const { error: e } = await supabase.from('school_members').update({ status: b.dataset.status }).eq('id', b.dataset.set);
    if (e) { busy(b, false); return alert(friendlyError(e)); }
    ctx.reload();
  }; });
  root.querySelectorAll('[data-savebelt]').forEach((b) => { b.onclick = async () => {
    const uid = b.dataset.savebelt;
    const belt = root.querySelector(`[data-belt="${uid}"]`).value;
    const stripes = Number(root.querySelector(`[data-stripes="${uid}"]`).value);
    busy(b, true, 'Saving…');
    const { error: e } = await supabase.rpc('set_member_belt', { p_school: id, p_user: uid, p_belt: belt, p_stripes: stripes });
    if (e) { busy(b, false, 'Set belt'); return alert(friendlyError(e)); }
    toast('Belt set');
    ctx.reload();
  }; });
}

// ── #/school/:id/post and #/school/:id/post/:announcementId ──
export async function composeView(root, [id, annId], ctx) {
  ctx.title(annId ? 'Edit announcement' : 'Post an announcement');
  const mine = await myGym(root, id, ctx);
  if (!mine) return;
  let ann = null;
  if (annId) {
    const { data, error } = await supabase.from('gym_announcements').select('id,school_id,body,photo_path,thumb_path')
      .eq('id', annId).eq('school_id', id).maybeSingle();
    if (!ctx.alive()) return;
    if (error || !data) { root.innerHTML = `<p class="sub">${esc(error ? friendlyError(error) : 'Announcement not found.')}</p>`; return; }
    ann = data;
  }
  let photo = null;          // a new photo picked here: { full, thumb, preview }
  let dropOld = false;       // remove the existing photo
  let oldPreview = '';
  if (ann?.thumb_path) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(ann.thumb_path, 3600);
    oldPreview = data?.signedUrl || '';
  }
  const draw = () => {
    const preview = photo?.preview || (!dropOld && oldPreview) || '';
    root.querySelector('#pic').innerHTML = preview
      ? `<img class="mm-preview" src="${esc(preview)}" alt=""><button type="button" class="link red" id="nopic">Remove photo</button>`
      : '<label class="btn ghost file-btn">Add a photo<input id="pick" type="file" accept="image/*" hidden></label>';
    root.querySelector('#nopic')?.addEventListener('click', () => { photo = null; dropOld = true; draw(); });
    root.querySelector('#pick')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try { photo = await preparePhoto(file); dropOld = true; draw(); }
      catch (err) { setMsg(root, friendlyError(err)); }
    });
  };
  root.innerHTML = `<form id="f">
      <p class="sub">Only approved members of ${esc(mine.gym.name)} see this, in their Class Feed.</p>
      <label for="body">Announcement</label>
      <textarea id="body" required maxlength="2000" placeholder="No class Friday. Open mat Saturday 10am, all levels welcome.">${esc(ann?.body)}</textarea>
      <div id="pic" class="mm-pic"></div>
      <button class="btn" type="submit">${ann ? 'Save' : 'Post'}</button>
      <div class="msg"></div>
    </form>`;
  draw();
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = root.querySelector('#body').value.trim();
    if (!body) return setMsg(root, 'Write something first.');
    const btn = e.target.querySelector('button[type=submit]');
    const label = btn.textContent;
    busy(btn, true, photo ? 'Uploading…' : 'Saving…');
    const uploaded = [];
    try {
      const row = { body };
      if (photo) {
        row.photo_path = await uploadBlob(BUCKET, mine.s.user.id, photo.full);
        uploaded.push(row.photo_path);
        row.thumb_path = await uploadBlob(BUCKET, mine.s.user.id, photo.thumb, '-t');
        uploaded.push(row.thumb_path);
      } else if (dropOld) {
        row.photo_path = null;
        row.thumb_path = null;
      }
      const { error } = ann
        ? await supabase.from('gym_announcements').update(row).eq('id', ann.id)
        : await supabase.from('gym_announcements').insert({ ...row, school_id: id });
      if (error) throw error;
      // Replaced or removed: delete the old files.
      if (ann && (photo || dropOld)) await removeFiles(BUCKET, [ann.photo_path, ann.thumb_path]).catch(() => {});
      toast(ann ? 'Saved' : 'Posted');
      ctx.go('#/feed');
    } catch (err) {
      await removeFiles(BUCKET, uploaded).catch(() => {});
      busy(btn, false, label);
      setMsg(root, friendlyError(err));
    }
  };
}

// Delete an announcement (the row, then its files). Used from the Class Feed.
export async function deleteAnnouncement(a) {
  if (!confirm('Delete this announcement?')) return false;
  const { data, error } = await supabase.from('gym_announcements').delete().eq('id', a.id).select('id');
  if (error || !data?.length) { alert(error ? friendlyError(error) : "Couldn't delete it."); return false; }
  // Row gone: now its photo (only the uploader can remove the files).
  await removeFiles(BUCKET, [a.photo_path, a.thumb_path]).catch(() => {});
  toast('Deleted');
  return true;
}

// ── #/list-gym ───────────────────────────────────────────────
export async function listGymView(root, _params, ctx) {
  ctx.title('List your gym');
  const s = await session({ fresh: true });
  if (!ctx.alive()) return;
  if (!isReady(s)) { root.innerHTML = '<p class="sub">Sign in and finish your profile on the Profile tab first.</p>'; return; }
  if (s.profile.is_minor || ageFrom(s.birthdate) < 18) { root.innerHTML = '<p class="sub">Gym listings are for owners 18 or older.</p>'; return; }
  const owned = ownedGyms(s)[0];
  if (owned) { ctx.go(`#/school/${owned.school_id}`, { replace: true }); return; }
  root.innerHTML = `<p class="sub">We check every gym before it goes on the map. Until then only you can see it.</p>
    ${schoolForm({}, { roster: false, findLabel: 'Find on map' })}`;
  const pin = { lat: null, lng: null };
  wireForm(root, pin, async (row) => {
    const { error } = await supabase.from('schools').insert(row);
    if (error) throw error;
    const next = await refresh();
    const gym = ownedGyms(next)[0] || (next.gyms || []).find((r) => r.role === 'owner');
    ctx.go(gym ? `#/school/${gym.school_id}` : '#/profile', { replace: true });
  }, { findLabel: 'Find on map' });
}
