// Class schedule + open mats screens for one gym, shared by the full app
// and MatMap. The database decides who may do what (RLS).
import { supabase } from './supabase.js';
import {
  esc, setMsg, busy, friendlyError, formData, blank, options,
  DAYS, KINDS, GI_NOGI, fmtTime, fmtWhen, fmtFee, matOver,
} from './ui.js';

export async function schoolName(id) {
  const { data } = await supabase.from('schools').select('name').eq('id', id).maybeSingle();
  return data?.name || 'Gym';
}

export const fail = (root, error) => {
  root.innerHTML = `<p class="sub">${esc(friendlyError(error))}</p>`;
};

// ── #/school/:id/schedule ─────────────────────────────────────
export async function scheduleView(root, [id], ctx) {
  ctx.title('Class schedule');
  const [name, { data: list, error }] = await Promise.all([
    schoolName(id),
    supabase.from('classes').select('*').eq('school_id', id).order('day_of_week').order('start_time'),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: schedule`);
  let editing = null;

  const draw = () => {
    const c = editing || { day_of_week: 1, kind: 'gi', start_time: '18:00' };
    root.innerHTML = `
      <form id="f" class="panel">
        <h2 class="mt0">${editing ? 'Edit class' : 'Add a class'}</h2>
        <label for="title">Class name</label>
        <input id="title" name="title" required maxlength="60" placeholder="Fundamentals" value="${esc(c.title)}">
        <div class="row">
          <div><label for="day">Day</label><select id="day" name="day_of_week">${options(DAYS.map((_, i) => i), c.day_of_week, (i) => DAYS[i])}</select></div>
          <div><label for="kind">Type</label><select id="kind" name="kind">${options(KINDS, c.kind)}</select></div>
        </div>
        <div class="row">
          <div><label for="start">Starts</label><input id="start" name="start_time" type="time" required value="${esc((c.start_time || '').slice(0, 5))}"></div>
          <div><label for="end">Ends</label><input id="end" name="end_time" type="time" value="${esc((c.end_time || '').slice(0, 5))}"></div>
        </div>
        <label for="instructor">Instructor (optional)</label>
        <input id="instructor" name="instructor" maxlength="60" value="${esc(c.instructor)}">
        <button class="btn" type="submit">${editing ? 'Save class' : 'Add class'}</button>
        ${editing ? '<button class="btn ghost" type="button" id="cancel">Cancel edit</button>' : ''}
        <div class="msg"></div>
      </form>
      <h2>This week</h2>
      ${list.length ? DAYS.map((d, i) => {
        const day = list.filter((x) => x.day_of_week === i);
        return day.length ? `<div class="day"><div class="day-name">${d}</div>${day.map((x) => `
          <div class="item"><div class="item-main"><b>${esc(fmtTime(x.start_time))}${x.end_time ? `–${esc(fmtTime(x.end_time))}` : ''}</b> ${esc(x.title)}
            <div class="small left">${esc([KINDS[x.kind], x.instructor].filter(Boolean).join(' · '))}</div></div>
            <div class="item-acts"><button class="mini" data-edit="${x.id}">Edit</button><button class="mini red" data-del="${x.id}">Delete</button></div>
          </div>`).join('')}</div>` : '';
      }).join('') : '<p class="sub">No classes yet.</p>'}`;

    root.querySelector('#cancel')?.addEventListener('click', () => { editing = null; draw(); });
    root.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => {
      editing = list.find((x) => x.id === b.dataset.edit); draw(); root.scrollIntoView?.();
    }; });
    root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      if (!confirm('Delete this class?')) return;
      const { error: e } = await supabase.from('classes').delete().eq('id', b.dataset.del);
      if (e) return alert(friendlyError(e));
      ctx.reload();
    }; });
    root.querySelector('#f').onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      if (f.end_time && f.end_time <= f.start_time) return setMsg(root, 'End time must be after the start.');
      const row = { title: f.title, day_of_week: Number(f.day_of_week), kind: f.kind,
        start_time: f.start_time, end_time: blank(f.end_time), instructor: blank(f.instructor) };
      busy(e.target.querySelector('.btn'), true, 'Saving…');
      const { error: e2 } = editing
        ? await supabase.from('classes').update(row).eq('id', editing.id)
        : await supabase.from('classes').insert({ ...row, school_id: id });
      if (e2) { busy(e.target.querySelector('.btn'), false, 'Try again'); return setMsg(root, friendlyError(e2)); }
      ctx.reload();
    };
  };
  draw();
}

// ── #/school/:id/openmats ─────────────────────────────────────
export async function openMatsView(root, [id], ctx) {
  ctx.title('Open mats');
  // Last 30 days too, so staff can see (and delete) recent past ones.
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  const [name, { data: all, error }] = await Promise.all([
    schoolName(id),
    supabase.from('open_mats').select('*').eq('school_id', id).gte('starts_at', since).order('starts_at'),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: open mats`);
  const list = all.filter((m) => !matOver(m));
  const past = all.filter(matOver).reverse();
  // Default to tomorrow once this morning's 10:00 has gone by.
  const today = new Date();
  const defDay = new Date(today);
  if (today.getHours() >= 10) defDay.setDate(defDay.getDate() + 1);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  root.innerHTML = `
    <form id="f" class="panel">
      <h2 class="mt0">Post an open mat</h2>
      <label for="date">Date</label>
      <input id="date" name="date" type="date" required min="${ymd(today)}" value="${ymd(defDay)}">
      <div class="row">
        <div><label for="start">Starts</label><input id="start" name="start" type="time" required value="10:00"></div>
        <div><label for="end">Ends</label><input id="end" name="end" type="time" value="12:00"></div>
      </div>
      <div class="row">
        <div><label for="gi">Gi / no-gi</label><select id="gi" name="gi_nogi">${options(GI_NOGI, 'both')}</select></div>
        <div><label for="fee">Drop-in fee $</label><input id="fee" name="fee" inputmode="decimal" placeholder="0 = free"></div>
      </div>
      <label for="title">Title</label>
      <input id="title" name="title" maxlength="60" value="Open mat">
      <label for="details">Details (optional)</label>
      <textarea id="details" name="details" maxlength="500" placeholder="All levels welcome, bring a waiver…"></textarea>
      <p class="small left">Times are in your phone's time zone.</p>
      <button class="btn" type="submit">Post open mat</button>
      <div class="msg"></div>
    </form>
    <h2>Upcoming</h2>
    ${list.length ? list.map((m) => `<div class="item ${m.status === 'cancelled' ? 'cancelled' : ''}">
      <div class="item-main"><b>${esc(fmtWhen(m.starts_at))}</b>${m.status === 'cancelled' ? ' <span class="pill red">Cancelled</span>' : ''}
        <div class="small left">${esc([m.title, GI_NOGI[m.gi_nogi], fmtFee(m.drop_in_fee_cents)].filter(Boolean).join(' · '))}</div></div>
      <div class="item-acts">
        <button class="mini" data-toggle="${m.id}" data-to="${m.status === 'cancelled' ? 'scheduled' : 'cancelled'}">${m.status === 'cancelled' ? 'Restore' : 'Cancel'}</button>
        <button class="mini red" data-del="${m.id}">Delete</button>
      </div></div>`).join('') : '<p class="sub">Nothing upcoming.</p>'}
    ${past.length ? `<h2>Past 30 days</h2>${past.map((m) => `<div class="item cancelled">
      <div class="item-main"><b>${esc(fmtWhen(m.starts_at))}</b> <span class="pill">${m.status === 'cancelled' ? 'Cancelled' : 'Ended'}</span>
        <div class="small left">${esc([m.title, GI_NOGI[m.gi_nogi]].filter(Boolean).join(' · '))}</div></div>
      <div class="item-acts"><button class="mini red" data-del="${m.id}">Delete</button></div></div>`).join('')}` : ''}`;

  root.querySelectorAll('[data-toggle]').forEach((b) => { b.onclick = async () => {
    const { error: e } = await supabase.from('open_mats').update({ status: b.dataset.to }).eq('id', b.dataset.toggle);
    if (e) return alert(friendlyError(e));
    ctx.reload();
  }; });
  root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    if (!confirm('Delete this open mat? (Cancel keeps it visible as cancelled.)')) return;
    const { error: e } = await supabase.from('open_mats').delete().eq('id', b.dataset.del);
    if (e) return alert(friendlyError(e));
    ctx.reload();
  }; });
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    // Date + time are in the phone's local time zone; the database stores UTC.
    const starts = new Date(`${f.date}T${f.start}`);
    const ends = f.end ? new Date(`${f.date}T${f.end}`) : null;
    if (Number.isNaN(starts.getTime())) return setMsg(root, 'Pick a date and start time.');
    if (ends && ends <= starts) return setMsg(root, 'End time must be after the start.');
    if ((ends || starts) < new Date()) return setMsg(root, "That time has already passed today. Pick a later time or another day.");
    const fee = f.fee === '' ? null : Math.round(Number(f.fee.replace('$', '')) * 100);
    if (fee != null && (Number.isNaN(fee) || fee < 0)) return setMsg(root, 'Fee should be a number, like 10.');
    busy(e.target.querySelector('.btn'), true, 'Posting…');
    const { error: e2 } = await supabase.from('open_mats').insert({
      school_id: id, starts_at: starts.toISOString(), ends_at: ends?.toISOString() || null,
      title: f.title || 'Open mat', details: blank(f.details), gi_nogi: f.gi_nogi, drop_in_fee_cents: fee,
    });
    if (e2) { busy(e.target.querySelector('.btn'), false, 'Post open mat'); return setMsg(root, friendlyError(e2)); }
    ctx.reload();
  };
}
