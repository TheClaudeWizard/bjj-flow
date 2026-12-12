// Map library loader, address lookup, and a drag-the-pin picker.
// MapLibre + OpenFreeMap tiles: free, no API key. Loaded only when a map is shown.

const MAPLIBRE = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/dist/maplibre-gl';
export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const HOME_CENTER = [-95.4, 36.05]; // between Tahlequah and Tulsa
export const HOME_ZOOM = 7;

let libPromise;
export function loadMapLib() {
  if (!libPromise) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${MAPLIBRE}.css`;
    document.head.appendChild(css);
    libPromise = import(`${MAPLIBRE}.mjs`).catch((e) => { libPromise = null; throw e; });
  }
  return libPromise;
}

// Address -> {lat, lng} using OpenStreetMap's free lookup. Called once per
// tap of "Find on map", never in a loop (their usage policy).
export async function geocode({ address, city, state, zip }) {
  const q = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'us' });
  if (address) q.set('street', address);
  if (city) q.set('city', city);
  if (state) q.set('state', state);
  if (zip) q.set('postalcode', zip);
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${q}`);
  if (!res.ok) throw new Error('Address lookup failed.');
  let hits = await res.json();
  if (!hits.length && (city || zip)) {
    // Street not found: fall back to just the town so the pin starts close.
    const q2 = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'us',
      q: [city, state, zip].filter(Boolean).join(', ') });
    hits = await (await fetch(`https://nominatim.openstreetmap.org/search?${q2}`)).json();
  }
  return hits.length ? { lat: Number(hits[0].lat), lng: Number(hits[0].lon) } : null;
}

// A small map with one draggable pin. onMove({lat, lng}) fires after each drag.
export async function pinPicker(el, { lat, lng }, onMove) {
  const maplibregl = await loadMapLib();
  const map = new maplibregl.Map({
    container: el, style: MAP_STYLE, center: [lng, lat], zoom: 16,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  const marker = new maplibregl.Marker({ draggable: true, color: '#c9a84c' })
    .setLngLat([lng, lat]).addTo(map);
  marker.on('dragend', () => {
    const p = marker.getLngLat();
    onMove({ lat: p.lat, lng: p.lng });
  });
  // Tapping the map also moves the pin (easier than dragging on a phone).
  map.on('click', (e) => {
    marker.setLngLat(e.lngLat);
    onMove({ lat: e.lngLat.lat, lng: e.lngLat.lng });
  });
  return {
    move(p) { marker.setLngLat([p.lng, p.lat]); map.jumpTo({ center: [p.lng, p.lat], zoom: 16 }); },
    remove() { map.remove(); },
  };
}
