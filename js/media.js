// Photos: shrink in the browser before upload (originals never leave the
// phone), upload to Storage, and turn stored paths into image links.
import { supabase } from './supabase.js';
import { SUPABASE_URL } from './config.js';

export const MAX_PHOTOS = 4;
const FULL = 1600;   // longest side of the photo people see
const THUMB = 480;   // feed grid / previews

// Decode any photo the phone gives us (JPEG, PNG, HEIC on iOS).
async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // The decoded image stays usable after the URL is released.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function toJpeg(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(
    (b) => (b ? resolve(b) : reject(new Error("Couldn't process that photo."))), 'image/jpeg', quality));
}

// Draw the image (or a centred square crop of it) into a canvas of max size.
function draw(img, max, square = false) {
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  let sx = 0, sy = 0, sw = w0, sh = h0;
  if (square) { const s = Math.min(w0, h0); sx = (w0 - s) / 2; sy = (h0 - s) / 2; sw = sh = s; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

// File -> { full, thumb, width, height, preview } ready to upload.
export async function preparePhoto(file) {
  const img = await loadImage(file);
  const big = draw(img, FULL);
  const full = await toJpeg(big, 0.82);
  const thumb = await toJpeg(draw(img, THUMB), 0.75);
  return { full, thumb, width: big.width, height: big.height, preview: URL.createObjectURL(thumb) };
}

export async function prepareAvatar(file) {
  return toJpeg(draw(await loadImage(file), 400, true), 0.85);
}

const rid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// Upload one blob into the user's folder. Returns the stored path.
export async function uploadBlob(bucket, uid, blob, suffix = '') {
  const path = `${uid}/${rid()}${suffix}.jpg`;
  const { error } = await supabase.storage.from(bucket)
    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw error;
  return path;
}

export async function removeFiles(bucket, paths) {
  const list = paths.filter(Boolean);
  if (list.length) await supabase.storage.from(bucket).remove(list);
}

export const publicUrl = (bucket, path) =>
  `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;

export const avatarUrl = (path) => (path ? publicUrl('avatars', path) : '');

// Fill in m.url / m.thumbUrl for a list of media rows. Private files get
// 1-hour signed links (one request for the whole batch).
export async function attachUrls(media) {
  const priv = media.filter((m) => m.bucket === 'media-private');
  // Videos: only the poster is signed now; the video gets its own link when tapped.
  const paths = [...new Set(priv.flatMap((m) => (m.kind === 'video' ? [m.thumb_path] : [m.path, m.thumb_path])).filter(Boolean))];
  const signed = new Map();
  if (paths.length) {
    const { data } = await supabase.storage.from('media-private').createSignedUrls(paths, 3600);
    (data || []).forEach((d) => { if (d.signedUrl) signed.set(d.path, d.signedUrl); });
  }
  for (const m of media) {
    const url = (p) => (p ? (m.bucket === 'media-private' ? signed.get(p) : publicUrl(m.bucket, p)) : '');
    m.url = m.kind === 'video' ? '' : url(m.path);
    m.thumbUrl = url(m.thumb_path) || m.url;
  }
  return media;
}
