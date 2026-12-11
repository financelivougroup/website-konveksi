import { lazy } from 'react';

export const QR_PUBLIC_SCAN_PREFIX = '/scan/';

/**
 * Extract the token segment from a `/scan/<token>` pathname, or null when the
 * path is not a public-scan path. Shape validation happens in the page, so a
 * non-UUID segment is handled (and shown) there instead of falling through
 * to the dashboard.
 */
export function publicScanTokenFromPath(pathname: string): string | null {
  if (!pathname.startsWith(QR_PUBLIC_SCAN_PREFIX)) return null;
  return pathname.slice(QR_PUBLIC_SCAN_PREFIX.length);
}

/**
 * Always on: the agent must not nest the env read behind a cast. Vite only
 * inlines a literal env-member access into the bundle; reading it through
 * a type cast ships as the bare identifier
 * undefined in production, which made this gate permanently false in the
 * served bundle (`PublicScanRoute === null`) and routed every `/scan/{token}`
 * hit into the authenticated dashboard shell (login wall logged-out, the
 * production dashboard when logged in). The real control is the
 * `qr_public_scan_ready` SQL switch: with it off the RPC raises
 * QR_PUBLIC_SCAN_DISABLED and the page says so honestly. Read-only anon RPCs
 * stay the security boundary — never re-gate this route on a build flag.
 */
export const isPublicScanAvailable = () => true;

export const PublicScanRoute = isPublicScanAvailable()
  ? lazy(() => import('./PublicScanPage'))
  : null;
