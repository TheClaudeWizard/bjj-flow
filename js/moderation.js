// Admin screens: #/admin/reports (moderation queue), #/admin/ads, #/admin/log.
// Every button calls an admin-only database function (0020) that also writes
// the audit log. Removing a post deletes its files first (admin-only storage
// rule), then marks the post removed.
import { supabase } from './supabase.js';
import { me } from './state.js';
import { postsQuery, loadPosts, avatar } from './posts.js';
import { preparePhoto, uploadBlob, removeFiles, publicUrl } from './media.js';
import { resetAds } from './ad-slot.js';
import { esc, errorBox, friendlyError, timeAgo, setMsg, busy, formData, blank, safeUrl, toast } from './ui.js';

const REASON = {
  minor_safety: '🚨 Child safety', harassment: 'Harassment', nudity: 'Nudity',
  violence: 'Violence', spam: 'Spam', other: 'Other',
};

async function adminOnly(root, ctx) {
  const { profile } = await me();
  if (!ctx.alive()) return false;
  if (profile?.role !== 'admin') { root.innerHTML = '<p class="sub">Admins only.</p>'; return false; }
  return true;
}

async function rpc(fn, args) {
  const { error } = await supabase.rpc(fn, args);
  if (error) { alert(friendlyError(error)); return false; }
  return true;
}

// ── #/admin/reports ───────────────────────────────────────────
export async function reportsView(root, _p, ctx) {
  ctx.title('Moderation queue');
  if (!(await adminOnly(root, ctx))) return;
  const [{ data: reports, error }, { data: banned }] = await Promise.all([
    supabase.from('reports').select('*').eq('status', 'open').order('created_at', { ascending: false }).limit(300),
    supabase.from('profiles').select('id,username,display_name,banned_at,ban_reason').not('banned_at', 'is', null).order('banned_at', { ascending: false }),
  ]);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('reports', error); return; }

  // One card per reported thing, with all its reports.
  const groups = new Map();
  for (const r of reports) {
    const k = `${r.target_type}:${r.target_id}`;
    if (!groups.has(k)) groups.set(k, { type: r.target_type, id: r.target_id, reports: [], latest: r.created_at });
    groups.get(k).reports.push(r);
  }
  const list = [...groups.values()];
  list.forEach((g) => { g.minor = g.reports.some((r) => r.reason === 'minor_safety'); });
  // Child-safety reports pinned to the top, then newest first.
  list.sort((a, b) => (b.minor - a.minor) || b.latest.localeCompare(a.latest));

  const idsOf = (t) => list.filter((g) => g.type === t).map((g) => g.id);
  const [postsRes, commentsRes, schoolsRes] = await Promise.all([
    idsOf('post').length ? loadPosts(postsQuery().in('id', idsOf('post')).limit(300), { keepReported: true }) : { posts: [] },
    idsOf('comment').length ? supabase.from('comments').select('id,post_id,author_id,body,removed_at').in('id', idsOf('comment')) : { data: [] },
    idsOf('school').length ? supabase.from('schools').select('id,name,city,state,status').in('id', idsOf('school')) : { data: [] },
  ]);
  if (!ctx.alive()) return;
  const posts = new Map((postsRes.posts || []).map((p) => [p.id, p]));
  const comments = new Map((commentsRes.data || []).map((c) => [c.id, c]));
  const schools = new Map((schoolsRes.data || []).map((s) => [s.id, s]));
  // Authors of reported posts/comments, so we can ban them.
  const authorIds = [...(postsRes.posts || []).map((p) => p.author_id), ...(commentsRes.data || []).map((c) => c.author_id)];
  const { data: people } = await supabase.from('profiles').select('id,username,display_name,bio,avatar_path,banned_at,role')
    .in('id', [...new Set([...idsOf('profile'), ...authorIds])]);
  if (!ctx.alive()) return;
  const profiles = new Map((people || []).map((p) => [p.id, p]));
  const who = (uid) => { const p = profiles.get(uid); return p ? `@${p.username || '(no username)'}` : 'unknown'; };

  const preview = (g) => {
    if (g.type === 'post') {
      const p = posts.get(g.id);
      if (!p) return '<p class="small left">Post no longer exists.</p>';
      const imgs = p.media.filter((m) => m.kind === 'image' && m.thumbUrl);
      const vid = p.media.find((m) => m.kind === 'video');
      return `<div class="small left">Post by <b>${esc(who(p.author_id))}</b> · ${timeAgo(p.created_at)}</div>
        ${p.body ? `<div class="mod-body">${esc(p.body)}</div>` : ''}
        ${imgs.length ? `<div class="mod-thumbs">${imgs.map((m) => `<img src="${esc(m.thumbUrl)}" alt="">`).join('')}</div>` : ''}
        ${vid ? `<div class="small left">🎬 Video${vid.thumbUrl ? '' : ' (no preview)'}</div>${vid.thumbUrl ? `<div class="mod-thumbs"><img src="${esc(vid.thumbUrl)}" alt=""></div>` : ''}` : ''}
        <a class="small" href="#/post/${p.id}">Open post ›</a>`;
    }
    if (g.type === 'comment') {
      const c = comments.get(g.id);
      return c ? `<div class="small left">Comment by <b>${esc(who(c.author_id))}</b></div><div class="mod-body">${esc(c.body)}</div>
        <a class="small" href="#/post/${c.post_id}">Open post ›</a>` : '<p class="small left">Comment no longer exists.</p>';
    }
    if (g.type === 'profile') {
      const p = profiles.get(g.id);
      return p ? `<div class="item">${avatar(p, 40)}<div class="item-main"><b>${esc(p.display_name || p.username || '')}</b>
          <div class="small left">@${esc(p.username || '')}${p.banned_at ? ' · <span class="red">banned</span>' : ''}</div>
          ${p.bio ? `<div class="small left">${esc(p.bio)}</div>` : ''}</div></div>` : '<p class="small left">User no longer exists.</p>';
    }
    const s = schools.get(g.id);
    return s ? `<div class="small left">Gym: <a href="#/school/${s.id}"><b>${esc(s.name)}</b></a> · ${esc([s.city, s.state].filter(Boolean).join(', '))} · ${esc(s.status)}</div>`
      : '<p class="small left">Gym no longer exists.</p>';
  };

  const authorOf = (g) => (g.type === 'post' ? posts.get(g.id)?.author_id
    : g.type === 'comment' ? comments.get(g.id)?.author_id : g.type === 'profile' ? g.id : null);

  const actions = (g) => {
    const author = authorOf(g);
    const a = profiles.get(author);
    const btns = ['<button class="mini" data-act="dismiss">Dismiss</button>'];
    if (g.type === 'post' && posts.has(g.id)) btns.push('<button class="mini red" data-act="remove-post">Remove post</button>');
    if (g.type === 'comment' && comments.has(g.id)) btns.push('<button class="mini red" data-act="remove-comment">Remove comment</button>');
    if (g.type === 'profile' && a) btns.push('<button class="mini red" data-act="clear-profile">Clear bio + photo</button>');
    if (g.type === 'school' && schools.has(g.id)) btns.push('<button class="mini red" data-act="suspend-gym">Suspend gym</button>');
    if (a && a.role !== 'admin') {
      btns.push(a.banned_at ? '<button class="mini" data-act="unban">Unban</button>'
        : `<button class="mini red" data-act="ban">Ban ${esc(who(author))}</button>`);
    }
    return btns.join('');
  };

  root.innerHTML = `
    <p class="sub">${list.length ? `${list.length} thing${list.length > 1 ? 's' : ''} reported. Child-safety reports are always first.` : 'Nothing to review. 🎉'}</p>
    ${list.map((g, i) => `<div class="panel mod ${g.minor ? 'urgent' : ''}" data-i="${i}">
      <div class="mod-head">${[...new Set(g.reports.map((r) => r.reason))].map((r) => `<span class="pill ${r === 'minor_safety' ? 'red' : ''}">${REASON[r]}</span>`).join(' ')}
        <span class="small">${g.reports.length} report${g.reports.length > 1 ? 's' : ''} · ${timeAgo(g.latest)}</span></div>
      ${g.reports.filter((r) => r.details).map((r) => `<div class="small left">“${esc(r.details)}” <span class="meta">${esc(who(r.reporter_id))}</span></div>`).join('')}
      ${preview(g)}
      <div class="mod-acts">${actions(g)}</div>
    </div>`).join('')}
    <h2>Banned users (${(banned || []).length})</h2>
    ${(banned || []).map((b) => `<div class="item"><div class="item-main"><b>@${esc(b.username || '')}</b>
      <div class="small left">${timeAgo(b.banned_at)}${b.ban_reason ? ` · ${esc(b.ban_reason)}` : ''}</div></div>
      <button class="mini" data-unban="${b.id}">Unban</button></div>`).join('') || '<p class="sub">None.</p>'}
    <div class="menu mt"><a href="#/admin/log">Audit log</a></div>`;

  root.querySelectorAll('[data-unban]').forEach((b) => { b.onclick = async () => {
    if (await rpc('admin_unban_user', { p_user: b.dataset.unban })) ctx.reload();
  }; });

  root.querySelectorAll('.mod').forEach((card) => {
    const g = list[Number(card.dataset.i)];
    card.querySelectorAll('[data-act]').forEach((b) => { b.onclick = async () => {
      const act = b.dataset.act;
      const author = authorOf(g);
      b.disabled = true;
      let ok = false;
      try {
        if (act === 'dismiss') {
          ok = await rpc('admin_close_reports', { p_type: g.type, p_target: g.id, p_status: 'dismissed', p_action: 'no action' });
        } else if (act === 'remove-post') {
          const reason = prompt('Reason for removing (saved in the audit log):', g.reports[0].reason);
          if (reason === null) return;
          // Files first (only the admin can delete other people's files), then the post.
          const { data: media, error } = await supabase.from('media').select('bucket,path,thumb_path').eq('post_id', g.id);
          if (error) throw error;
          const byBucket = {};
          for (const m of media) (byBucket[m.bucket] ||= []).push(m.path, m.thumb_path);
          for (const [bucket, paths] of Object.entries(byBucket)) {
            const { error: e2 } = await supabase.storage.from(bucket).remove(paths.filter(Boolean));
            if (e2) throw new Error(`Couldn't delete the files: ${e2.message}. Nothing was removed; try again.`);
          }
          ok = await rpc('admin_remove_post', { p_post: g.id, p_reason: reason || null });
        } else if (act === 'remove-comment') {
          const reason = prompt('Reason for removing:', g.reports[0].reason);
          if (reason === null) return;
          ok = await rpc('admin_remove_comment', { p_comment: g.id, p_reason: reason || null });
        } else if (act === 'clear-profile') {
          const reason = prompt('Reason:', g.reports[0].reason);
          if (reason === null) return;
          const p = profiles.get(g.id);
          if (p?.avatar_path) await removeFiles('avatars', [p.avatar_path]);
          ok = await rpc('admin_clear_profile', { p_user: g.id, p_reason: reason || null });
        } else if (act === 'suspend-gym') {
          const reason = prompt('Reason (the gym owner sees this):');
          if (reason === null) return;
          ok = await rpc('admin_set_school_status', { p_school: g.id, p_status: 'suspended', p_note: reason || null })
            && await rpc('admin_close_reports', { p_type: 'school', p_target: g.id, p_status: 'actioned', p_action: 'suspended' });
        } else if (act === 'ban') {
          const reason = prompt(`Ban ${who(author)}? They'll be signed out and can't post, comment or see other people. Reason:`);
          if (reason === null) return;
          ok = await rpc('admin_ban_user', { p_user: author, p_reason: reason || null })
            && (g.type === 'profile' || await rpc('admin_close_reports', { p_type: g.type, p_target: g.id, p_status: 'actioned', p_action: 'author banned' }));
        } else if (act === 'unban') {
          ok = await rpc('admin_unban_user', { p_user: author });
        }
      } catch (e) {
        alert(friendlyError(e));
      } finally {
        b.disabled = false;
      }
      if (ok) { toast('Done.'); ctx.reload(); }
    }; });
  });
}

// ── #/admin/log ───────────────────────────────────────────────
export async function logView(root, _p, ctx) {
  ctx.title('Audit log');
  if (!(await adminOnly(root, ctx))) return;
  const { data, error } = await supabase.from('admin_actions').select('*').order('created_at', { ascending: false }).limit(200);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('the audit log', error); return; }
  const ids = (t) => [...new Set(data.filter((a) => a.target_type === t).map((a) => a.target_id))];
  const [{ data: ppl }, { data: gyms }] = await Promise.all([
    supabase.from('profiles').select('id,username').in('id', [...new Set([...ids('profile'), ...data.map((a) => a.admin_id)])]),
    ids('school').length ? supabase.from('schools').select('id,name').in('id', ids('school')) : { data: [] },
  ]);
  if (!ctx.alive()) return;
  const name = new Map([...(ppl || []).map((p) => [p.id, `@${p.username}`]), ...(gyms || []).map((g) => [g.id, g.name])]);
  root.innerHTML = `<p class="sub">Every admin decision, newest first. Entries can't be edited or deleted.</p>
    ${data.map((a) => `<div class="log-row"><b>${esc(a.action.replace(/_/g, ' '))}</b>
      <span>${esc(a.target_type)}${name.get(a.target_id) ? `: ${esc(name.get(a.target_id))}` : a.target_type === 'post' ? `: <a href="#/post/${a.target_id}">post</a>` : ''}</span>
      ${a.note ? `<div class="small left">“${esc(a.note)}”</div>` : ''}
      <div class="meta">${new Date(a.created_at).toLocaleString()} · ${esc(name.get(a.admin_id) || 'admin')}</div></div>`).join('') || '<p class="sub">Nothing yet.</p>'}`;
}

// ── #/admin/ads ───────────────────────────────────────────────
export async function adsView(root, _p, ctx) {
  ctx.title('Ads');
  if (!(await adminOnly(root, ctx))) return;
  const since = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
  const [{ data: ads, error }, { data: stats }] = await Promise.all([
    supabase.from('ads').select('*').order('created_at', { ascending: false }),
    supabase.from('ad_stats_daily').select('ad_id,impressions,clicks').gte('day', since),
  ]);
  if (!ctx.alive()) return;
  if (error) { root.innerHTML = errorBox('ads', error); return; }
  const totals = new Map();
  for (const s of stats || []) {
    const t = totals.get(s.ad_id) || { i: 0, c: 0 };
    t.i += s.impressions; t.c += s.clicks;
    totals.set(s.ad_id, t);
  }
  const { user } = await me();
  const today = new Date().toISOString().slice(0, 10);
  let image = null;

  root.innerHTML = `<p class="sub">House and sponsor ads. Shown after about every 8 posts, to <b>free</b> accounts only.</p>
    <form id="f" class="panel">
      <h2 class="mt0">New ad</h2>
      <label for="sp">Sponsor name</label><input id="sp" name="sponsor_name" required maxlength="80">
      <label for="hl">Headline</label><input id="hl" name="headline" maxlength="120" placeholder="10% off gis this month">
      <label for="ln">Link</label><input id="ln" name="link_url" inputmode="url" autocapitalize="off" placeholder="https://…">
      <label class="btn ghost file-btn">🖼 Image<input id="img" type="file" accept="image/*" hidden></label>
      <div id="imgprev"></div>
      <div class="row">
        <div><label for="st">Starts</label><input id="st" name="starts" type="date" value="${today}"></div>
        <div><label for="en">Ends (optional)</label><input id="en" name="ends" type="date"></div>
      </div>
      <label for="wt">How often (1 = normal, 10 = most)</label>
      <select id="wt" name="weight">${[1, 2, 3, 5, 10].map((n) => `<option>${n}</option>`).join('')}</select>
      <button class="btn" type="submit">Save ad</button>
      <div class="msg"></div>
    </form>
    <h2>Ads (last 30 days)</h2>
    ${ads.map((a) => {
      const t = totals.get(a.id) || { i: 0, c: 0 };
      const live = a.active && new Date(a.starts_at) <= new Date() && (!a.ends_at || new Date(a.ends_at) > new Date());
      return `<div class="item ${live ? '' : 'cancelled'}" data-id="${a.id}">
        ${a.image_path ? `<img class="ad-thumb" src="${esc(publicUrl('ads', a.image_path))}" alt="">` : ''}
        <div class="item-main"><b>${esc(a.sponsor_name)}</b> <span class="pill ${live ? 'green' : ''}">${live ? 'live' : a.active ? 'scheduled/ended' : 'paused'}</span>
          ${a.headline ? `<div class="small left">${esc(a.headline)}</div>` : ''}
          <div class="small left">${t.i} views · ${t.c} taps${t.i ? ` · ${((t.c / t.i) * 100).toFixed(1)}%` : ''}${a.link_url ? ` · <a href="${esc(safeUrl(a.link_url))}" target="_blank" rel="noopener">link</a>` : ''}</div></div>
        <div class="item-acts"><button class="mini" data-toggle="${a.active ? 'off' : 'on'}">${a.active ? 'Pause' : 'Resume'}</button>
          <button class="mini red" data-del>Delete</button></div></div>`;
    }).join('') || '<p class="sub">No ads yet.</p>'}`;

  root.querySelector('#img').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      image = await preparePhoto(f);
      root.querySelector('#imgprev').innerHTML = `<img class="ad-preview" src="${esc(image.preview)}" alt="">`;
    } catch { setMsg(root, "Couldn't read that image."); }
  };
  root.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const link = f.link_url ? safeUrl(f.link_url) : null;
    if (f.link_url && !link) return setMsg(root, 'That link doesn\'t look right. Start it with https://');
    const btn = e.target.querySelector('.btn[type=submit]');
    busy(btn, true, 'Saving…');
    let path = null;
    try {
      if (image) path = await uploadBlob('ads', user.id, image.full);
      const { error: e2 } = await supabase.from('ads').insert({
        sponsor_name: f.sponsor_name, headline: blank(f.headline), link_url: link, image_path: path,
        starts_at: new Date(`${f.starts || today}T00:00`).toISOString(),
        ends_at: f.ends ? new Date(`${f.ends}T23:59`).toISOString() : null,
        weight: Number(f.weight),
      });
      if (e2) throw e2;
      resetAds();
      ctx.reload();
    } catch (err) {
      if (path) removeFiles('ads', [path]).catch(() => {});
      busy(btn, false, 'Save ad');
      setMsg(root, friendlyError(err));
    }
  };
  root.querySelectorAll('.item[data-id]').forEach((row) => {
    const ad = ads.find((a) => a.id === row.dataset.id);
    row.querySelector('[data-toggle]').onclick = async (e) => {
      const { error: e2 } = await supabase.from('ads').update({ active: e.target.dataset.toggle === 'on' }).eq('id', ad.id);
      if (e2) return alert(friendlyError(e2));
      resetAds();
      ctx.reload();
    };
    row.querySelector('[data-del]').onclick = async () => {
      if (!confirm(`Delete the ${ad.sponsor_name} ad and its stats?`)) return;
      if (ad.image_path) await removeFiles('ads', [ad.image_path]).catch(() => {});
      const { error: e2 } = await supabase.from('ads').delete().eq('id', ad.id);
      if (e2) return alert(friendlyError(e2));
      resetAds();
      ctx.reload();
    };
  });
}

// Open-report count for the Account tab badge.
export async function openReportCount() {
  const { count } = await supabase.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'open');
  return count || 0;
}
