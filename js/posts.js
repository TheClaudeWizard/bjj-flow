// Shared post code: load a page of posts with authors/photos/likes, draw
// post cards, and handle like / delete / block. Used by the Feed tab,
// profiles, gym pages and the single-post screen.
import { supabase } from './supabase.js';
import { me } from './state.js';
import { attachUrls, avatarUrl, removeFiles } from './media.js';
import { esc, timeAgo, sheet, viewPhoto, friendlyError } from './ui.js';
import { playbackUrl, fmtDuration } from './video.js';
import { loadHidden, isHidden, report } from './report.js';

export const PAGE = 20;
const POST_COLS = 'id,author_id,school_id,body,visibility,like_count,comment_count,created_at,'
  + 'media(id,kind,bucket,path,thumb_path,width,height,duration_s,position)';

// Start a posts query; callers add filters, then pass it to loadPosts().
export const postsQuery = () => supabase.from('posts').select(POST_COLS)
  .order('created_at', { ascending: false }).limit(PAGE);

// People cards by id (blocked people and hidden minors come back missing).
export async function cardsById(ids) {
  const list = [...new Set(ids)].filter(Boolean);
  if (!list.length) return new Map();
  const { data } = await supabase.from('profile_cards')
    .select('id,username,display_name,avatar_path,belt').in('id', list);
  return new Map((data || []).map((c) => [c.id, c]));
}

// Run a posts query and add .author, .school, .liked, and photo URLs.
// Also returns `fetched` (rows before hiding) and `oldest` (for paging),
// because posts you reported are dropped from `posts`.
// keepReported: the admin queue must see posts even if the admin reported them.
export async function loadPosts(query, { keepReported = false } = {}) {
  const { data: rows, error } = await query;
  if (error) return { posts: [], error, fetched: 0, oldest: null };
  await loadHidden();
  const posts = keepReported ? rows : rows.filter((p) => !isHidden('post', p.id));
  const { user } = await me();
  const ids = posts.map((p) => p.id);
  const schoolIds = [...new Set(posts.map((p) => p.school_id).filter(Boolean))];
  const [authors, schools, likes] = await Promise.all([
    cardsById(posts.map((p) => p.author_id)),
    schoolIds.length ? supabase.from('schools').select('id,name').in('id', schoolIds) : { data: [] },
    ids.length && user ? supabase.from('likes').select('post_id').eq('user_id', user.id).in('post_id', ids) : { data: [] },
    attachUrls(posts.flatMap((p) => p.media || [])),
  ]);
  const liked = new Set((likes.data || []).map((l) => l.post_id));
  const schoolMap = new Map((schools.data || []).map((s) => [s.id, s]));
  for (const p of posts) {
    p.author = authors.get(p.author_id);
    p.school = schoolMap.get(p.school_id);
    p.liked = liked.has(p.id);
    p.media = (p.media || []).sort((a, b) => a.position - b.position);
  }
  return { posts, error: null, fetched: rows.length, oldest: rows.length ? rows[rows.length - 1].created_at : null };
}

export function avatar(card, size = 36) {
  const src = avatarUrl(card?.avatar_path);
  const letter = esc((card?.display_name || card?.username || '?')[0].toUpperCase());
  return src
    ? `<img class="avatar" style="width:${size}px;height:${size}px" src="${esc(src)}" alt="" loading="lazy">`
    : `<span class="avatar ph" style="width:${size}px;height:${size}px">${letter}</span>`;
}

const VIS = { followers: '🔒 Followers', school: '🏫 Members' };

function photos(media) {
  const imgs = media.filter((m) => m.kind === 'image' && m.url);
  if (!imgs.length) return '';
  const one = imgs.length === 1;
  return `<div class="photos n${imgs.length}">${imgs.map((m) => `<img src="${esc(one ? m.url : m.thumbUrl)}"
    data-full="${esc(m.url)}" alt="" loading="lazy" ${one && m.width ? `style="aspect-ratio:${m.width}/${m.height}"` : ''}>`).join('')}</div>`;
}

// Video: poster + play button only. Nothing is downloaded until you tap
// (no autoplay, preload="none").
function videoBox(media) {
  const v = media.find((m) => m.kind === 'video');
  if (!v) return '';
  const ratio = v.width && v.height ? `aspect-ratio:${v.width}/${v.height}` : 'aspect-ratio:16/9';
  return `<div class="vid" style="${ratio}" data-bucket="${esc(v.bucket)}" data-path="${esc(v.path)}" data-poster="${esc(v.thumbUrl)}">
    ${v.thumbUrl ? `<img src="${esc(v.thumbUrl)}" alt="" loading="lazy">` : ''}
    <button class="play" aria-label="Play video">▶</button>
    ${v.duration_s ? `<span class="dur">${fmtDuration(Number(v.duration_s))}</span>` : ''}
  </div>`;
}

async function playVideo(box) {
  const btn = box.querySelector('.play');
  if (btn) btn.textContent = '…';
  try {
    const src = await playbackUrl(box.dataset.bucket, box.dataset.path);
    const vid = document.createElement('video');
    vid.controls = true;
    vid.playsInline = true;
    vid.setAttribute('playsinline', '');
    vid.preload = 'none';
    if (box.dataset.poster) vid.poster = box.dataset.poster;
    vid.src = src;
    box.replaceChildren(vid);
    box.classList.add('playing');
    await vid.play().catch(() => {}); // if the phone blocks it, the ▶ in the controls still works
  } catch (e) {
    if (btn) btn.textContent = '▶';
    alert(`Couldn't play this video. ${friendlyError(e)}`);
  }
}

export function postCard(p) {
  const a = p.author;
  const who = p.school
    ? `<a class="who" href="#/school/${p.school_id}"><span class="avatar ph school">🏫</span>
        <span><b>${esc(p.school.name)}</b><span class="meta">${a ? `by @${esc(a.username)} · ` : ''}${timeAgo(p.created_at)}</span></span></a>`
    : `<a class="who" href="${a ? `#/u/${esc(a.username)}` : '#'}">${avatar(a)}
        <span><b>${esc(a?.display_name || a?.username || 'Member')}</b><span class="meta">${a ? `@${esc(a.username)} · ` : ''}${timeAgo(p.created_at)}</span></span></a>`;
  return `<article class="post" data-id="${p.id}">
    <header>${who}<button class="more" aria-label="More">⋯</button></header>
    ${p.body ? `<div class="post-body">${esc(p.body)}</div>` : ''}
    ${photos(p.media)}
    ${videoBox(p.media)}
    <footer>
      <button class="like ${p.liked ? 'on' : ''}" aria-label="Like">${p.liked ? '♥' : '♡'} <span>${p.like_count || ''}</span></button>
      <a class="cmt" href="#/post/${p.id}">💬 <span>${p.comment_count || ''}</span></a>
      ${VIS[p.visibility] ? `<span class="vis">${VIS[p.visibility]}</span>` : ''}
    </footer>
  </article>`;
}

// Draw posts into el (append = add to the bottom) and wire up the buttons.
export function renderPosts(el, posts, { append = false, onChange } = {}) {
  const html = posts.map(postCard).join('');
  if (append) el.insertAdjacentHTML('beforeend', html); else el.innerHTML = html;
  for (const p of posts) {
    const card = el.querySelector(`.post[data-id="${p.id}"]`);
    if (!card || card.dataset.wired) continue;
    card.dataset.wired = '1';
    card.querySelectorAll('.photos img').forEach((img) => { img.onclick = () => viewPhoto(img.dataset.full); });
    const vbox = card.querySelector('.vid');
    if (vbox) vbox.onclick = () => { if (!vbox.classList.contains('playing')) playVideo(vbox); };
    card.querySelector('.like').onclick = (e) => toggleLike(p, e.currentTarget);
    card.querySelector('.more').onclick = () => postMenu(p, card, onChange);
  }
}

async function toggleLike(p, btn) {
  const { user } = await me();
  if (!user) return;
  const was = p.liked;
  p.liked = !was;
  p.like_count += was ? -1 : 1;
  const paint = () => {
    btn.classList.toggle('on', p.liked);
    btn.innerHTML = `${p.liked ? '♥' : '♡'} <span>${p.like_count || ''}</span>`;
  };
  paint();
  const { error } = was
    ? await supabase.from('likes').delete().eq('post_id', p.id).eq('user_id', user.id)
    : await supabase.from('likes').insert({ post_id: p.id });
  if (error && error.code !== '23505') { // 23505 = already liked
    p.liked = was; p.like_count += was ? 1 : -1; paint();
    alert(friendlyError(error));
  }
}

async function postMenu(p, card, onChange) {
  const { user } = await me();
  const mine = user && p.author_id === user.id;
  const items = mine
    ? [{ label: 'Delete post', value: 'delete', danger: true }]
    : [{ label: 'Report post', value: 'report', danger: true },
      ...(p.author ? [{ label: `Block @${p.author.username}`, value: 'block', danger: true }] : [])];
  if (!items.length) return;
  const choice = await sheet(items);
  if (choice === 'delete') {
    if (!confirm('Delete this post? This can’t be undone.')) return;
    const err = await deletePost(p);
    if (err) return alert(friendlyError(err));
    card.remove();
    onChange?.();
  } else if (choice === 'block') {
    if (await blockUser(p.author)) { card.remove(); onChange?.(); }
  } else if (choice === 'report') {
    if (await report('post', p.id, 'post')) card.remove();
  }
}

// Remove the post's files first, then the post (media rows go with it).
// Delete the post first. The database quietly refuses (0 rows) while the
// post is under review, so check a row really went before removing files.
export async function deletePost(p) {
  const { data, error } = await supabase.from('posts').delete().eq('id', p.id).select('id');
  if (error) return error;
  if (!data?.length) return new Error("This post is under review and can't be deleted right now.");
  const byBucket = {};
  for (const m of p.media || []) (byBucket[m.bucket] ||= []).push(m.path, m.thumb_path);
  await Promise.all(Object.entries(byBucket).map(([b, paths]) => removeFiles(b, paths).catch(() => {})));
  return null;
}

export async function blockUser(card) {
  if (!confirm(`Block @${card.username}? You won't see each other's profiles, posts or comments, and any follows between you are removed.`)) return false;
  const { error } = await supabase.from('blocks').insert({ blocked_id: card.id });
  if (error && error.code !== '23505') { alert(friendlyError(error)); return false; }
  return true;
}

// Calls loadMore() when the sentinel element scrolls into view.
export function infiniteScroll(sentinel, root, loadMore) {
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { root, rootMargin: '600px' });
  io.observe(sentinel);
  return io;
}
