import { createClient } from '@supabase/supabase-js';

const envUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * In dev the API runs on the same machine as the app, so follow the host the
 * browser actually used (Tailscale, public IP, or LAN) instead of a hard-coded
 * address. Without this, opening the app on the public IP while Tailscale is
 * off makes every auth call fail and the login form reports "wrong password".
 */
const supabaseUrl = (() => {
  if (!import.meta.env.DEV || typeof window === 'undefined' || !envUrl) return envUrl;
  try {
    const parsed = new URL(envUrl);
    if (!parsed.port) return envUrl;
    return `${window.location.protocol}//${window.location.hostname}:${parsed.port}`;
  } catch {
    return envUrl;
  }
})();

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables');
}

const proxyLocalAuth = import.meta.env.DEV && import.meta.env.VITE_DEV_LOCAL_AUTH_PROXY === 'true';

// GoTrue on the local gateway does not allow cross-origin browser requests.
// Keep the original Supabase URL (including its storage key) and proxy only auth.
const localAuthFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
  if (url.origin === new URL(supabaseUrl).origin && /^\/auth\/v1\/(token|logout|user)$/.test(url.pathname)) {
    const sameOriginUrl = new URL(url.pathname + url.search, window.location.origin);
    return fetch(input instanceof Request ? new Request(sameOriginUrl, input) : sameOriginUrl, init);
  }
  return fetch(input, init);
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, proxyLocalAuth ? {
  global: { fetch: localAuthFetch },
} : undefined);
