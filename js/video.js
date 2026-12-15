// Videos: check length, re-encode to 720p H.264 in the browser when the
// phone supports it (WebCodecs), grab a poster frame, upload with progress.
// If re-encoding isn't possible, upload the original only if it's under 50 MB.
// Limits come from the database (video_quota), which enforces them again on save.
import { supabase } from './supabase.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

const MEDIABUNNY = 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.7/dist/bundles/mediabunny.min.mjs';
export const MAX_BYTES = 50 * 1024 * 1024; // absolute cap; your plan's cap comes from video_quota()
const SHORT_SIDE = 720;            // "720p": the shorter side is 720 px
const VIDEO_BPS = 1_500_000;       // ~1.5 Mbps -> ~11 MB a minute
const POSTER_MAX = 720;

export const fmtDuration = (s) => {
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
export const fmtMB = (b) => `${(b / 1048576).toFixed(1)} MB`;

export async function getQuota() {
  const { data, error } = await supabase.rpc('video_quota');
  if (error) throw error;
  return data[0];
}

// What kind of file is it? iPhone gives video/quicktime (.MOV) or video/mp4.
function videoType(file) {
  if (file.type === 'video/mp4' || file.type === 'video/quicktime') return file.type;
  if (/\.mp4$|\.m4v$/i.test(file.name)) return 'video/mp4';
  if (/\.mov$/i.test(file.name)) return 'video/quicktime';
  return file.type || '';
}

// ── Helpers ───────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reject if a step takes too long, so one stuck step can't hang the post.
function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`${label} timed out`)), ms); }),
  ]);
}

let mbPromise;
function loadMediabunny() {
  mbPromise ||= import(MEDIABUNNY).catch((e) => { mbPromise = null; console.warn('mediabunny failed to load', e); return null; });
  return mbPromise;
}

function canvasToJpeg(canvas, quality = 0.8) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/jpeg', quality }); // OffscreenCanvas
  return new Promise((res, rej) => canvas.toBlob(
    (b) => (b ? res(b) : rej(new Error('Canvas export failed'))), 'image/jpeg', quality));
}

function posterSize(w, h) {
  const scale = Math.min(1, POSTER_MAX / Math.max(w, h));
  return { width: Math.max(2, Math.round(w * scale)), height: Math.max(2, Math.round(h * scale)) };
}

// A <video> for a local file. Muted + playsinline so iOS lets us play() it.
function videoEl(blob) {
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('muted', '');
  v.preload = 'auto';
  v.src = URL.createObjectURL(blob);
  return v;
}

function freeVideoEl(v) {
  try { v.pause(); } catch { /* ignore */ }
  URL.revokeObjectURL(v.src);
  v.removeAttribute('src');
  v.load();
}

// Resolve on the FIRST of several events (iOS doesn't always fire the one you expect).
function anyEvent(el, events, ms) {
  return new Promise((resolve, reject) => {
    const done = (ok, why) => {
      clearTimeout(t);
      events.forEach((ev) => el.removeEventListener(ev, onEv));
      el.removeEventListener('error', onErr);
      ok ? resolve(why) : reject(new Error(why));
    };
    const onEv = (e) => done(true, e.type);
    const onErr = () => done(false, "This video can't be read on this phone.");
    const t = setTimeout(() => done(false, `Timed out waiting for ${events.join('/')}`), ms);
    events.forEach((ev) => el.addEventListener(ev, onEv, { once: true }));
    el.addEventListener('error', onErr, { once: true });
  });
}

// ── Length + size ─────────────────────────────────────────────
// Read from the file's own metadata with mediabunny (no playback needed);
// fall back to the phone's video player.
async function readInfo(file, mb) {
  if (mb) {
    try {
      return await withTimeout((async () => {
        const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error('No video track');
        const duration = await input.computeDuration();
        if (!(duration > 0)) throw new Error('No duration');
        return { duration, width: track.displayWidth, height: track.displayHeight, track };
      })(), 10000, 'Reading video info');
    } catch (e) {
      console.warn('mediabunny info failed, trying the video player', e);
    }
  }
  const v = videoEl(file);
  try {
    if (!(v.readyState >= 1)) await anyEvent(v, ['loadedmetadata', 'durationchange', 'loadeddata'], 15000);
    const duration = v.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Couldn't read this video's length.");
    return { duration, width: v.videoWidth || 720, height: v.videoHeight || 1280, track: null };
  } finally {
    freeVideoEl(v);
  }
}

// ── Poster frame: 3 tries, never throws ───────────────────────
// 1) Decode a frame with mediabunny/WebCodecs (no <video>, no events).
async function posterFromDecoder(mb, track, duration) {
  if (!mb || !track || !(await track.canDecode())) return null;
  const size = posterSize(track.displayWidth, track.displayHeight);
  const sink = new mb.CanvasSink(track, { ...size, fit: 'contain' });
  const first = await track.getFirstTimestamp();
  const wrapped = (await sink.getCanvas(first + Math.min(0.5, duration / 3))) || (await sink.getCanvas(first));
  return wrapped ? canvasToJpeg(wrapped.canvas) : null;
}

// 2) The phone's player: muted playsinline play() -> pause(), then take
// whatever frame is showing. Doesn't depend on any single event.
async function posterFromPlayer(file, duration) {
  const v = videoEl(file);
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;';
  document.body.appendChild(v); // iOS decodes more reliably when it's in the page
  try {
    if (v.readyState < 2) await anyEvent(v, ['loadeddata', 'canplay', 'canplaythrough'], 8000).catch(() => {});
    try {
      await withTimeout(v.play(), 3000, 'play');
      await anyEvent(v, ['timeupdate', 'playing'], 2000).catch(() => {});
      v.pause();
    } catch { /* play() can be refused; still try to draw */ }
    const target = Math.min(0.5, duration / 3);
    if (Math.abs(v.currentTime - target) > 0.2) {
      v.currentTime = target;
      await anyEvent(v, ['seeked', 'timeupdate', 'loadeddata', 'canplay'], 2500).catch(() => {});
    }
    if (v.requestVideoFrameCallback) {
      await withTimeout(new Promise((r) => v.requestVideoFrameCallback(() => r())), 1000, 'frame').catch(() => {});
    } else {
      await sleep(150);
    }
    if (!v.videoWidth) return null;
    const size = posterSize(v.videoWidth, v.videoHeight);
    const c = document.createElement('canvas');
    Object.assign(c, size);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return canvasToJpeg(c);
  } finally {
    v.remove();
    freeVideoEl(v);
  }
}

// 3) Always works: a dark frame with a play symbol, in the video's shape.
export async function placeholderPoster(w = 720, h = 1280) {
  const size = posterSize(w || 720, h || 1280);
  const c = document.createElement('canvas');
  Object.assign(c, size);
  const g = c.getContext('2d');
  g.fillStyle = '#1a1d26';
  g.fillRect(0, 0, c.width, c.height);
  const r = Math.min(c.width, c.height) * 0.12;
  g.fillStyle = 'rgba(255,255,255,0.15)';
  g.beginPath(); g.arc(c.width / 2, c.height / 2, r, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#c9a84c';
  g.beginPath();
  g.moveTo(c.width / 2 - r * 0.35, c.height / 2 - r * 0.5);
  g.lineTo(c.width / 2 + r * 0.55, c.height / 2);
  g.lineTo(c.width / 2 - r * 0.35, c.height / 2 + r * 0.5);
  g.closePath(); g.fill();
  return canvasToJpeg(c, 0.7);
}

async function makePoster(file, mb, info) {
  const tries = [
    ['decoder', () => posterFromDecoder(mb, info.track, info.duration)],
    ['player', () => posterFromPlayer(file, info.duration)],
  ];
  for (const [name, fn] of tries) {
    try {
      const blob = await withTimeout(fn(), 12000, `Poster (${name})`);
      if (blob && blob.size > 0) return { blob, source: name };
    } catch (e) {
      console.warn(`Poster via ${name} failed`, e);
    }
  }
  return { blob: await placeholderPoster(info.width, info.height), source: 'placeholder' };
}

// ── Re-encode to 720p H.264 + AAC MP4. Returns null if this browser can't. ──
async function reencode(file, mb, onProgress) {
  if (!mb || typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null;
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) return null;
  const w = track.displayWidth, h = track.displayHeight;
  // Shrink so the shorter side is 720 (never enlarge). Even numbers for H.264.
  const scale = Math.min(1, SHORT_SIDE / Math.min(w, h));
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  const size = { width: even(w * scale), height: even(h * scale) };
  if (!(await mb.canEncodeVideo('avc', { ...size, bitrate: VIDEO_BPS }))) return null;

  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), // index at the front: plays before fully downloaded
    target: new mb.BufferTarget(),
  });
  const conversion = await mb.Conversion.init({
    input, output,
    video: { ...size, fit: 'contain', codec: 'avc', quality: new mb.Quality({ bitrate: VIDEO_BPS }), forceTranscode: true },
    audio: { codec: 'aac' }, // iPhone audio is already AAC, so it's usually copied as-is
  });
  // Don't silently drop the sound (or the picture): fall back to the original instead.
  if (!conversion.isValid || conversion.discardedTracks.some((d) => d.reason !== 'discarded_by_user')) return null;
  conversion.onProgress = (p) => onProgress?.(p);
  await conversion.execute();
  return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), ...size };
}

// File -> everything needed to post it, or a friendly error.
// onStep(text, fraction|null) reports progress. Only the length check and
// the 50 MB cap can stop a video; a poster problem never does.
export async function prepareVideo(file, quota, onStep) {
  onStep?.('Checking video…', null);
  const type = videoType(file);
  if (type !== 'video/mp4' && type !== 'video/quicktime') {
    throw new Error('Use an MP4 or MOV video (any video from the iPhone camera works).');
  }
  const mb = await loadMediabunny();
  const info = await readInfo(file, mb);
  if (info.duration > quota.max_seconds + 0.5) {
    throw new Error(`That video is ${fmtDuration(info.duration)}. Videos can be up to ${quota.max_seconds} seconds on your plan. Trim it in Photos (Edit) and try again.`);
  }

  onStep?.('Making a preview…', null);
  const poster = await makePoster(file, mb, info);
  if (poster.source !== 'decoder') console.info('Poster made by', poster.source);

  let out = null;
  try {
    out = await reencode(file, mb, (p) => onStep?.(`Optimizing video… ${Math.round(p * 100)}%`, p));
  } catch (e) {
    console.warn('Re-encode failed, using original', e);
  }
  // Keep whichever is smaller (a re-encode of a tiny clip can come out bigger).
  const reencoded = !!out && out.blob.size <= file.size;
  const blob = reencoded ? out.blob : file;
  const cap = Math.min(MAX_BYTES, Number(quota.max_bytes) || MAX_BYTES);
  if (blob.size > cap) {
    throw new Error(`That video is ${fmtMB(blob.size)}. The limit on your plan is ${fmtMB(cap)}. Try a shorter clip.`);
  }
  return {
    blob, reencoded,
    width: reencoded ? out.width : info.width,
    height: reencoded ? out.height : info.height,
    type: reencoded ? 'video/mp4' : type,
    ext: reencoded || type === 'video/mp4' ? 'mp4' : 'mov',
    duration: Math.round(info.duration * 100) / 100,
    poster: poster.blob,
    posterSource: poster.source,
    preview: URL.createObjectURL(poster.blob),
  };
}

// Upload with a real progress bar (supabase-js's upload has no progress).
export async function uploadWithProgress(bucket, path, blob, contentType, onProgress) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Signed out. Sign in again and retry.');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const safePath = path.split('/').map(encodeURIComponent).join('/');
    xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${bucket}/${safePath}`);
    xhr.setRequestHeader('authorization', `Bearer ${session.access_token}`);
    xhr.setRequestHeader('apikey', SUPABASE_PUBLISHABLE_KEY);
    xhr.setRequestHeader('content-type', contentType);
    xhr.setRequestHeader('cache-control', 'max-age=31536000');
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(path);
      let msg = `Upload failed (${xhr.status}).`;
      try { msg = JSON.parse(xhr.responseText).message || msg; } catch { /* keep default */ }
      if (xhr.status === 413 || /size|too large/i.test(msg)) msg = 'That video is over the 50 MB limit.';
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(blob);
  });
}

// Link for playback. Private videos get a fresh 1-hour link at tap time.
export async function playbackUrl(bucket, path) {
  if (bucket === 'media-public') {
    return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  }
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}
