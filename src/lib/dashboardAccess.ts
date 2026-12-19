import type { AppRole } from '../types/pipeline.ts';

export type AccessLevel = 'full' | 'edit' | 'view' | 'none';
export type Rules = Record<string, AccessLevel>;
const rank = { none: 0, view: 1, edit: 2, full: 3 } as const;
export type Access = { role: AppRole; rules: Rules };

export function effectiveRules(system: Rules, custom: Rules): Rules {
  const result = { ...system };
  for (const [id, value] of Object.entries(custom)) {
    if (!(id in result) || rank[value] < rank[result[id]]) result[id] = value;
  }
  return result;
}

export function routeView(path: string, fallback: string) {
  if (/^\/laporan(?:\/|$)/.test(path)) return 'laporan-target-jahit';
  if (/^\/terima\/?$/.test(path)) return 'receive-barang';
  if (path === '/sampling' || path === '/qr-operator' || path === '/atur-akses') return path.slice(1);
  return fallback;
}

// An additional ceiling, never a grant: existing role and row checks still apply.
export function moduleLimit(access: Access, view: string): AccessLevel {
  if (access.role === 'owner') return 'full';
  if (view === 'atur-akses') return 'none';
  const key = ['order-entry','sewing-entry','kancing-entry','finishing-entry'].includes(view)
    ? 'production-monitoring' : view === 'qr-prototype' ? 'qr-operator' : view;
  return access.rules[key] ?? 'full';
}

export function allowed(access: Access, view: string) {
  return moduleLimit(access, view) !== 'none';
}
