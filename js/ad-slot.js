// The one ad component (FEATURES 3.6). Today it shows house/sponsor ads you
// upload in Admin → Ads. Later an ad-network unit can go in here without
// touching the feed. Free users only: the database returns NO ads to
// Member/School plans (0022), so for them this draws nothing.
import { supabase } from './supabase.js';
import { publicUrl } from './media.js';
import { esc, safeUrl } from './ui.js';

export const AD_EVERY = 8; // one ad after every 8 posts

let cache = null;
let cachedAt = 0;

async function getAds() {
  if (cache && Date.now() - cachedAt < 10 * 60 * 1000) return cache;
  const { data, error } = await supabase.from('ads').select('id,sponsor_name,headline,image_path,link_url,weight');
  cache = error ? [] : data || [];
  cachedAt = Date.now();
  return cache;
}

export function resetAds() { cache = null; }

// Weighted random pick, avoiding the ad shown just before when possible.
function pick(ads, avoid) {
  const pool = ads.length > 1 ? ads.filter((a) => a.id !== avoid) : ads;
  let r = Math.random() * pool.reduce((n, a) => n + (a.weight || 1), 0);
  for (const a of pool) { r -= a.weight || 1; if (r <= 0) return a; }
  return pool[0];
}

function html(ad) {
  const link = safeUrl(ad.link_url);
  const inner = `${ad.image_path ? `<img src="${esc(publicUrl('ads', ad.image_path))}" alt="" loading="lazy">` : ''}
    <div class="ad-text">${ad.headline ? `<b>${esc(ad.headline)}</b>` : ''}<span>${esc(ad.sponsor_name)}</span></div>`;
  return `<aside class="ad-slot" data-ad="${ad.id}"><div class="ad-label">Sponsored</div>
    ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener sponsored nofollow">${inner}</a>` : inner}</aside>`;
}

let lastAd = null;
const seen = new WeakSet();
const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting && !seen.has(e.target)) {
      seen.add(e.target);
      supabase.rpc('ad_event', { p_ad: e.target.dataset.ad, p_kind: 'impression' }).then(() => {}, () => {});
    }
  }
}, { threshold: 0.5 }) : null;

// Put an ad right after `afterEl`. Does nothing if there are no ads for this user.
export async function insertAdAfter(afterEl) {
  const ads = await getAds();
  if (!ads.length || !afterEl?.isConnected) return;
  const ad = pick(ads, lastAd);
  lastAd = ad.id;
  afterEl.insertAdjacentHTML('afterend', html(ad));
  const el = afterEl.nextElementSibling;
  io?.observe(el);
  el.querySelector('a')?.addEventListener('click', () => {
    supabase.rpc('ad_event', { p_ad: ad.id, p_kind: 'click' }).then(() => {}, () => {});
  });
}
