// Map tab: verified gyms + "open mats this week". Works logged out.
// No user locations are ever stored or sent: "Near me" only moves the map.
import { supabase } from './supabase.js';
import { loadMapLib, MAP_STYLE, HOME_CENTER, HOME_ZOOM } from './geo.js';
import { esc, fmtWhen, GI_NOGI, fmtFee, friendlyError, startOfToday, matOver } from './ui.js';
import { PUBLIC_COLS } from './schools.js';

let map, maplibregl;
let markers = [];
let schools = [];
let matsBySchool = new Map();
let onlyMats = false;
let loadedAt = 0;
let started = false;
const $ = (id) => document.getElementById(id);

function msg(text) {
  const el = $('map-msg');
  el.hidden = !text;
  el.textContent = text || '';
}

async function loadData() {
  const now = Date.now();
  const [sRes, oRes] = await Promise.all([
    supabase.from('schools').select(PUBLIC_COLS).eq('status', 'verified'),
    supabase.from('open_mats').select('id,school_id,starts_at,ends_at,title,gi_nogi,drop_in_fee_cents')
      .eq('status', 'scheduled')
      .gte('starts_at', startOfToday())
      .lte('starts_at', new Date(now + 7 * 86400e3).toISOString())
      .order('starts_at'),
  ]);
  if (sRes.error) throw Object.assign(sRes.error, { what: 'gyms' });
  if (oRes.error) throw Object.assign(oRes.error, { what: 'open mats' });
  schools = (sRes.data || []).filter((s) => s.lat != null && s.lng != null);
  matsBySchool = new Map();
  // Today's open mats that already finished don't count as "this week".
  for (const m of (oRes.data || []).filter((x) => !matOver(x))) {
    if (!matsBySchool.has(m.school_id)) matsBySchool.set(m.school_id, []);
    matsBySchool.get(m.school_id).push(m);
  }
  loadedAt = Date.now();
}

function popupHtml(s) {
  const mats = matsBySchool.get(s.id) || [];
  const next = mats[0];
  return `<div class="pop">
    <b>${esc(s.name)}</b>
    <div class="pop-sub">${esc([s.city, s.state].filter(Boolean).join(', '))}</div>
    ${next ? `<div class="pop-mat">Open mat: ${esc(fmtWhen(next.starts_at))}
      <br><span class="pop-sub">${esc([GI_NOGI[next.gi_nogi], fmtFee(next.drop_in_fee_cents)].filter(Boolean).join(' · '))}</span>
      ${mats.length > 1 ? `<br><span class="pop-sub">+${mats.length - 1} more this week</span>` : ''}</div>` : ''}
    <a class="pop-link" href="#/school/${s.id}">View gym ›</a>
  </div>`;
}

function visible() {
  return onlyMats ? schools.filter((s) => matsBySchool.has(s.id)) : schools;
}

function drawMarkers() {
  markers.forEach((m) => m.remove());
  markers = visible().map((s) => {
    const el = document.createElement('div');
    el.className = `pin${matsBySchool.has(s.id) ? ' has-mat' : ''}`;
    el.setAttribute('aria-label', s.name);
    return new maplibregl.Marker({ element: el })
      .setLngLat([s.lng, s.lat])
      .setPopup(new maplibregl.Popup({ offset: 14, closeButton: false, maxWidth: '240px' }).setHTML(popupHtml(s)))
      .addTo(map);
  });
  drawList();
  const n = visible().length;
  if (!n) msg(onlyMats ? 'No open mats posted for the next 7 days.' : 'No verified gyms yet. Add yours!');
  else msg('');
}

function drawList() {
  const list = visible().slice().sort((a, b) => {
    const ma = matsBySchool.get(a.id)?.[0]?.starts_at || '9';
    const mb = matsBySchool.get(b.id)?.[0]?.starts_at || '9';
    return ma.localeCompare(mb) || a.name.localeCompare(b.name);
  });
  $('map-list').innerHTML = list.map((s) => {
    const next = matsBySchool.get(s.id)?.[0];
    return `<a class="item" href="#/school/${s.id}"><div class="item-main"><b>${esc(s.name)}</b>
      <div class="small left">${esc([s.city, s.state].filter(Boolean).join(', '))}</div>
      ${next ? `<div class="small left green">Open mat ${esc(fmtWhen(next.starts_at))}</div>` : ''}</div>
      <span class="chev">›</span></a>`;
  }).join('') || '<p class="sub">Nothing to show.</p>';
}

function fitToGyms() {
  const list = visible();
  if (!list.length) return;
  if (list.length === 1) { map.jumpTo({ center: [list[0].lng, list[0].lat], zoom: 11 }); return; }
  const b = new maplibregl.LngLatBounds();
  list.forEach((s) => b.extend([s.lng, s.lat]));
  map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 });
}

async function refresh({ fit = false } = {}) {
  try {
    await loadData();
    drawMarkers();
    if (fit) fitToGyms();
  } catch (e) {
    msg(`Couldn't load ${e.what || 'gyms'}: ${friendlyError(e)}${e.code ? ` (code ${e.code})` : ''}`);
    console.error(e);
  }
}

async function start() {
  started = true;
  msg('Loading map…');
  try {
    maplibregl = await loadMapLib();
  } catch (e) {
    started = false;
    msg("Couldn't load the map. Check your connection and open this tab again.");
    return;
  }
  map = new maplibregl.Map({
    container: 'map', style: MAP_STYLE, center: HOME_CENTER, zoom: HOME_ZOOM,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  await refresh({ fit: true });

  $('mats-filter').onclick = () => {
    onlyMats = !onlyMats;
    $('mats-filter').classList.toggle('on', onlyMats);
    drawMarkers();
  };
  $('list-toggle').onclick = () => {
    const l = $('map-list');
    l.hidden = !l.hidden;
    $('list-toggle').classList.toggle('on', !l.hidden);
  };
  $('near-me').onclick = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (p) => map.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 10 }),
      () => alert('Location is off for this app. You can still drag the map.'),
      { maximumAge: 600000, timeout: 10000 },
    );
  };
}

// Called every time the Map tab is shown.
export function showMap() {
  if (!supabase) { msg('Supabase is not configured.'); return; }
  if (!started) { start(); return; }
  if (map) {
    map.resize();
    if (Date.now() - loadedAt > 60000) refresh();
  }
}

// Called after a gym or open mat changes, so the map isn't stale.
export function invalidateMap() { loadedAt = 0; }
