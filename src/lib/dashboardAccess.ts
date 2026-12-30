import type { AppRole } from '../types/pipeline.ts';

export type AccessLevel = 'full' | 'edit' | 'view' | 'none';
export type Rules = Record<string, AccessLevel>;
const rank = { none: 0, view: 1, edit: 2, full: 3 } as const;
export type Access = {
  role: AppRole;
  isGudang?: boolean;
  rules: Rules;
  /** Nama peran yang ditugaskan, misalnya Leader di atas basis Supervisor. */
  title?: string;
};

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
  const desk = /^\/([^/]+)\/?$/.exec(path)?.[1];
  if (desk && financeDeskOnly(desk)) return desk;
  if (path === '/approval-center') return path.slice(1);
  if (path === '/sampling' || path === '/qr-operator' || path === '/atur-akses') return path.slice(1);
  return fallback;
}

export function financeDeskOnly(view: string): view is 'kas-kecil' | 'mutasi-bank' | 'rekonsiliasi' {
  return ['kas-kecil', 'mutasi-bank', 'rekonsiliasi'].includes(view);
}

// An additional ceiling, never a grant: existing role and row checks still apply.
export function moduleLimit(access: Access, view: string): AccessLevel {
  if (access.isGudang) {
    if (view !== 'receive-barang' && view !== 'delivery') return 'none';
    const level = access.rules[view];
    return level === 'view' || level === 'edit' ? level : 'none';
  }
  if (access.role === 'owner') return 'full';
  if (financeDeskOnly(view) && access.role !== 'finance') return 'none';
  if (view === 'target-jahit' && access.role === 'inventory') return 'none';
  if (view === 'delivery') {
    if (!['inventory','finance'].includes(access.role)) return 'none';
    const ceiling = effectiveRules({ delivery: access.rules['production-monitoring'] ?? 'full' }, access.rules).delivery;
    return access.role === 'finance' && ceiling !== 'none' ? 'view' : ceiling;
  }
  if (view === 'material-inventory') {
    if (!['inventory','finance'].includes(access.role)) return 'none';
    const ceiling = effectiveRules({ 'material-inventory': access.rules['register-material'] ?? 'full' }, access.rules)['material-inventory'];
    return access.role === 'finance' && ceiling !== 'none' ? 'view' : ceiling;
  }
  if (view === 'atur-akses') return 'none';
  const key = ['order-entry','sewing-entry','finishing-entry'].includes(view)
    ? 'production-monitoring' : view === 'qr-prototype' ? 'qr-operator' : view;
  return access.rules[key] ?? 'full';
}

export function allowed(access: Access, view: string) {
  return moduleLimit(access, view) !== 'none';
}
