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
 * Gate mirrors isQrOperatorAvailable(): always on in Vite DEV so the local
 * stack works with zero config; production builds need the explicit flag.
 * The real control is the `qr_public_scan_ready` SQL switch — with it off the
 * RPC raises QR_PUBLIC_SCAN_DISABLED and the page says so honestly.
 */
export const isPublicScanAvailable = () => {
  const env = import.meta.env as { DEV?: boolean; VITE_QR_PUBLIC_SCAN_READY?: string } | undefined;
  return env?.DEV === true || env?.VITE_QR_PUBLIC_SCAN_READY === 'true';
};

export const PublicScanRoute = isPublicScanAvailable()
  ? lazy(() => import('./PublicScanPage'))
  : null;
