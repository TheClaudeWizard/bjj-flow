// Who is signed in, with their profile. Cached until login state changes.
import { supabase } from './supabase.js';

let cache = null;

export function clearMe() { cache = null; }

// Returns { user, profile } or { user: null, profile: null } when logged out.
export function me() {
  if (!supabase) return Promise.resolve({ user: null, profile: null });
  if (!cache) {
    cache = (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return { user: null, profile: null };
      const { data: profile } = await supabase.from('profiles')
        .select('*').eq('id', session.user.id).maybeSingle();
      return { user: session.user, profile };
    })();
    cache.catch(() => { cache = null; });
  }
  return cache;
}

// A profile is "ready" once birthdate + username are done (Account tab setup).
export const isReady = (profile) => !!profile?.username;
