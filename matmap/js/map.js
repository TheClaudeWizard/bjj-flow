// Map tab: verified gyms, a bottom sheet per gym, and "near me".
// No locations are ever stored or sent: "near me" only moves the map.
import { loadMapLib, MAP_STYLE, HOME_CENTER, HOME_ZOOM } from '../../js/geo.js';
import { esc, friendlyError } from '../../js/ui.js';
import { loadAll, upcoming } from './data.js';
import { itemHtml, dayLabel, gymLinks, shareGym } from './listing.js';
import { isFollowing, toggleFollow } from './store.js';

const $ = (id) => document.getElementById(id);
let map, maplibregl, markers = [], started = null, data = null;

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
  msg(data.gyms.length ? '' : 'No gyms on the map yet.');
  if (fit) fitToGyms();
}

function drawMarkers() {
  if (!map) return;
  markers.forEach((m) => m.remove());
  markers = data.gyms.map((g) => {
    const el = document.createElement('button');
    el.className = `pin mm-pin${isFollowing(g.id) ? ' has-mat' : ''}`;
    el.setAttribute('aria-label', g.name);
    el.onclick = (e) => { e.stopPropagation(); openSheet(g.id); };
    return new maplibregl.Marker({ element: el }).setLngLat([g.lng, g.lat]).addTo(map);
  });
}

function drawList() {
  $('map-list').innerHTML = data.gyms.map((g) => `<button class="item mm-row" data-gym="${g.id}">
      <div class="item-main"><b>${esc(g.name)}</b>${isFollowing(g.id) ? ' <span class="pill gold">Following</span>' : ''}
        <div class="small left">${esc([g.city, g.state].filter(Boolean).join(', '))}</div></div>
      <span class="chev">›</span></button>`).join('') || '<p class="sub">No gyms yet.</p>';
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
  const { where, maps, tel, web } = gymLinks(g);
  const days = upcoming(data, { only: [id], days: 7 });
  const following = isFollowing(id);
  $('sheet-body').innerHTML = `
    <h2 class="mm-gym">${esc(g.name)}</h2>
    ${where ? `<p class="mm-addr">${esc(where)}</p>` : ''}
    <div class="mm-actions">
      <a class="mm-act" href="${esc(maps)}" target="_blank" rel="noopener">Directions</a>
      ${tel ? `<a class="mm-act" href="tel:${esc(tel)}">Call</a>` : ''}
      ${web ? `<a class="mm-act" href="${esc(web)}" target="_blank" rel="noopener">Website</a>` : ''}
      <button class="mm-act" id="share">Share</button>
    </div>
    <button class="btn ${following ? 'ghost' : ''}" id="follow">${following ? '✓ Following' : 'Follow'}</button>
    <p class="small left">${following ? 'Its classes show on the Classes tab.' : 'Follow to see its classes on the Classes tab. Saved on this phone, no account.'}</p>
    ${g.description ? `<p class="mm-desc">${esc(g.description)}</p>` : ''}
    <h3 class="mm-h">Next 7 days</h3>
    ${days.length ? days.map((d) => `<div class="day"><div class="day-name">${esc(dayLabel(d.date))}</div>
      ${d.items.map((it) => itemHtml(it, { showGym: false })).join('')}</div>`).join('')
      : '<p class="sub">No classes or open mats posted for the next 7 days.</p>'}`;
  $('share').onclick = () => shareGym(id, g.name);
  $('follow').onclick = () => {
    toggleFollow(id);
    drawMarkers();
    drawList();
    openSheet(id);
  };
  $('sheet').hidden = false;
  $('sheet-backdrop').hidden = false;
  document.body.classList.add('mm-sheet-open');
  $('sheet').scrollTop = 0;
  $('sheet-close').focus({ preventScroll: true });
}

function closeSheet() {
  $('sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  document.body.classList.remove('mm-sheet-open');
}

// Follows changed elsewhere (e.g. an owner's gym was followed for them): redraw.
export function redrawFollows() {
  if (!data) return;
  drawMarkers();
  drawList();
}

export function sheetOpen() { return !$('sheet').hidden; }
export { closeSheet };
