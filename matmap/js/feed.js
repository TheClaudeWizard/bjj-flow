// Class Feed tab: your gyms' next 7 days (pinned), then announcements from
// every gym you're an approved member of, newest first. The database only
// returns announcements you're allowed to read.
import { supabase } from '../../js/supabase.js';
import { esc, friendlyError, timeAgo, viewPhoto, sheet } from '../../js/ui.js';
import { loadGyms, upcoming } from './data.js';
import { itemHtml, dayLabel, gymColors } from './listing.js';
import { session, activeGyms, ownedGyms, isReady } from './session.js';
import { deleteAnnouncement } from './owner.js';
import { get, set } from './store.js';

// Phones show one column at a time; this remembers which (default: announcements).
const VIEWS = ['schedule', 'announcements'];
const savedView = () => { const v = get('feed-view', 'announcements'); return VIEWS.includes(v) ? v : 'announcements'; };

const PAGE = 50;
let drawSeq = 0;

export async function showFeed(root) {
  const my = ++drawSeq;
  let s;
  try { s = await session(); } catch (e) { return fail(root, e, my); }
  if (my !== drawSeq) return;
  if (!s.user || !isReady(s)) {
    root.innerHTML = `<div class="mm-empty"><p>Request to join a gym on the map.</p>
      <p class="mm-p">Members see their gym's schedule and announcements here.</p>
      <div class="mm-empty-acts"><button class="btn" data-tab-go="map">Open the map</button>
      <a class="btn ghost" href="#/profile">${s.user ? 'Finish profile' : 'Sign in'}</a></div></div>`;
    return;
  }
  const gyms = activeGyms(s);
  const waiting = (s.gyms || []).filter((r) => r.status === 'requested');
  if (!gyms.length) {
    root.innerHTML = `<div class="mm-empty"><p>Request to join a gym on the map.</p>
      ${waiting.length ? `<p class="mm-p">Waiting for ${esc(waiting.map((r) => r.school.name).join(', '))} to approve you.</p>` : ''}
      <div class="mm-empty-acts"><button class="btn" data-tab-go="map">Open the map</button></div></div>`;
    return;
  }
  root.innerHTML = skeleton();
  const ids = gyms.map((r) => r.school_id);
  let sched, posts;
  try {
    [sched, posts] = await Promise.all([
      loadGyms(ids),
      supabase.from('gym_announcements')
        .select('id,school_id,body,photo_path,thumb_path,created_at,updated_at,school:schools(name,logo_path)')
        .order('created_at', { ascending: false }).limit(PAGE)
        .then((r) => { if (r.error) throw r.error; return r.data || []; }),
    ]);
  } catch (e) { return fail(root, e, my); }
  if (my !== drawSeq) return;

  // Photo links: 1-hour signed links, one request for the whole page.
  const paths = posts.flatMap((a) => [a.thumb_path, a.photo_path]).filter(Boolean);
  const signed = new Map();
  if (paths.length) {
    const { data } = await supabase.storage.from('media-private').createSignedUrls(paths, 3600);
    (data || []).forEach((d) => { if (d.signedUrl) signed.set(d.path, d.signedUrl); });
  }
  if (my !== drawSeq) return;

  const owns = new Set(ownedGyms(s).map((r) => r.school_id));
  const days = upcoming(sched, { only: ids, days: 7 });
  const count = days.reduce((n, d) => n + d.items.filter((it) => !it.cancelled).length, 0);
  const view = savedView();
  // 2+ gyms: each gets a color (left bar on its rows) and a filter row above the schedule.
  const multi = ids.length > 1;
  let colors = new Map();
  if (multi) {
    const c = gymColors(ids, get('gym-colors', {}));
    colors = c.classes;
    set('gym-colors', c.saved);
  }
  const savedGym = get('feed-gym', 'all');
  const pick = multi && ids.includes(savedGym) ? savedGym : 'all';
  const filterRow = multi && days.length ? `<div class="mm-gymfilter" role="group" aria-label="Show classes from">
      <button type="button" data-gym="all" aria-pressed="${pick === 'all'}">All</button>
      ${[...gyms].sort((a, b) => a.school.name.localeCompare(b.school.name)).map((r) => `<button type="button" data-gym="${esc(r.school_id)}" aria-pressed="${pick === r.school_id}" title="${esc(r.school.name)}">
        <span class="mm-swatch ${colors.get(r.school_id)}" aria-hidden="true"></span><span class="mm-gymname">${esc(r.school.name)}</span></button>`).join('')}
    </div>` : '';
  // Phones: [Schedule | Announcements] toggle. 768px and wider: both, side by side.
  root.innerHTML = `
    <h1 class="mm-title">This week</h1>
    <p class="mm-sub">${sessions(count, ids.length === 1 ? 'at your gym' : 'at your gyms')}</p>
    <div class="mm-seg" role="tablist" aria-label="Class Feed view">
      ${VIEWS.map((v) => `<button role="tab" data-view="${v}" aria-selected="${v === view}">${v === 'schedule' ? 'Schedule' : 'Announcements'}</button>`).join('')}
    </div>
    <div class="mm-feed" data-view="${view}">
      <section class="mm-col mm-col-schedule" aria-label="Classes this week">
        <div class="mm-col-head"><h2 class="mt0">Schedule</h2></div>
        ${filterRow}
        ${days.length ? days.map((d) => `<div class="day"><div class="day-name">${esc(dayLabel(d.date))}</div>
          ${d.items.map((it) => itemHtml(it, { showGym: multi, gymClass: colors.get(it.gym.id) || '' })).join('')}</div>`).join('')
          : '<p class="sub">No classes or open mats posted for the next 7 days.</p>'}
        ${multi && days.length ? '<p class="sub mm-gymnone" hidden>Nothing from this gym in the next 7 days.</p>' : ''}
      </section>
      <section class="mm-col mm-col-announcements" aria-label="Announcements">
        <div class="mm-col-head"><h2 class="mt0">Announcements</h2>
          ${owns.size ? '<button class="mm-btn mm-newbtn" data-new>+ New</button>' : ''}</div>
        ${posts.length ? posts.map((a) => card(a, owns.has(a.school_id), signed)).join('')
          : '<p class="sub mm-none">No announcements yet.</p>'}
      </section>
    </div>
    ${owns.size ? `<button class="mm-fab" data-new aria-label="New announcement">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>` : ''}`;

  root.querySelectorAll('.mm-seg [data-view]').forEach((b) => { b.onclick = () => {
    const v = b.dataset.view;
    set('feed-view', v);
    root.querySelector('.mm-feed').dataset.view = v;
    root.querySelectorAll('.mm-seg [data-view]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  }; });
  if (multi && days.length) {
    const buttons = root.querySelectorAll('.mm-gymfilter [data-gym]');
    const apply = (id) => {
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gym === id)));
      const col = root.querySelector('.mm-col-schedule');
      col.querySelectorAll('.mm-srow[data-gym]').forEach((row) => { row.hidden = id !== 'all' && row.dataset.gym !== id; });
      let any = false;
      col.querySelectorAll('.day').forEach((d) => {
        const vis = [...d.querySelectorAll('.mm-srow:not([hidden])')];
        d.querySelectorAll('.mm-srow').forEach((r) => r.classList.toggle('mm-lastvis', r === vis[vis.length - 1]));
        d.hidden = !vis.length;
        any = any || vis.length > 0;
      });
      const none = col.querySelector('.mm-gymnone');
      if (none) none.hidden = any;
      // The count under the title follows the filter.
      const n = col.querySelectorAll('.mm-srow:not([hidden]):not(.cancelled)').length;
      const name = buttons.length && id !== 'all' ? gyms.find((r) => r.school_id === id)?.school.name : '';
      root.querySelector('.mm-sub').textContent = sessions(n, name ? `at ${name}` : 'at your gyms');
    };
    buttons.forEach((b) => { b.onclick = () => { set('feed-gym', b.dataset.gym); apply(b.dataset.gym); }; });
    apply(pick);
  }
  root.querySelectorAll('[data-new]').forEach((b) => { b.onclick = async () => {
    // One gym: straight to the composer. More than one: ask which.
    const list = [...owns];
    const id = list.length === 1 ? list[0]
      : await sheet(list.map((x) => ({ label: gyms.find((r) => r.school_id === x)?.school.name || 'Gym', value: x })), 'Post to which gym?');
    if (id) location.hash = `#/school/${id}/post`;
  }; });

  root.querySelectorAll('[data-photo]').forEach((img) => {
    img.onclick = () => viewPhoto(signed.get(img.dataset.photo) || img.src);
  });
  root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    const a = posts.find((x) => x.id === b.dataset.del);
    if (a && await deleteAnnouncement(a)) showFeed(root);
  }; });
}

const sessions = (n, where) => (n ? `${n} session${n === 1 ? '' : 's'} ${where}` : 'Nothing on the schedule yet');

// No card: an orange bar, a mono "NOTICE · GYM · 2H" line, then the text.
function card(a, mine, signed) {
  const name = a.school?.name || 'Your gym';
  const thumb = a.thumb_path ? signed.get(a.thumb_path) : (a.photo_path ? signed.get(a.photo_path) : '');
  const edited = a.updated_at && new Date(a.updated_at) - new Date(a.created_at) > 60e3;
  return `<article class="mm-ann">
    <div class="mm-ann-label">Notice · ${esc(name)} · ${esc(timeAgo(a.created_at))}${edited ? ' · edited' : ''}</div>
    <p class="mm-ann-body">${esc(a.body)}</p>
    ${thumb ? `<img class="mm-ann-photo" src="${esc(thumb)}" alt="Photo from ${esc(name)}" loading="lazy" data-photo="${esc(a.photo_path || '')}">` : ''}
    ${mine ? `<div class="mm-ann-acts"><a class="mm-btn mm-small" href="#/school/${a.school_id}/post/${a.id}">Edit</a>
      <button class="mm-btn mm-small mm-danger" data-del="${a.id}">Delete</button></div>` : ''}
  </article>`;
}

function fail(root, e, my) {
  if (my !== drawSeq) return;
  root.innerHTML = `<div class="banner err">Couldn't load your feed: ${esc(friendlyError(e))}</div>
    <button class="btn ghost" id="retry">Try again</button>`;
  root.querySelector('#retry').onclick = () => showFeed(root);
}

const skeleton = () => `<div class="skel mm-skel-title"></div><div class="skel skel-line w40"></div><div class="skel skel-item"></div><div class="skel skel-item"></div>
  <div class="skel skel-line w30"></div><div class="skel mm-skel-card"></div>`;
