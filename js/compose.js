// #/compose (and #/compose/<gym id> to post as a gym): text + up to 4 photos
// OR 1 video. Order: prepare media -> upload files -> create post -> attach
// media. If anything fails, uploaded files and the half-made post are cleaned up.
import { supabase } from './supabase.js';
import { me, isReady } from './state.js';
import { preparePhoto, uploadBlob, removeFiles, MAX_PHOTOS } from './media.js';
import { prepareVideo, uploadWithProgress, getQuota, fmtDuration, fmtMB } from './video.js';
import { invalidateFeed } from './feed.js';
import { esc, setMsg, friendlyError, options } from './ui.js';

function postError(e) {
  const m = e?.message || '';
  if (m.includes('daily_post_limit')) return "You've hit today's limit of 20 posts. Try again tomorrow.";
  if (m.includes('too_many_photos')) return 'Max 4 photos per post.';
  if (m.includes('one_video_per_post')) return 'A post can have 1 video, or up to 4 photos.';
  if (m.includes('video_weekly_limit')) return e.hint || "You've used this week's videos.";
  if (m.includes('video_too_long') || m.includes('video_too_big')) return e.hint || m;
  if (m.includes('media_file_missing') || m.includes('media_type_mismatch')) return 'The upload didn\'t finish properly. Try again.';
  return friendlyError(e);
}

const rid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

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

  const photos = [];   // { full, thumb, width, height, preview }
  let video = null;    // result of prepareVideo()
  let preparing = false;
  root.innerHTML = `<form id="f">
      ${gyms.length ? `<label for="as">Post as</label><select id="as">${options(asOpts, schoolParam || 'me')}</select>` : ''}
      <label for="body" class="sr">What's happening?</label>
      <textarea id="body" maxlength="2000" placeholder="Drilling notes, a sweep that worked, a promotion…"></textarea>
      <div id="thumbs" class="thumbs"></div>
      <div id="vbox"></div>
      <div class="row pick-row">
        <label class="btn ghost file-btn" id="photo-btn">📷 Photos<input id="pick" type="file" accept="image/*" multiple hidden></label>
        <label class="btn ghost file-btn" id="video-btn">🎬 Video<input id="vpick" type="file" accept="video/*" hidden></label>
      </div>
      <p class="small left" id="quota"></p>
      <label for="vis">Who can see this?</label>
      <select id="vis"></select>
      <p class="small left" id="vis-note"></p>
      <div class="progress" id="prog" hidden><div></div></div>
      <button class="btn" type="submit" id="go">Post</button>
      <div class="msg"></div>
    </form>`;
  const $ = (s) => root.querySelector(s);
  const prog = (f) => {
    $('#prog').hidden = f == null;
    if (f != null) $('#prog').firstElementChild.style.width = `${Math.round(f * 100)}%`;
  };

  let quota = null;
  getQuota().then((q) => {
    quota = q;
    if (ctx.alive()) $('#quota').textContent = `Videos: up to ${q.max_seconds} s, ${q.used_this_week} of ${q.per_week} used this week.`;
  }).catch(() => {});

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

  // One video OR up to 4 photos: hide the other button.
  const drawButtons = () => {
    $('#photo-btn').hidden = !!video || preparing || photos.length >= MAX_PHOTOS;
    $('#video-btn').hidden = !!video || preparing || photos.length > 0;
  };

  const drawThumbs = () => {
    $('#thumbs').innerHTML = photos.map((p, i) => `<div class="thumb"><img src="${esc(p.preview)}" alt="">
      <button type="button" data-rm="${i}" aria-label="Remove">×</button></div>`).join('');
    $('#thumbs').querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => {
      URL.revokeObjectURL(photos[b.dataset.rm].preview);
      photos.splice(Number(b.dataset.rm), 1);
      drawThumbs();
    }; });
    drawButtons();
  };

  const drawVideo = () => {
    $('#vbox').innerHTML = video ? `<div class="vprev"><img src="${esc(video.preview)}" alt="">
        <span class="dur">${fmtDuration(video.duration)}</span>
        <button type="button" id="vrm" aria-label="Remove">×</button></div>
      <p class="small left">${fmtMB(video.blob.size)} · ${video.reencoded ? `optimized to ${Math.min(video.width, video.height)}p` : 'original file (this phone can\'t re-encode)'}${video.posterSource === 'placeholder' ? ' · plain preview image' : ''}</p>` : '';
    $('#vrm')?.addEventListener('click', () => { URL.revokeObjectURL(video.preview); video = null; drawVideo(); });
    drawButtons();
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

  $('#vpick').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      quota ||= await getQuota();
      if (quota.used_this_week >= quota.per_week) {
        return setMsg(root, `You've posted ${quota.per_week} videos this week, the limit on your plan. Photos are still fine.`);
      }
      preparing = true;
      drawButtons();
      $('#go').disabled = true;
      video = await prepareVideo(file, quota, (text, f) => { setMsg(root, text, 'ok'); prog(f); });
      setMsg(root, '', 'ok');
    } catch (err) {
      video = null;
      setMsg(root, postError(err));
    } finally {
      preparing = false;
      prog(null);
      $('#go').disabled = false;
      drawVideo();
    }
  };

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    if (preparing) return;
    const body = $('#body').value.trim();
    if (!body && !photos.length && !video) return setMsg(root, 'Write something, or add photos or a video.');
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
      if (video) {
        const path = `${user.id}/${rid()}.${video.ext}`;
        await uploadWithProgress(bucket, path, video.blob, video.type, (f) => {
          btn.textContent = `Uploading video… ${Math.round(f * 100)}%`;
          prog(f);
        });
        uploaded.push(path);
        // A poster problem never stops the post: without one, the feed shows a dark box with ▶.
        let poster = null;
        try {
          poster = await uploadBlob(bucket, user.id, video.poster, '_poster');
          uploaded.push(poster);
        } catch (err) {
          console.warn('Poster upload failed; posting without it', err);
        }
        rows.push({ kind: 'video', bucket, path, thumb_path: poster, width: video.width, height: video.height,
          duration_s: video.duration, bytes: video.blob.size, position: 0 });
      }
      for (const [i, p] of photos.entries()) {
        btn.textContent = `Uploading photo ${i + 1} of ${photos.length}…`;
        prog(i / photos.length);
        const path = await uploadBlob(bucket, user.id, p.full);
        uploaded.push(path);
        const thumb = await uploadBlob(bucket, user.id, p.thumb, '_t');
        uploaded.push(thumb);
        rows.push({ kind: 'image', bucket, path, thumb_path: thumb, width: p.width, height: p.height,
          bytes: p.full.size, position: i });
      }
      prog(null);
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
      if (video) URL.revokeObjectURL(video.preview);
      invalidateFeed();
      ctx.go(`#/post/${postId}`, { replace: true });
    } catch (err) {
      // Clean up so no half-post is left behind. The form keeps your text and media.
      if (postId) await supabase.from('posts').delete().eq('id', postId);
      await removeFiles(bucket, uploaded).catch(() => {});
      prog(null);
      setMsg(root, `${postError(err)} Your post wasn't saved. Tap Post to try again.`);
      btn.disabled = false;
      btn.textContent = 'Post';
    }
  };
}
