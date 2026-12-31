// Class schedule + open mats screens for one gym, shared by the full app
// and MatMap. The database decides who may do what (RLS).
import { supabase } from './supabase.js';
import {
  esc, setMsg, busy, friendlyError, formData, blank, options,
  DAYS, KINDS, GI_NOGI, fmtTime, fmtWhen, fmtFee,
  ymd, isRepeating, seriesOver, nextDates, repeatLabel, fmtDay, sheet,
} from './ui.js';

// ── Skipped dates (0030) ──────────────────────────────────────
// This gym's skips from today on, as a Set of "c:<class id>:<date>" / "m:<open mat id>:<date>".
async function loadSkips(id) {
  const { data, error } = await supabase.from('schedule_skips').select('id,class_id,open_mat_id,skip_date')
    .eq('school_id', id).gte('skip_date', ymd(new Date()));
  if (error) return { keys: new Map(), error };
  return { keys: new Map((data || []).map((x) => [`${x.class_id ? 'c' : 'm'}:${x.class_id || x.open_mat_id}:${x.skip_date}`, x.id])) };
}
const skipKey = (kind, item, d) => `${kind}:${item.id}:${ymd(d)}`;
// "Skipped: Mon, Jan 5 · Mon, Jan 12" under a class / series, if any.
function skippedLine(kind, item, keys) {
  const days = [...keys.keys()].filter((k) => k.startsWith(`${kind}:${item.id}:`)).map((k) => k.split(':')[2]).sort();
  return days.length ? `<div class="small left skipped">Skipped: ${days.map((d) => esc(fmtDay(new Date(`${d}T12:00:00`)))).join(' · ')}</div>` : '';
}
// Pick one of the next dates to skip, or one already skipped to bring back.
async function pickSkip(id, kind, item, keys, ctx) {
  const dates = nextDates(item, 6);
  if (!dates.length) return alert('No upcoming dates to skip.');
  const d = await sheet(dates.map((x) => {
    const on = keys.has(skipKey(kind, item, x));
    return { label: `${on ? 'Undo skip' : 'Skip'} ${fmtDay(x)}`, value: x };
  }), 'Skip one date');
  if (!d) return;
  const k = skipKey(kind, item, d);
  const { error } = keys.has(k)
    ? await supabase.from('schedule_skips').delete().eq('id', keys.get(k))
    : await supabase.from('schedule_skips').insert({ school_id: id, [kind === 'c' ? 'class_id' : 'open_mat_id']: item.id, skip_date: ymd(d) });
  if (error) return alert(friendlyError(error));
  ctx.reload();
}
// Day buttons (several can be on). Used for new classes and weekly open mats.
const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const dayPicker = (name, on) => `<div class="daypick" role="group" aria-label="Days" data-name="${name}">
  ${ORDER.map((i) => `<button type="button" data-day="${i}" aria-pressed="${on.includes(i)}" aria-label="${DAYS[i]}">${SHORT[i]}</button>`).join('')}</div>`;
function wirePicker(root) {
  root.querySelectorAll('.daypick button').forEach((b) => { b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
}
const pickedDays = (el) => [...el.querySelectorAll('button[aria-pressed="true"]')].map((b) => Number(b.dataset.day)).sort((a, b) => a - b);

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
  const [name, { data: list, error }, skips] = await Promise.all([
    schoolName(id),
    supabase.from('classes').select('*').eq('school_id', id).order('day_of_week').order('start_time'),
    loadSkips(id),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: schedule`);
  const keys = skips.keys;
  let editing = null;

  const draw = () => {
    const c = editing || { day_of_week: 1, kind: 'gi', start_time: '18:00' };
    root.innerHTML = `
      <form id="f" class="panel">
        <h2 class="mt0">${editing ? 'Edit class' : 'Add a class'}</h2>
        <label for="title">Class name</label>
        <input id="title" name="title" required maxlength="60" placeholder="Fundamentals" value="${esc(c.title)}">
        <div class="row">
          ${editing ? `<div><label for="day">Day</label><select id="day" name="day_of_week">${options(DAYS.map((_, i) => i), c.day_of_week, (i) => DAYS[i])}</select></div>` : ''}
          <div><label for="kind">Type</label><select id="kind" name="kind">${options(KINDS, c.kind)}</select></div>
        </div>
        ${editing ? '' : `<label>Days <span class="small">(pick one or more)</span></label>${dayPicker('days', [c.day_of_week])}`}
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
            <div class="small left">${esc([KINDS[x.kind], x.instructor].filter(Boolean).join(' · '))}</div>${skippedLine('c', x, keys)}</div>
            <div class="item-acts"><button class="mini" data-skip="${x.id}">Skip a date</button><button class="mini" data-edit="${x.id}">Edit</button><button class="mini red" data-del="${x.id}">Delete</button></div>
          </div>`).join('')}</div>` : '';
      }).join('') : '<p class="sub">No classes yet.</p>'}
      ${skips.error ? `<p class="sub">Couldn't load skipped dates: ${esc(friendlyError(skips.error))}</p>` : ''}`;

    wirePicker(root);
    root.querySelectorAll('[data-skip]').forEach((b) => { b.onclick = () => pickSkip(id, 'c', list.find((x) => x.id === b.dataset.skip), keys, ctx); });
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
      const row = { title: f.title, kind: f.kind,
        start_time: f.start_time, end_time: blank(f.end_time), instructor: blank(f.instructor) };
      // Adding: one class per picked day. Editing: that one class.
      const days = editing ? [Number(f.day_of_week)] : pickedDays(root.querySelector('.daypick'));
      if (!days.length) return setMsg(root, 'Pick at least one day.');
      busy(e.target.querySelector('.btn'), true, 'Saving…');
      const { error: e2 } = editing
        ? await supabase.from('classes').update({ ...row, day_of_week: days[0] }).eq('id', editing.id)
        : await supabase.from('classes').insert(days.map((d) => ({ ...row, day_of_week: d, school_id: id })));
      if (e2) { busy(e.target.querySelector('.btn'), false, 'Try again'); return setMsg(root, friendlyError(e2)); }
      ctx.reload();
    };
  };
  draw();
}

// ── #/school/:id/openmats ─────────────────────────────────────
export async function openMatsView(root, [id], ctx) {
  ctx.title('Open mats');
  // Last 30 days too, so staff can see (and delete) recent past ones, plus
  // every weekly series however long ago it started.
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  const [name, { data: all, error }, skips] = await Promise.all([
    schoolName(id),
    supabase.from('open_mats').select('*').eq('school_id', id)
      .or(`starts_at.gte."${since}",and(repeat_days.not.is.null,or(repeat_until.is.null,repeat_until.gte.${ymd(new Date(since))})))`).order('starts_at'),
    loadSkips(id),
  ]);
  if (!ctx.alive()) return;
  if (error) return fail(root, error);
  ctx.title(`${name}: open mats`);
  const keys = skips.keys;
  const list = all.filter((m) => !seriesOver(m));
  const past = all.filter(seriesOver).reverse();
  // Default to tomorrow once this morning's 10:00 has gone by.
  const today = new Date();
  const defDay = new Date(today);
  if (today.getHours() >= 10) defDay.setDate(defDay.getDate() + 1);
  const fmtHM = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const when = (m) => {
    if (!isRepeating(m)) return esc(fmtWhen(m.starts_at));
    const next = nextDates(m, 1)[0];
    return `${esc(repeatLabel(m))} · ${esc(fmtHM(new Date(m.starts_at)))}${next ? `<div class="small left">Next: ${esc(fmtDay(next))}</div>` : ''}`;
  };

  root.innerHTML = `
    <form id="f" class="panel">
      <h2 class="mt0">Post an open mat</h2>
      <label for="date" id="date-label">Date</label>
      <input id="date" name="date" type="date" required min="${ymd(today)}" value="${ymd(defDay)}">
      <label class="check"><input id="repeat" name="repeat" type="checkbox"> Repeat weekly</label>
      <div id="repeat-box" hidden>
        <label>Repeat on</label>
        ${dayPicker('repeat_days', [defDay.getDay()])}
        <label for="until">Until (optional)</label>
        <input id="until" name="until" type="date" min="${ymd(today)}">
        <p class="small left">Leave empty to keep it going. Skip single dates from the list below.</p>
      </div>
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
      <div class="item-main"><b>${when(m)}</b>${m.status === 'cancelled' ? ' <span class="pill red">Cancelled</span>' : ''}
        <div class="small left">${esc([m.title, GI_NOGI[m.gi_nogi], fmtFee(m.drop_in_fee_cents)].filter(Boolean).join(' · '))}</div>
        ${isRepeating(m) ? skippedLine('m', m, keys) : ''}</div>
      <div class="item-acts">
        ${isRepeating(m) && m.status !== 'cancelled' ? `<button class="mini" data-skip="${m.id}">Skip a date</button>` : ''}
        <button class="mini" data-toggle="${m.id}" data-to="${m.status === 'cancelled' ? 'scheduled' : 'cancelled'}">${m.status === 'cancelled' ? 'Restore' : isRepeating(m) ? 'Cancel all' : 'Cancel'}</button>
        <button class="mini red" data-del="${m.id}">Delete</button>
      </div></div>`).join('') : '<p class="sub">Nothing upcoming.</p>'}
    ${skips.error ? `<p class="sub">Couldn't load skipped dates: ${esc(friendlyError(skips.error))}</p>` : ''}
    ${past.length ? `<h2>Past 30 days</h2>${past.map((m) => `<div class="item cancelled">
      <div class="item-main"><b>${isRepeating(m) ? esc(repeatLabel(m)) : esc(fmtWhen(m.starts_at))}</b> <span class="pill">${m.status === 'cancelled' ? 'Cancelled' : 'Ended'}</span>
        <div class="small left">${esc([m.title, GI_NOGI[m.gi_nogi]].filter(Boolean).join(' · '))}</div></div>
      <div class="item-acts"><button class="mini red" data-del="${m.id}">Delete</button></div></div>`).join('')}` : ''}`;

  wirePicker(root);
  const repeat = root.querySelector('#repeat');
  repeat.onchange = () => {
    root.querySelector('#repeat-box').hidden = !repeat.checked;
    root.querySelector('#date-label').textContent = repeat.checked ? 'Starting' : 'Date';
  };
  // Changing the date moves the default repeat day while only one is picked.
  root.querySelector('#date').onchange = (e) => {
    const picked = root.querySelectorAll('.daypick button[aria-pressed="true"]');
    const d = new Date(`${e.target.value}T12:00:00`);
    if (picked.length <= 1 && !Number.isNaN(d.getTime())) {
      root.querySelectorAll('.daypick button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.day) === d.getDay())));
    }
  };
  root.querySelectorAll('[data-skip]').forEach((b) => { b.onclick = () => pickSkip(id, 'm', all.find((x) => x.id === b.dataset.skip), keys, ctx); });
  root.querySelectorAll('[data-toggle]').forEach((b) => { b.onclick = async () => {
    const m = all.find((x) => x.id === b.dataset.toggle);
    if (b.dataset.to === 'cancelled' && isRepeating(m) && !confirm('Cancel every date of this weekly open mat? To cancel just one week, use Skip a date.')) return;
    const { error: e } = await supabase.from('open_mats').update({ status: b.dataset.to }).eq('id', b.dataset.toggle);
    if (e) return alert(friendlyError(e));
    ctx.reload();
  }; });
  root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    const m = all.find((x) => x.id === b.dataset.del);
    if (!confirm(isRepeating(m) ? 'Delete this weekly open mat and all its dates? (Cancel all keeps it visible as cancelled.)'
      : 'Delete this open mat? (Cancel keeps it visible as cancelled.)')) return;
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
    const days = f.repeat ? pickedDays(root.querySelector('.daypick')) : null;
    if (f.repeat && !days.length) return setMsg(root, 'Pick at least one day to repeat on.');
    if (f.repeat && f.until && f.until < f.date) return setMsg(root, 'The end date must be on or after the start date.');
    if (!f.repeat && (ends || starts) < new Date()) return setMsg(root, "That time has already passed today. Pick a later time or another day.");
    const fee = f.fee === '' ? null : Math.round(Number(f.fee.replace('$', '')) * 100);
    if (fee != null && (Number.isNaN(fee) || fee < 0)) return setMsg(root, 'Fee should be a number, like 10.');
    busy(e.target.querySelector('.btn'), true, 'Posting…');
    const { error: e2 } = await supabase.from('open_mats').insert({
      school_id: id, starts_at: starts.toISOString(), ends_at: ends?.toISOString() || null,
      title: f.title || 'Open mat', details: blank(f.details), gi_nogi: f.gi_nogi, drop_in_fee_cents: fee,
      repeat_days: days, repeat_until: f.repeat ? blank(f.until) : null,
    });
    if (e2) { busy(e.target.querySelector('.btn'), false, 'Post open mat'); return setMsg(root, friendlyError(e2)); }
    ctx.reload();
  };
}
