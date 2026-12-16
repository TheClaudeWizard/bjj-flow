// Classes tab: classes and open mats for followed gyms, next 7 days.
import { esc, friendlyError } from '../../js/ui.js';
import { loadAll, upcoming } from './data.js';
import { itemHtml, dayLabel } from './listing.js';
import { follows } from './store.js';
import { managedGyms } from './owner-state.js';

export async function showClasses(root) {
  const ids = follows();
  if (!ids.length) {
    const manages = (await managedGyms()).length > 0;
    if (follows().length) return showClasses(root); // a gym was followed meanwhile
    root.innerHTML = `<div class="mm-empty"><p>Follow a gym on the map to see its classes here.</p>
      <div class="mm-empty-acts"><button class="btn" data-tab-go="map">Open the map</button>
      ${manages ? '<a class="btn ghost" href="#/owner">Manage my gym</a>' : ''}</div></div>`;
    return;
  }
  root.innerHTML = skeleton();
  let data;
  try {
    data = await loadAll();
  } catch (e) {
    root.innerHTML = `<div class="banner err">Couldn't load classes: ${esc(friendlyError(e))}</div>
      <button class="btn ghost" id="retry">Try again</button>`;
    root.querySelector('#retry').onclick = () => showClasses(root);
    return;
  }
  const gone = ids.filter((id) => !data.byId.has(id)).length;
  const days = upcoming(data, { only: ids, days: 7 });
  const names = ids.map((id) => data.byId.get(id)?.name).filter(Boolean);
  root.innerHTML = `
    <p class="sub">${esc(names.join(', ') || 'Your gyms')}</p>
    ${days.length ? days.map((d) => `<div class="day"><div class="day-name">${esc(dayLabel(d.date))}</div>
      ${d.items.map((it) => itemHtml(it)).join('')}</div>`).join('')
      : '<p class="sub">Nothing posted for the next 7 days.</p>'}
    ${gone ? `<p class="small">${gone === 1 ? 'A gym you follow is' : `${gone} gyms you follow are`} no longer on the map.</p>` : ''}`;
}

const skeleton = () => `<div class="skel skel-line w40"></div>${
  [0, 1].map(() => `<div class="skel skel-line w30"></div><div class="skel skel-item"></div><div class="skel skel-item"></div>`).join('')}`;
