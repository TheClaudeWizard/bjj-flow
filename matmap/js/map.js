// Map tab: verified gyms (no test gyms), a name/town search, an "open mats
// this week" filter, "near me", and a bottom sheet per gym with "Request to join".
// No locations are ever stored or sent: "near me" only moves the map (and,
// while the page is open, shows how far each gym is).
import { supabase } from '../../js/supabase.js';
import { loadMapLib, MAP_STYLE, HOME_CENTER, HOME_ZOOM } from '../../js/geo.js';
import { esc, friendlyError, busy, cap } from '../../js/ui.js';
import { loadAll, upcoming } from './data.js';
import { itemHtml, dayLabel, gymLinks, shareGym, clockParts, dayShort } from './listing.js';
import { session, refresh as refreshSession, isReady, membership } from './session.js';
import { set } from './store.js';

const $ = (id) => document.getElementById(id);
let map, maplibregl, markers = [], started = null, data = null, onlyMats = false, openId = null;
let query = '';
let here = null; // { lat, lng } from "near me", kept in memory only
const pins = new Map(); // gym id -> pin element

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
    $('mats-filter').setAttribute('aria-pressed', String(onlyMats));
    drawMarkers();
    drawList();
  };
  // Search: filters the gyms already loaded (nothing is sent anywhere).
  $('gym-search').oninput = (e) => {
    query = e.target.value.trim().toLowerCase();
    if (!data) return; // still loading: the query applies once gyms arrive
    drawMarkers();
    drawList();
  };
  $('gym-search').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    // Stop the key press from going on to "click" the sheet's ✕, which gets focus.
    e.preventDefault();
    if (!data) return;
    const list = visible();
    e.target.blur();
    if (list.length === 1) { if (map) map.jumpTo({ center: [list[0].lng, list[0].lat], zoom: 12 }); openSheet(list[0].id); }
    else if (list.length && map) fitTo(list);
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
    map.on('style.load', () => warmStyle(map));
    const far = () => $('map').classList.toggle('mm-far', map.getZoom() < 7);
    map.on('zoomend', far);
    map.on('moveend', declutter);
    far();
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
// Gyms with an open mat session (not cancelled) in the next 7 days, worked out once per load.
const matGyms = new WeakMap();
const hasMat = (id) => {
  if (!matGyms.has(data)) {
    matGyms.set(data, new Set(upcoming(data, { days: 7 }).flatMap((d) => d.items)
      .filter((it) => it.type === 'mat' && !it.cancelled).map((it) => it.gym.id)));
  }
  return matGyms.get(data).has(id);
};
const matches = (g) => !query || [g.name, g.city].some((x) => (x || '').toLowerCase().includes(query));
const visible = () => data.gyms.filter((g) => (!onlyMats || hasMat(g.id)) && matches(g));

// The next session at a gym (today or later this week), if any.
function nextUp(id) {
  const first = upcoming(data, { only: [id], days: 7 }).flatMap((d) => d.items).find((it) => !it.cancelled);
  return first || null;
}

function drawMarkers() {
  if (!data) return;
  const list = visible();
  msg(list.length ? '' : query ? 'No gyms match that search.' : onlyMats ? 'No open mats posted for the next 7 days.' : 'No gyms on the map yet.');
  if (!map) return;
  markers.forEach((m) => m.remove());
  pins.clear();
  // Small ink labels; the open gym turns orange and shows its next session.
  markers = list.map((g) => {
    const el = document.createElement('button');
    el.className = `mm-pin${hasMat(g.id) ? ' has-mat' : ''}`;
    el.setAttribute('aria-label', hasMat(g.id) ? `${g.name}, open mat this week` : g.name);
    el.innerHTML = `<span class="mm-pin-label">${esc(g.name)}</span>`;
    el.onclick = (e) => { e.stopPropagation(); openSheet(g.id); };
    pins.set(g.id, el);
    return new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([g.lng, g.lat]).addTo(map);
  });
  markPin();
}

// Highlight the gym whose sheet is open.
function markPin() {
  pins.forEach((el, id) => {
    const on = id === openId;
    el.classList.toggle('on', on);
    const g = data.byId.get(id);
    const nx = on ? nextUp(id) : null;
    el.querySelector('.mm-pin-label').textContent = nx ? `${g.name} · ${pinWhen(nx.start)}` : g.name;
  });
  declutter();
}

// "10:00AM" today, "FRI 6:00PM" later in the week (24-hour phones: "18:00").
function pinWhen(d) {
  const c = clockParts(d);
  const day = dayShort(d);
  return `${day === 'Today' ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `}${c.hm}${c.ap}`;
}

// Labels that would overlap a label already placed shrink to a small square.
// Order: the open gym, then gyms with an open mat, then the rest.
function declutter() {
  if (!map) return;
  const placed = [];
  const order = [...pins].sort(([a, ea], [b, eb]) => (b === openId) - (a === openId)
    || eb.classList.contains('has-mat') - ea.classList.contains('has-mat'));
  for (const [id, el] of order) {
    const g = data.byId.get(id);
    const p = map.project([g.lng, g.lat]);
    const label = el.querySelector('.mm-pin-label').textContent;
    const w = 16 + label.length * 7; // 10px mono caps, close enough
    const box = [p.x - w / 2 - 4, p.y - 34, p.x + w / 2 + 4, p.y];
    const hit = placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    const dot = hit && id !== openId;
    el.classList.toggle('mm-dot', dot);
    // Stacking: open gym on top, then labels, then squares (so a square's tap
    // area never covers a neighbour's label).
    el.style.zIndex = id === openId ? '3' : dot ? '1' : '2';
    if (!dot) placed.push(box);
  }
}

function drawList() {
  if (!data) return;
  $('map-list').innerHTML = visible().map((g) => `<button class="mm-row" data-gym="${g.id}">
      <span class="mm-what"><b>${esc(g.name)}</b>
        <span>${esc([g.city, g.state].filter(Boolean).join(', '))}${here ? ` · ${esc(miles(g))}` : ''}</span></span>
      ${hasMat(g.id) ? '<span class="mm-tag mat">Open mat</span>' : ''}
      <span class="chev" aria-hidden="true">›</span></button>`).join('') || '<p class="sub mm-none">Nothing to show.</p>';
  $('map-list').querySelectorAll('[data-gym]').forEach((b) => { b.onclick = () => openSheet(b.dataset.gym); });
}

function fitToGyms() { if (map && data.gyms.length) fitTo(data.gyms); }
function fitTo(gyms) {
  if (gyms.length === 1) { map.jumpTo({ center: [gyms[0].lng, gyms[0].lat], zoom: 11 }); return; }
  const b = new maplibregl.LngLatBounds();
  gyms.forEach((g) => b.extend([g.lng, g.lat]));
  // Room for the labels: wide sideways, and the search bar on top.
  map.fitBounds(b, { padding: { top: 110, bottom: 70, left: 100, right: 100 }, maxZoom: 12, duration: 0 });
}

// Straight-line distance from "near me", e.g. "0.4 MI".
function miles(g) {
  const r = Math.PI / 180;
  const a = Math.sin(((g.lat - here.lat) * r) / 2) ** 2
    + Math.cos(here.lat * r) * Math.cos(g.lat * r) * Math.sin(((g.lng - here.lng) * r) / 2) ** 2;
  const mi = 3958.8 * 2 * Math.asin(Math.sqrt(a));
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

function toggleList() {
  const l = $('map-list');
  l.hidden = !l.hidden;
  $('list-toggle').classList.toggle('on', !l.hidden);
  $('list-toggle').setAttribute('aria-pressed', String(!l.hidden));
}

function nearMe() {
  if (!navigator.geolocation || !map) return;
  navigator.geolocation.getCurrentPosition(
    (p) => {
      here = { lat: p.coords.latitude, lng: p.coords.longitude };
      map.flyTo({ center: [here.lng, here.lat], zoom: 10 });
      drawList();
      if (openId && !$('sheet').hidden) openSheet(openId); // show the distance
    },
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
  // The next 3 sessions up top (with their day), the rest of the week below.
  const all = days.flatMap((d) => d.items);
  const first = all.slice(0, 3);
  const firstIds = new Set(first.map((it) => it.type + it.id + it.start.getTime()));
  const later = days.map((d) => ({ ...d, items: d.items.filter((it) => !firstIds.has(it.type + it.id + it.start.getTime())) }))
    .filter((d) => d.items.length);
  $('sheet-body').innerHTML = `
    <p class="mm-kicker">Verified${here ? ` · ${esc(miles(g))}` : ''}</p>
    <h2 class="mm-gym">${esc(g.name)}</h2>
    ${where ? `<p class="mm-addr">${esc(where)}</p>` : ''}
    <div class="mm-next">
      ${first.length ? first.map((it) => itemHtml(it, { showGym: false, showDay: true })).join('')
        : '<p class="sub mm-none">No classes or open mats posted for the next 7 days.</p>'}
    </div>
    <div class="mm-actions">
      <a class="mm-act" href="${esc(maps)}" target="_blank" rel="noopener">Directions</a>
      ${tel ? `<a class="mm-act" href="tel:${esc(tel)}">Call</a>` : ''}
      ${web ? `<a class="mm-act" href="${esc(web)}" target="_blank" rel="noopener">Website</a>` : ''}
      <button class="mm-act" id="share">Share</button>
    </div>
    <div id="join" class="mm-join"><div class="skel skel-item"></div></div>
    ${g.description ? `<h3 class="mm-h">About</h3><p class="mm-desc">${esc(g.description)}</p>` : ''}
    ${later.length ? `<h3 class="mm-h">Later this week</h3>${later.map((d) => `<div class="day"><div class="day-name">${esc(dayLabel(d.date))}</div>
      ${d.items.map((it) => itemHtml(it, { showGym: false })).join('')}</div>`).join('')}` : ''}
    <div id="roster"></div>`;
  $('share').onclick = () => shareGym(id, g.name);
  drawJoin(id);
  drawRoster(id);
  $('sheet').hidden = false;
  $('sheet-backdrop').hidden = false;
  document.body.classList.add('mm-sheet-open');
  markPin();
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
    el.innerHTML = '<p class="mm-state ok">You\'re a member</p><button class="link red" id="leave">Leave this gym</button>';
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
    drawRoster(id);
  });
  el.querySelector('#leave')?.addEventListener('click', async () => {
    if (!confirm(m.status === 'active' ? 'Leave this gym? You\'ll stop seeing its announcements.' : 'Cancel your request?')) return;
    const { error } = await supabase.from('school_members').delete().eq('school_id', id).eq('user_id', s.user.id);
    if (error) return alert(friendlyError(error));
    await refreshSession();
    drawJoin(id);
    drawRoster(id);
  });
}

// Roster: only for active members (owners included). gym_roster() returns
// nothing to anyone else, and only name, @username, belt and owner.
let rosterSeq = 0;
async function drawRoster(id) {
  const el = $('roster');
  const my = ++rosterSeq; // only the newest call draws
  const stale = () => my !== rosterSeq || openId !== id || !el?.isConnected;
  let s;
  try { s = await session(); } catch { return; }
  if (stale()) return;
  if (membership(s, id)?.status !== 'active') { el.innerHTML = ''; return; }
  el.innerHTML = '<h3 class="mm-h">Roster</h3><div class="skel skel-item"></div>';
  const { data: people, error } = await supabase.rpc('gym_roster', { p_school: id });
  if (stale()) return;
  if (error) { el.innerHTML = `<h3 class="mm-h">Roster</h3><p class="sub mm-none">Couldn't load the roster: ${esc(friendlyError(error))}</p>`; return; }
  if (!people?.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<h3 class="mm-h">Roster · ${people.length}</h3>
    <ul class="mm-roster">${people.map((p) => `<li>
      <span class="mm-roster-who"><b>${esc(p.display_name || p.username || 'Member')}</b>${p.username ? `<span>@${esc(p.username)}</span>` : ''}</span>
      ${p.is_owner ? '<span class="mm-tag">Owner</span>' : ''}
      ${p.belt ? `<span class="belt ${esc(p.belt)}">${esc(cap(p.belt))}</span>` : ''}</li>`).join('')}</ul>`;
}

function closeSheet() {
  openId = null;
  if (data) markPin();
  $('sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  document.body.classList.remove('mm-sheet-open');
}

// Session changed (signed in/out, joined): redraw the open sheet's join area.
export function sessionChanged() {
  if (openId && !$('sheet').hidden) { drawJoin(openId); drawRoster(openId); }
}

export function sheetOpen() { return !$('sheet').hidden; }
export { closeSheet };

// ── Map colors ───────────────────────────────────────────────
// Light, warm and quiet so the pins carry the color: cream land, white roads,
// muted water and parks, gray labels, no POI icons or road shields.
// Works on any OpenMapTiles-style vector style (OpenFreeMap "liberty").
const C = {
  land: '#F1EEE8', landuse: '#ECE8E1', park: '#DFE3D5', water: '#CCD9DF', waterLine: '#BBCBD2',
  building: '#E5E0D7', buildingEdge: '#D9D3C8', road: '#FFFFFF', casing: '#DCD7CD', rail: '#D3D0C9',
  boundary: '#BDB7AC', label: '#666666',
};
function warmStyle(m) {
  for (const l of m.getStyle()?.layers || []) {
    const k = `${l['source-layer'] || ''} ${l.id}`.toLowerCase();
    const paint = (prop, v) => { try { m.setPaintProperty(l.id, prop, v); } catch { /* not this layer type */ } };
    const hide = () => { try { m.setLayoutProperty(l.id, 'visibility', 'none'); } catch { /* ignore */ } };
    if (l.type === 'background') paint('background-color', C.land);
    else if (l.type === 'fill') {
      if (/water|ocean|lake|river/.test(k)) { paint('fill-color', C.water); paint('fill-outline-color', C.water); }
      else if (/park|wood|forest|grass|scrub|wetland|farmland|meadow|cemetery|pitch|golf|landcover/.test(k)) { paint('fill-color', C.park); paint('fill-outline-color', C.park); }
      else if (/building/.test(k)) { paint('fill-color', C.building); paint('fill-outline-color', C.buildingEdge); }
      else { paint('fill-color', C.landuse); paint('fill-outline-color', C.landuse); }
      paint('fill-pattern', undefined);
    } else if (l.type === 'fill-extrusion') paint('fill-extrusion-color', C.building);
    else if (l.type === 'line') {
      if (/water|river|stream|canal|ditch|drain/.test(k)) paint('line-color', C.waterLine);
      else if (/casing/.test(k)) paint('line-color', C.casing);
      else if (/rail|transit|ferry|cable/.test(k)) paint('line-color', C.rail);
      else if (/boundary|admin/.test(k)) paint('line-color', C.boundary);
      else paint('line-color', C.road);
    } else if (l.type === 'symbol') {
      if (/poi|shield|aerodrome|aeroway|oneway|housenumber|mountain/.test(k)) hide();
      else { paint('text-color', C.label); paint('text-halo-color', C.land); paint('icon-opacity', 0); }
    } else if (l.type === 'hillshade') paint('hillshade-exaggeration', 0.08);
    else if (l.type === 'raster') { paint('raster-saturation', -0.85); paint('raster-opacity', 0.6); }
  }
}
