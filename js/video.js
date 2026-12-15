// Videos: check length, re-encode to 720p H.264 in the browser when the
// phone supports it (WebCodecs), grab a poster frame, upload with progress.
// If re-encoding isn't possible, upload the original only if it's under 50 MB.
// Limits come from the database (video_quota), which enforces them again on save.
import { supabase } from './supabase.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

const MEDIABUNNY = 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.7/dist/bundles/mediabunny.min.mjs';
export const MAX_BYTES = 50 * 1024 * 1024;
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

// Load a <video> for a file (metadata only). Caller revokes the URL.
function videoEl(blob) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.preload = 'auto';
  v.src = URL.createObjectURL(blob);
  return v;
}

function waitFor(el, event, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), ms);
    el.addEventListener(event, () => { clearTimeout(t); resolve(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); reject(new Error("This video can't be read on this phone.")); }, { once: true });
  });
}

// Duration + size + a poster frame, all from the phone's own player.
async function probeAndPoster(blob) {
  const v = videoEl(blob);
  try {
    await waitFor(v, 'loadedmetadata');
    const duration = v.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Couldn't read this video's length.");
    // iOS Safari won't paint a frame until playback has started once.
    try { await v.play(); v.pause(); } catch { /* fine: some browsers paint without it */ }
    v.currentTime = Math.min(0.5, duration / 3);
    await waitFor(v, 'seeked');
    const scale = Math.min(1, POSTER_MAX / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    const poster = await new Promise((res, rej) => c.toBlob(
      (b) => (b ? res(b) : rej(new Error("Couldn't make a preview image."))), 'image/jpeg', 0.8));
    return { duration, width: v.videoWidth, height: v.videoHeight, poster };
  } finally {
    URL.revokeObjectURL(v.src);
    v.removeAttribute('src');
    v.load();
  }
}

// Re-encode to 720p H.264 + AAC MP4. Returns null if this browser can't.
async function reencode(file, onProgress) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null;
  let mb;
  try { mb = await import(MEDIABUNNY); } catch { return null; }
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
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

// File -> everything needed to post it, or a friendly error.
// onStep(text, fraction|null) reports progress.
export async function prepareVideo(file, quota, onStep) {
  onStep?.('Checking video…', null);
  const type = videoType(file);
  if (type !== 'video/mp4' && type !== 'video/quicktime') {
    throw new Error('Use an MP4 or MOV video (any video from the iPhone camera works).');
  }
  const meta = await probeAndPoster(file);
  if (meta.duration > quota.max_seconds + 0.5) {
    throw new Error(`That video is ${fmtDuration(meta.duration)}. Videos can be up to ${quota.max_seconds} seconds on your plan. Trim it in Photos (Edit) and try again.`);
  }
  let blob = null, reencoded = false;
  try {
    blob = await reencode(file, (p) => onStep?.(`Optimizing video… ${Math.round(p * 100)}%`, p));
    reencoded = !!blob;
  } catch (e) {
    console.warn('Re-encode failed, using original', e);
    blob = null;
  }
  // Keep whichever is smaller (a re-encode of a tiny clip can come out bigger).
  if (!blob || blob.size > file.size) { blob = file; reencoded = false; }
  if (blob.size > MAX_BYTES) {
    throw new Error(`That video is ${fmtMB(blob.size)} and this phone can't shrink it. The limit is 50 MB. Try a shorter clip.`);
  }
  let { width, height } = meta;
  if (reencoded) {
    const scale = Math.min(1, SHORT_SIDE / Math.min(width, height));
    width = Math.round(width * scale); height = Math.round(height * scale);
  }
  return {
    blob, reencoded, width, height,
    type: reencoded ? 'video/mp4' : type,
    ext: reencoded || type === 'video/mp4' ? 'mp4' : 'mov',
    duration: Math.round(meta.duration * 100) / 100,
    poster: meta.poster,
    preview: URL.createObjectURL(meta.poster),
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
