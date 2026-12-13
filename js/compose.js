// #/compose (and #/compose/<gym id> to post as a gym): text + up to 4 photos.
// Order: shrink photos -> upload files -> create post -> attach photos.
// If anything fails, uploaded files and the half-made post are cleaned up.
import { supabase } from './supabase.js';
import { me, isReady } from './state.js';
import { preparePhoto, uploadBlob, removeFiles, MAX_PHOTOS } from './media.js';
import { invalidateFeed } from './feed.js';
import { esc, setMsg, friendlyError, options } from './ui.js';

function postError(e) {
  const m = e?.message || '';
  if (m.includes('daily_post_limit')) return "You've hit today's limit of 20 posts. Try again tomorrow.";
  if (m.includes('too_many_photos')) return 'Max 4 photos per post.';
  return friendlyError(e);
}

export async function composeView(root, [schoolParam], ctx) {
  ctx.title('New post');
  const { user, profile } = await me();
  if (!ctx.alive()) return;
  if (!user || !isReady(profile)) {
    root.innerHTML = '<p class="sub">Sign in and finish your profile on the Account tab first.</p>';
    return;
  }
  // Gyms I can post as: staff of a verified gym.
  const { data: staffRows } = await supabase.from('school_members')
    .select('role,status,school:schools(id,name,status)')
    .eq('user_id', user.id).eq('status', 'active').in('role', ['coach', 'owner']);
  if (!ctx.alive()) return;
  const gyms = (staffRows || []).map((r) => r.school).filter((s) => s?.status === 'verified');
  const asOpts = { me: `Me (@${profile.username})`, ...Object.fromEntries(gyms.map((g) => [g.id, `🏫 ${g.name}`])) };

  const photos = []; // { full, thumb, width, height, preview }
  root.innerHTML = `<form id="f">
      ${gyms.length ? `<label for="as">Post as</label><select id="as">${options(asOpts, schoolParam || 'me')}</select>` : ''}
      <label for="body" class="sr">What's happening?</label>
      <textarea id="body" maxlength="2000" placeholder="Drilling notes, a sweep that worked, a promotion…"></textarea>
      <div id="thumbs" class="thumbs"></div>
      <label class="btn ghost file-btn">📷 Add photos<input id="pick" type="file" accept="image/*" multiple hidden></label>
      <label for="vis">Who can see this?</label>
      <select id="vis"></select>
      <p class="small left" id="vis-note"></p>
      <button class="btn" type="submit" id="go">Post</button>
      <div class="msg"></div>
    </form>`;
  const $ = (s) => root.querySelector(s);

  const drawVis = () => {
    const asGym = $('#as') && $('#as').value !== 'me';
    const opts = asGym
      ? { public: 'Everyone', school: 'Gym members only' }
      : profile.is_minor ? { followers: 'Followers only' } : { public: 'Everyone', followers: 'Followers only' };
    const cur = $('#vis').value;
    $('#vis').innerHTML = options(opts, opts[cur] ? cur : Object.keys(opts)[0]);
    $('#vis-note').textContent = !asGym && profile.is_private && $('#vis').value === 'public'
      ? 'Your profile is private, so only your followers will see it.'
      : !asGym && profile.is_minor ? 'Accounts under 18 post to followers only.' : '';
  };
  drawVis();
  $('#as')?.addEventListener('change', drawVis);
  $('#vis').onchange = drawVis;

  const drawThumbs = () => {
    $('#thumbs').innerHTML = photos.map((p, i) => `<div class="thumb"><img src="${esc(p.preview)}" alt="">
      <button type="button" data-rm="${i}" aria-label="Remove">×</button></div>`).join('');
    $('#thumbs').querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => {
      URL.revokeObjectURL(photos[b.dataset.rm].preview);
      photos.splice(Number(b.dataset.rm), 1);
      drawThumbs();
    }; });
    root.querySelector('.file-btn').hidden = photos.length >= MAX_PHOTOS;
  };

  $('#pick').onchange = async (e) => {
    const files = [...e.target.files].slice(0, MAX_PHOTOS - photos.length);
    e.target.value = '';
    if (!files.length) return;
    setMsg(root, `Preparing ${files.length} photo${files.length > 1 ? 's' : ''}…`, 'ok');
    for (const f of files) {
      try { photos.push(await preparePhoto(f)); } catch { setMsg(root, "One photo couldn't be read. Try a different one."); }
      drawThumbs();
    }
    if (root.querySelector('.msg').textContent.startsWith('Preparing')) setMsg(root, '', 'ok');
  };

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = $('#body').value.trim();
    if (!body && !photos.length) return setMsg(root, 'Write something or add a photo.');
    const schoolId = $('#as') && $('#as').value !== 'me' ? $('#as').value : null;
    const visibility = $('#vis').value;
    // Public posts by public profiles (and public gym posts) go in the public
    // bucket; everything else is private and served with expiring links.
    const isPublic = visibility === 'public' && (schoolId || (!profile.is_private && !profile.is_minor));
    const bucket = isPublic ? 'media-public' : 'media-private';
    const btn = $('#go');
    btn.disabled = true;
    const uploaded = [];
    let postId = null;
    try {
      const rows = [];
      for (const [i, p] of photos.entries()) {
        btn.textContent = `Uploading photo ${i + 1} of ${photos.length}…`;
        const path = await uploadBlob(bucket, user.id, p.full);
        uploaded.push(path);
        const thumb = await uploadBlob(bucket, user.id, p.thumb, '_t');
        uploaded.push(thumb);
        rows.push({ kind: 'image', bucket, path, thumb_path: thumb, width: p.width, height: p.height,
          bytes: p.full.size, position: i });
      }
      btn.textContent = 'Posting…';
      const { data: post, error } = await supabase.from('posts')
        .insert({ body, visibility, school_id: schoolId }).select('id').single();
      if (error) throw error;
      postId = post.id;
      if (rows.length) {
        const { error: e2 } = await supabase.from('media').insert(rows.map((r) => ({ ...r, post_id: postId })));
        if (e2) throw e2;
      }
      photos.forEach((p) => URL.revokeObjectURL(p.preview));
      invalidateFeed();
      ctx.go(`#/post/${postId}`, { replace: true });
    } catch (err) {
      // Clean up so no half-post is left behind. The form keeps your text and photos.
      if (postId) await supabase.from('posts').delete().eq('id', postId);
      await removeFiles(bucket, uploaded).catch(() => {});
      setMsg(root, `${postError(err)} Your post wasn't saved. Tap Post to try again.`);
      btn.disabled = false;
      btn.textContent = 'Post';
    }
  };
}
