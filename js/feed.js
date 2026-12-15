// Feed tab: Following (people you follow, your gyms, you) and Discover
// (recent public posts). Newest first, 20 at a time as you scroll.
import { supabase } from './supabase.js';
import { me, isReady } from './state.js';
import { postsQuery, loadPosts, renderPosts, infiniteScroll, PAGE } from './posts.js';
import { errorBox } from './ui.js';
import { insertAdAfter, AD_EVERY } from './ad-slot.js';

const KEY = 'bjjflow.feedMode';
let mode = localStorage.getItem(KEY) || 'following';
let loadedAt = 0;
let oldest = null;
let done = false;
let loading = false;
let gen = 0;
let observer = null;
let shownCount = 0; // posts drawn since the last reload (for ad spacing)
const $ = (id) => document.getElementById(id);

async function followingFilter(user) {
  const [f, s] = await Promise.all([
    supabase.from('follows').select('followee_id').eq('follower_id', user.id).eq('status', 'accepted'),
    supabase.from('school_members').select('school_id').eq('user_id', user.id).eq('status', 'active'),
  ]);
  const people = [user.id, ...(f.data || []).map((r) => r.followee_id)];
  const schools = (s.data || []).map((r) => r.school_id);
  return `author_id.in.(${people.join(',')})${schools.length ? `,school_id.in.(${schools.join(',')})` : ''}`;
}

let filterCache = null;

async function loadPage(first) {
  if (loading || (done && !first)) return;
  loading = true;
  const my = gen;
  const list = $('feed-list');
  const status = $('feed-status');
  try {
    const { user } = await me();
    let q = postsQuery();
    if (mode === 'following') {
      if (first || !filterCache) filterCache = await followingFilter(user);
      q = q.or(filterCache);
    } else {
      q = q.eq('visibility', 'public');
    }
    if (!first && oldest) q = q.lt('created_at', oldest);
    const { posts, error, fetched, oldest: last } = await loadPosts(q);
    if (my !== gen) return;
    if (error) { status.innerHTML = errorBox('posts', error); return; }
    renderPosts(list, posts, { append: !first, onChange: () => { loadedAt = 0; } });
    // An ad after every 8th post. For Member/School plans the database
    // returns no ads, so nothing is inserted.
    for (const p of posts) {
      shownCount += 1;
      if (shownCount % AD_EVERY === 0) insertAdAfter(list.querySelector(`.post[data-id="${p.id}"]`));
    }
    if (last) oldest = last;
    done = fetched < PAGE;
    if (first && !posts.length) {
      status.innerHTML = mode === 'following'
        ? `<p class="sub center">Nothing here yet. Follow people from <a href="#/search">Find people</a>, check <b>Discover</b>, or post something yourself.</p>`
        : '<p class="sub center">No public posts yet. Be the first!</p>';
    } else {
      status.innerHTML = done && posts.length ? '<p class="small">You\'re all caught up.</p>' : '';
    }
    loadedAt = Date.now();
  } catch (e) {
    if (my === gen) status.innerHTML = errorBox('posts', e);
  } finally {
    loading = false;
  }
}

async function reload() {
  gen += 1;
  loading = false;
  oldest = null;
  done = false;
  shownCount = 0;
  $('feed-list').innerHTML = '';
  $('feed-status').innerHTML = '<p class="small">Loading…</p>';
  await loadPage(true);
}

function setMode(m) {
  mode = m;
  localStorage.setItem(KEY, m);
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  reload();
}

let wired = false;
function wire() {
  wired = true;
  document.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
  $('feed-refresh').onclick = () => { $('feed-scroll').scrollTop = 0; reload(); };
  observer = infiniteScroll($('feed-sentinel'), $('feed-scroll'), () => loadPage(false));
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
}

// Called each time the Feed tab is shown.
export async function showFeed() {
  if (!supabase) return;
  const { user, profile } = await me();
  const gate = $('feed-gate');
  if (!user || !isReady(profile)) {
    gate.hidden = false;
    $('feed-main').hidden = true;
    gate.innerHTML = `<p class="sub center">${user ? 'Finish setting up your profile' : 'Sign in'} on the Account tab to see the feed.</p>`;
    loadedAt = 0;
    return;
  }
  gate.hidden = true;
  $('feed-main').hidden = false;
  if (!wired) wire();
  if (Date.now() - loadedAt > 60000) reload();
}

export function invalidateFeed() { loadedAt = 0; }
