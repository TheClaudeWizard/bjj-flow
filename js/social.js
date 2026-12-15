// People screens: profile, one post with comments, find people,
// follow requests, blocked accounts.
import { supabase } from './supabase.js';
import { me } from './state.js';
import {
  postsQuery, loadPosts, renderPosts, cardsById, avatar, blockUser, infiniteScroll, PAGE,
} from './posts.js';
import { invalidateFeed } from './feed.js';
import { report, loadHidden, isHidden } from './report.js';
import { esc, cap, friendlyError, errorBox, setMsg, timeAgo, sheet } from './ui.js';

const beltLine = (c) => `${cap(c.belt)} belt${c.stripes ? ` · ${c.stripes} stripe${c.stripes > 1 ? 's' : ''}` : ''}`;

// ── #/u/:username ─────────────────────────────────────────────
export async function profileView(root, [username], ctx) {
  ctx.title(`@${username}`);
  const { user } = await me();
  if (!user) { root.innerHTML = '<p class="sub">Sign in to see profiles.</p>'; return; }
  const { data: c, error } = await supabase.from('profile_cards').select('*').eq('username', username).maybeSingle();
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('this profile', error); return; }
  if (!c) { root.innerHTML = '<p class="sub">No one by that name, or this profile isn\'t available.</p>'; return; }
  const self = c.id === user.id;
  const [{ data: counts }, { data: rel }] = await Promise.all([
    supabase.rpc('follow_counts', { p: c.id }),
    self ? { data: [] } : supabase.from('follows').select('follower_id,followee_id,status')
      .or(`and(follower_id.eq.${user.id},followee_id.eq.${c.id}),and(follower_id.eq.${c.id},followee_id.eq.${user.id})`),
  ]);
  if (!ctx.alive()) return;
  const mine = (rel || []).find((r) => r.follower_id === user.id);
  const theirs = (rel || []).find((r) => r.follower_id === c.id);
  const n = counts?.[0] || { followers: 0, following: 0 };
  const canSee = self || !c.is_private || mine?.status === 'accepted';
  const followBtn = self ? '<button class="btn ghost" id="edit">Edit profile</button>'
    : mine?.status === 'accepted' ? '<button class="btn ghost" id="follow" data-act="unfollow">Following ✓</button>'
    : mine?.status === 'pending' ? '<button class="btn ghost" id="follow" data-act="cancel">Requested</button>'
    : `<button class="btn" id="follow" data-act="follow">${c.is_private ? 'Request to follow' : 'Follow'}</button>`;

  root.innerHTML = `<div class="card profile">
      <div class="prof-top">${avatar(c, 64)}<div>
        <div class="name">${esc(c.display_name || c.username)}</div>
        <div class="handle">@${esc(c.username)}${c.is_private ? ' · 🔒' : ''}</div></div>
        ${self ? '' : '<button class="more" id="pmore" aria-label="More">⋯</button>'}</div>
      <span class="belt ${esc(c.belt)}">${esc(beltLine(c))}</span>
      ${c.bio ? `<div class="bio">${esc(c.bio)}</div>` : ''}
      <div class="counts"><span><b>${n.followers}</b> followers</span><span><b>${n.following}</b> following</span>
        ${theirs?.status === 'accepted' ? '<span class="pill">Follows you</span>' : ''}</div>
    </div>
    ${followBtn}
    <div class="msg"></div>
    <h2>Posts</h2>
    <div id="plist"></div><div id="pstatus"></div><div id="psent"></div>`;

  if (self) root.querySelector('#edit').onclick = () => ctx.tab('account');
  root.querySelector('#pmore')?.addEventListener('click', async () => {
    const v = await sheet([
      { label: 'Report profile', value: 'report', danger: true },
      { label: `Block @${c.username}`, value: 'block', danger: true },
    ]);
    if (v === 'block' && await blockUser(c)) { invalidateFeed(); ctx.go('#/blocked', { replace: true }); }
    if (v === 'report') await report('profile', c.id, 'profile');
  });
  const fb = root.querySelector('#follow');
  if (fb) fb.onclick = async () => {
    fb.disabled = true;
    const act = fb.dataset.act;
    if (act === 'unfollow' && !confirm(`Unfollow @${c.username}?`)) { fb.disabled = false; return; }
    const { error: e } = act === 'follow'
      ? await supabase.from('follows').insert({ followee_id: c.id })
      : await supabase.from('follows').delete().eq('follower_id', user.id).eq('followee_id', c.id);
    if (e) {
      fb.disabled = false;
      // Following a minor needs a shared gym (or them following you first).
      return setMsg(root, /row-level security/i.test(e.message) && act === 'follow'
        ? "You can't follow this account." : friendlyError(e));
    }
    invalidateFeed();
    ctx.reload();
  };

  const status = root.querySelector('#pstatus');
  if (!canSee) {
    status.innerHTML = '<p class="sub">This account is private. Follow them to see their posts.</p>';
    return;
  }
  let oldest = null, done = false, busyLoad = false;
  const list = root.querySelector('#plist');
  const more = async () => {
    if (busyLoad || done || !ctx.alive()) return;
    busyLoad = true;
    let q = postsQuery().eq('author_id', c.id).is('school_id', null);
    if (oldest) q = q.lt('created_at', oldest);
    const { posts, error: e, fetched, oldest: last } = await loadPosts(q);
    busyLoad = false;
    if (!ctx.alive()) return;
    if (e) { status.innerHTML = errorBox('posts', e); return; }
    renderPosts(list, posts, { append: !!oldest });
    if (last) oldest = last;
    done = fetched < PAGE;
    if (!list.children.length) status.innerHTML = '<p class="sub">No posts yet.</p>';
  };
  await more();
  infiniteScroll(root.querySelector('#psent'), document.getElementById('page-view'), more);
}

// ── #/post/:id ────────────────────────────────────────────────
export async function postView(root, [id], ctx) {
  ctx.title('Post');
  const { user } = await me();
  if (!user) { root.innerHTML = '<p class="sub">Sign in to see posts.</p>'; return; }
  const [{ posts, error }, { data: comments, error: cErr }] = await Promise.all([
    loadPosts(postsQuery().eq('id', id)),
    supabase.from('comments').select('id,author_id,body,created_at').eq('post_id', id).order('created_at').limit(200),
  ]);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('this post', error); return; }
  const p = posts[0];
  if (!p) { root.innerHTML = '<p class="sub">This post isn\'t available. It may have been deleted, or it\'s private.</p>'; return; }
  await loadHidden();
  const shown = (comments || []).filter((c) => !isHidden('comment', c.id)); // reported by me = hidden for me
  const cards = await cardsById(shown.map((c) => c.author_id));
  if (!ctx.alive()) return;
  const myPost = p.author_id === user.id;

  root.innerHTML = `<div id="thepost"></div>
    <h2>Comments</h2>
    ${cErr ? errorBox('comments', cErr) : ''}
    <div id="clist">${shown.map((c) => {
      const a = cards.get(c.author_id);
      const canDel = c.author_id === user.id || myPost;
      return `<div class="comment" data-id="${c.id}">${avatar(a, 28)}
        <div class="c-main"><div><b>${a ? `<a href="#/u/${esc(a.username)}">${esc(a.display_name || a.username)}</a>` : 'Member'}</b>
          <span class="meta">${timeAgo(c.created_at)}</span></div>
          <div class="c-body">${esc(c.body)}</div></div>
        ${canDel ? `<button class="mini red" data-del="${c.id}">Delete</button>` : ''}
        ${c.author_id !== user.id ? `<button class="more c-more" data-rep="${c.id}" aria-label="Report comment">⋯</button>` : ''}</div>`;
    }).join('') || '<p class="sub" id="nocom">No comments yet.</p>'}</div>
    <form id="cf" class="cform">
      <textarea id="cbody" maxlength="500" required placeholder="Add a comment…" rows="2"></textarea>
      <button class="btn" type="submit">Comment</button>
      <div class="msg"></div>
    </form>`;
  renderPosts(root.querySelector('#thepost'), [p], { onChange: () => ctx.tab('feed') });
  root.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = async () => {
    const v = await sheet([{ label: 'Report comment', value: 'report', danger: true }]);
    if (v === 'report' && await report('comment', b.dataset.rep, 'comment')) b.closest('.comment').remove();
  }; });
  root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    if (!confirm('Delete this comment?')) return;
    const { data, error: e } = await supabase.from('comments').delete().eq('id', b.dataset.del).select('id');
    if (e) return alert(friendlyError(e));
    if (!data?.length) return alert("This comment is under review and can't be deleted right now.");
    ctx.reload();
  }; });
  root.querySelector('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const body = root.querySelector('#cbody').value.trim();
    if (!body) return;
    const btn = e.target.querySelector('.btn');
    btn.disabled = true;
    const { error: e2 } = await supabase.from('comments').insert({ post_id: id, body });
    btn.disabled = false;
    if (e2) return setMsg(root, friendlyError(e2));
    invalidateFeed();
    ctx.reload();
  };
}

// ── #/search ──────────────────────────────────────────────────
export async function searchView(root, _p, ctx) {
  ctx.title('Find people');
  root.innerHTML = `<input id="q" type="search" placeholder="Search by username or name" autocapitalize="off" autocorrect="off" spellcheck="false">
    <div id="res" class="mt"></div>`;
  const q = root.querySelector('#q');
  const res = root.querySelector('#res');
  let t = null, seqN = 0;
  const run = async () => {
    const term = q.value.trim();
    if (term.length < 2) { res.innerHTML = '<p class="small left">Type at least 2 letters.</p>'; return; }
    const my = ++seqN;
    // search_profiles (0015) never returns minors, blocked or banned people.
    const { data, error } = await supabase.rpc('search_profiles', { q: term });
    if (my !== seqN || !ctx.alive()) return;
    if (error) { res.innerHTML = errorBox('search results', error); return; }
    res.innerHTML = data.length ? data.map((c) => `<a class="item" href="#/u/${esc(c.username)}">${avatar(c, 40)}
        <div class="item-main"><b>${esc(c.display_name || c.username)}</b>${c.is_private ? ' 🔒' : ''}
        <div class="small left">@${esc(c.username)} · ${esc(beltLine(c))}</div></div><span class="chev">›</span></a>`).join('')
      : '<p class="sub">No one found.</p>';
  };
  q.oninput = () => { clearTimeout(t); t = setTimeout(run, 300); };
  run();
  q.focus();
}

// ── #/requests ────────────────────────────────────────────────
export async function requestsView(root, _p, ctx) {
  ctx.title('Follow requests');
  const { user } = await me();
  const { data, error } = await supabase.from('follows').select('follower_id,created_at')
    .eq('followee_id', user.id).eq('status', 'pending').order('created_at', { ascending: false });
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('requests', error); return; }
  const cards = await cardsById(data.map((r) => r.follower_id));
  if (!ctx.alive()) return;
  root.innerHTML = data.length ? data.map((r) => {
    const c = cards.get(r.follower_id);
    return `<div class="item">${avatar(c, 40)}<div class="item-main">
        ${c ? `<a href="#/u/${esc(c.username)}"><b>${esc(c.display_name || c.username)}</b></a><div class="small left">@${esc(c.username)}</div>` : '<b>Member</b>'}</div>
      <div class="item-acts"><button class="mini" data-ok="${r.follower_id}">Accept</button>
      <button class="mini red" data-no="${r.follower_id}">Decline</button></div></div>`;
  }).join('') : '<p class="sub">No requests right now.</p>';
  const act = async (fid, accept) => {
    const q = supabase.from('follows');
    const { error: e } = accept
      ? await q.update({ status: 'accepted' }).eq('follower_id', fid).eq('followee_id', user.id)
      : await q.delete().eq('follower_id', fid).eq('followee_id', user.id);
    if (e) return alert(friendlyError(e));
    ctx.reload();
  };
  root.querySelectorAll('[data-ok]').forEach((b) => { b.onclick = () => act(b.dataset.ok, true); });
  root.querySelectorAll('[data-no]').forEach((b) => { b.onclick = () => act(b.dataset.no, false); });
}

// ── #/blocked ─────────────────────────────────────────────────
export async function blockedView(root, _p, ctx) {
  ctx.title('Blocked accounts');
  const { data, error } = await supabase.rpc('my_blocks');
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('your block list', error); return; }
  root.innerHTML = `<p class="sub">People you block can't see your profile, posts or comments, and you won't see theirs.</p>
    ${data.length ? data.map((b) => `<div class="item"><div class="item-main"><b>${esc(b.display_name || b.username || 'Member')}</b>
      <div class="small left">@${esc(b.username || '')}</div></div>
      <button class="mini" data-un="${b.blocked_id}">Unblock</button></div>`).join('') : '<p class="sub">You haven\'t blocked anyone.</p>'}`;
  root.querySelectorAll('[data-un]').forEach((b) => { b.onclick = async () => {
    const { user } = await me();
    const { error: e } = await supabase.from('blocks').delete().eq('blocker_id', user.id).eq('blocked_id', b.dataset.un);
    if (e) return alert(friendlyError(e));
    invalidateFeed();
    ctx.reload();
  }; });
}

// For the Account tab badge.
export async function pendingRequests(uid) {
  const { count } = await supabase.from('follows').select('follower_id', { count: 'exact', head: true })
    .eq('followee_id', uid).eq('status', 'pending');
  return count || 0;
}
