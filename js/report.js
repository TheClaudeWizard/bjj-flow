// The Report button: posts, comments, profiles, gyms. Tap Report, pick a
// reason, done. Whatever you reported disappears for you right away.
import { supabase } from './supabase.js';
import { me } from './state.js';
import { sheet, friendlyError, toast } from './ui.js';

const REASONS = [
  ['minor_safety', 'A child may be at risk'],
  ['harassment', 'Harassment or bullying'],
  ['nudity', 'Nudity or sexual content'],
  ['violence', 'Violence or threats'],
  ['spam', 'Spam or scam'],
  ['other', 'Something else'],
];

let hidden = null;   // Set of "type:id" this user has reported
let hiddenFor = null;

// Load (once per signed-in user) what I've reported, so it stays hidden.
export async function loadHidden() {
  const { user } = await me();
  if (hidden && hiddenFor === user?.id) return hidden;
  hidden = new Set();
  hiddenFor = user?.id || null;
  if (!user) return hidden;
  const { data } = await supabase.from('reports').select('target_type,target_id').eq('reporter_id', user.id);
  (data || []).forEach((r) => hidden.add(`${r.target_type}:${r.target_id}`));
  return hidden;
}

export const isHidden = (type, id) => !!hidden?.has(`${type}:${id}`);

// Returns true if a report was sent (caller then hides the thing).
export async function report(type, id, what) {
  const reason = await sheet(REASONS.map(([value, label]) => ({ label, value })), `Why are you reporting this ${what}?`);
  if (!reason) return false;
  let details = null;
  if (reason === 'other' || reason === 'minor_safety') {
    details = prompt('Anything we should know? (optional)') || null;
  }
  const { error } = await supabase.from('reports').insert({
    target_type: type, target_id: id, reason, details: details ? details.trim().slice(0, 500) : null,
  });
  if (error && error.code !== '23505') { // 23505 = you already reported it
    alert(/report_limit/.test(error.message) ? "You've sent a lot of reports today. Try again tomorrow."
      : /row-level security/i.test(error.message) ? "This isn't available to report any more." : friendlyError(error));
    return false;
  }
  (await loadHidden()).add(`${type}:${id}`);
  toast("Thanks, we'll review it.");
  return true;
}
