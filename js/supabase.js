import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

export const isConfigured =
  SUPABASE_URL.startsWith('https://') && !SUPABASE_PUBLISHABLE_KEY.startsWith('PASTE_');

// MatMap keeps the default sign-in storage. The full app (console) keeps its
// own, so signing in or out of one doesn't affect the other in the same browser.
const isMatMap = /\/matmap\//.test(location.pathname);
const auth = {
  persistSession: true,      // stay logged in across app restarts
  autoRefreshToken: true,
  detectSessionInUrl: false, // we use codes, not links
};
if (!isMatMap) auth.storageKey = 'bjjflow-console-auth';

export const supabase = isConfigured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth })
  : null;
