// Map tab: verified gyms (no test gyms), an "open mats this week" filter,
// "near me", and a bottom sheet per gym with "Request to join".
// No locations are ever stored or sent: "near me" only moves the map.
import { supabase } from '../../js/supabase.js';
import { loadMapLib, MAP_STYLE, HOME_CENTER, HOME_ZOOM } from '../../js/geo.js';
import { esc, friendlyError, busy } from '../../js/ui.js';
import { loadAll, upcoming } from './data.js';
import { itemHtml, dayLabel, gymLinks, shareGym } from './listing.js';
import { session, refresh as refreshSession, isReady, membership } from './session.js';
import { set } from './store.js';

const $ = (id) => document.getElementById(id);
let map, maplibregl, markers = [], started = null, data = null, onlyMats = false, openId = null;

function msg(text) {
  const el = $('map-msg');
  el.hidden = !text;
  el.textContent = text || '';
}

export function showMap() {
  if (!started) started = start();
  else refresh();
  return started;
}

// Opened from a shared gym link: show that gym's sheet once gyms are loaded.
export async function openGym(id) {
  await showMap();
  if (!data) return; // load failed; the map shows the error
  if (!data.byId.has(id)) { msg("That gym isn't on the map right now."); return; }
  const g = data.byId.get(id);
  if (map) map.jumpTo({ center: [g.lng, g.lat], zoom: 12 });
  openSheet(id);
}

async function start() {
  $('near-me').onclick = nearMe;
  $('list-toggle').onclick = toggleList;
  $('mats-filter').onclick = () => {
    onlyMats = !onlyMats;
    $('mats-filter').classList.toggle('on', onlyMats);
    drawMarkers();
    drawList();
  };
  $('sheet-close').onclick = closeSheet;
  $('sheet-backdrop').onclick = closeSheet;
  try {
    maplibregl = await loadMapLib();
    map = new maplibregl.Map({
      container: 'map', style: MAP_STYLE, center: HOME_CENTER, zoom: HOME_ZOOM,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  } catch {
    msg("Couldn't load the map. You can still use the gym list.");
  }
  await refresh({ fit: true });
  $('map-skel').hidden = true;
}

async function refresh({ fit = false } = {}) {
  try {
    data = await loadAll();
  } catch (e) {
    msg(`Couldn't load gyms: ${friendlyError(e)}`);
    console.error(e);
    return;
  }
  drawMarkers();
  drawList();
  if (fit) fitToGyms();
}

// Gyms with an open mat in the next 7 days.
const hasMat = (id) => data.mats.some((m) => m.school_id === id && m.status !== 'cancelled');
const visible = () => (onlyMats ? data.gyms.filter((g) => hasMat(g.id)) : data.gyms);

function drawMarkers() {
  const list = visible();
  msg(list.length ? '' : onlyMats ? 'No open mats posted for the next 7 days.' : 'No gyms on the map yet.');
  if (!map) return;
  markers.forEach((m) => m.remove());
  markers = list.map((g) => {
    const el = document.createElement('button');
    el.className = `pin mm-pin${hasMat(g.id) ? ' has-mat' : ''}`;
    el.setAttribute('aria-label', g.name);
    el.onclick = (e) => { e.stopPropagation(); openSheet(g.id); };
    return new maplibregl.Marker({ element: el }).setLngLat([g.lng, g.lat]).addTo(map);
  });
}

function drawList() {
  $('map-list').innerHTML = visible().map((g) => `<button class="item mm-row" data-gym="${g.id}">
      <div class="item-main"><b>${esc(g.name)}</b>${hasMat(g.id) ? ' <span class="pill green">Open mat</span>' : ''}
        <div class="small left">${esc([g.city, g.state].filter(Boolean).join(', '))}</div></div>
      <span class="chev">›</span></button>`).join('') || '<p class="sub">Nothing to show.</p>';
  $('map-list').querySelectorAll('[data-gym]').forEach((b) => { b.onclick = () => openSheet(b.dataset.gym); });
}

function fitToGyms() {
  if (!map || !data.gyms.length) return;
  if (data.gyms.length === 1) { map.jumpTo({ center: [data.gyms[0].lng, data.gyms[0].lat], zoom: 11 }); return; }
  const b = new maplibregl.LngLatBounds();
  data.gyms.forEach((g) => b.extend([g.lng, g.lat]));
  map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 });
}

function toggleList() {
  const l = $('map-list');
  l.hidden = !l.hidden;
  $('list-toggle').classList.toggle('on', !l.hidden);
}

function nearMe() {
  if (!navigator.geolocation || !map) return;
  navigator.geolocation.getCurrentPosition(
    (p) => map.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 10 }),
    () => alert('Location is off for this app. You can still drag the map.'),
    { maximumAge: 600000, timeout: 10000 },
  );
}

// ── Bottom sheet ─────────────────────────────────────────────
function openSheet(id) {
  const g = data?.byId.get(id);
  if (!g) return;
  openId = id;
  const { where, maps, tel, web } = gymLinks(g);
  const days = upcoming(data, { only: [id], days: 7 });
  $('sheet-body').innerHTML = `
    <h2 class="mm-gym">${esc(g.name)}</h2>
    ${where ? `<p class="mm-addr">${esc(where)}</p>` : ''}
    <div class="mm-actions">
      <a class="mm-act" href="${esc(maps)}" target="_blank" rel="noopener">Directions</a>
      ${tel ? `<a class="mm-act" href="tel:${esc(tel)}">Call</a>` : ''}
      ${web ? `<a class="mm-act" href="${esc(web)}" target="_blank" rel="noopener">Website</a>` : ''}
      <button class="mm-act" id="share">Share</button>
    </div>
    <div id="join" class="mm-join"><div class="skel skel-item"></div></div>
    ${g.description ? `<p class="mm-desc">${esc(g.description)}</p>` : ''}
    <h3 class="mm-h">Next 7 days</h3>
    ${days.length ? days.map((d) => `<div class="day"><div class="day-name">${esc(dayLabel(d.date))}</div>
      ${d.items.map((it) => itemHtml(it, { showGym: false })).join('')}</div>`).join('')
      : '<p class="sub">No classes or open mats posted for the next 7 days.</p>'}`;
  $('share').onclick = () => shareGym(id, g.name);
  drawJoin(id);
  $('sheet').hidden = false;
  $('sheet-backdrop').hidden = false;
  document.body.classList.add('mm-sheet-open');
  $('sheet').scrollTop = 0;
  $('sheet-close').focus({ preventScroll: true });
}

// "Request to join" and its states. The database checks everything again.
async function drawJoin(id) {
  const el = $('join');
  let s;
  try { s = await session(); } catch { s = null; }
  if (openId !== id || !el.isConnected) return;
  const m = membership(s, id);
  const signIn = (label) => {
    el.innerHTML = `<button class="btn" id="join-go">${label}</button>
      <p class="small left">Members see the gym's announcements and schedule in Class Feed.</p>`;
    el.querySelector('#join-go').onclick = () => { set('join-after', { id, at: Date.now() }); closeSheet(); location.hash = '#/profile'; };
  };
  if (!s?.user) return signIn('Sign in to request to join');
  if (!isReady(s)) return signIn('Finish your profile to join');
  if (m?.role === 'owner' && m.status === 'active') {
    el.innerHTML = `<p class="mm-state">You run this gym.</p><a class="btn ghost" href="#/school/${id}">Manage my gym</a>`;
    return;
  }
  if (m?.status === 'active') {
    el.innerHTML = '<p class="mm-state ok">✓ You\'re a member</p><button class="link red" id="leave">Leave this gym</button>';
  } else if (m?.status === 'requested') {
    el.innerHTML = '<p class="mm-state">Request sent. The gym owner will approve you.</p><button class="link" id="leave">Cancel request</button>';
  } else if (m?.status === 'removed') {
    el.innerHTML = '<p class="mm-state">Talk to the gym if you\'d like to rejoin.</p>';
    return;
  } else {
    el.innerHTML = '<button class="btn" id="request">Request to join</button><div class="msg"></div>';
  }
  el.querySelector('#request')?.addEventListener('click', async (e) => {
    busy(e.target, true, 'Sending…');
    const { error } = await supabase.from('school_members').insert({ school_id: id });
    if (error) {
      busy(e.target, false, 'Request to join');
      el.querySelector('.msg').textContent = friendlyError(error);
      el.querySelector('.msg').className = 'msg err';
      return;
    }
    await refreshSession();
    drawJoin(id);
  });
  el.querySelector('#leave')?.addEventListener('click', async () => {
    if (!confirm(m.status === 'active' ? 'Leave this gym? You\'ll stop seeing its announcements.' : 'Cancel your request?')) return;
    const { error } = await supabase.from('school_members').delete().eq('school_id', id).eq('user_id', s.user.id);
    if (error) return alert(friendlyError(error));
    await refreshSession();
    drawJoin(id);
  });
}

function closeSheet() {
  openId = null;
  $('sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  document.body.classList.remove('mm-sheet-open');
}

// Session changed (signed in/out, joined): redraw the open sheet's join area.
export function sessionChanged() {
  if (openId && !$('sheet').hidden) drawJoin(openId);
}

export function sheetOpen() { return !$('sheet').hidden; }
export { closeSheet };
