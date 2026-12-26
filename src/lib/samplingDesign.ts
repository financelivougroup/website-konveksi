import type { Design } from './designRegister';
import type { SamplingRequest } from '../types/sampling';
import { samplingProductCode } from './sampling.ts';

export function designCode(code: string) {
  return samplingProductCode(code.trim().toUpperCase().replace(/^AD_/, 'SMPL_'));
}

function productKey(name: string) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function registeredDesign(rows: Design[], request: Pick<SamplingRequest, 'clientId' | 'sampleCode'>) {
  const code = designCode(request.sampleCode);
  return rows.find(row => String(row.clientId) === request.clientId && designCode(row.sampleCode) === code);
}

// A typed name may resolve a preview, but never selects another request's reviews.
export function createDesignPreview(rows: Design[], requests: SamplingRequest[], clientId: string, product: string, selected?: Design | SamplingRequest) {
  const key = productKey(product);
  // Desain pinjaman bukan milik client ini, jadi nama yang sama tetap sample baru, bukan revisi.
  const match = selected ?? rows.find(row => !row.sharedFrom && String(row.clientId) === clientId && productKey(row.product) === key)
    ?? requests.find(row => row.clientId === clientId && productKey(row.product) === key);
  if (!key || !match) return { version: 1 };
  const code = designCode(match.sampleCode);
  const history = requests.filter(row => row.clientId === clientId && designCode(row.sampleCode) === code);
  const register = 'attempts' in match ? registeredDesign(rows, match) : match;
  let version = 1;
  let latest = -1;
  for (const row of history) {
    for (const attempt of row.attempts) {
      if (attempt.designVersion == null) continue;
      const suffix = /_AT-(\d+)$/.exec(attempt.sampleCode ?? row.sampleCode);
      const order = suffix ? Number(suffix[1]) : attempt.sequence;
      if (order >= latest) { latest = order; version = attempt.designVersion; }
    }
  }
  return { register, version, legacy: 'attempts' in match ? match : history.find(row => row.requestDetails?.designPhoto) };
}

export interface SamplingDesignGroup {
  /** Kode desain tanpa nomor attempt, misalnya SMPL_LVU-01. */
  code: string;
  product: string;
  /** Desain di Register Product yang belum pernah punya attempt. */
  registerId: string | null;
  attempts: { id: string; sampleCode: string }[];
}

function attemptOrder(code: string) {
  const match = /_AT-(\d+)$/i.exec(code.trim());
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/** Satu desain satu grup menurut kode, bukan nama: nama boleh beda antar attempt. */
export function groupDesigns(requests: SamplingRequest[], register: Design[], clientId: string): SamplingDesignGroup[] {
  const groups = new Map<string, SamplingDesignGroup>();
  const latest = new Map<string, number>();
  for (const request of requests) {
    if (request.clientId !== clientId) continue;
    const code = designCode(request.sampleCode);
    const product = request.product.trim().replace(/\s+/g, ' ');
    const group = groups.get(code) ?? { code, product, registerId: null, attempts: [] };
    group.attempts.push({ id: request.id, sampleCode: request.sampleCode.trim() });
    const order = attemptOrder(request.sampleCode);
    if (Number.isFinite(order) && order >= (latest.get(code) ?? 0)) { latest.set(code, order); group.product = product; }
    groups.set(code, group);
  }
  for (const design of register) {
    if (design.sharedFrom || String(design.clientId) !== clientId) continue;
    const code = designCode(design.sampleCode);
    if (groups.has(code)) continue;
    groups.set(code, { code, product: design.product.trim().replace(/\s+/g, ' '), registerId: String(design.id), attempts: [] });
  }
  for (const group of groups.values()) {
    group.attempts.sort((a, b) => {
      const left = attemptOrder(a.sampleCode); const right = attemptOrder(b.sampleCode);
      return left === right ? a.sampleCode.localeCompare(b.sampleCode, 'id', { numeric: true }) : left - right;
    });
  }
  return [...groups.values()].sort((a, b) =>
    a.product.localeCompare(b.product, 'id', { sensitivity: 'base' }) || a.code.localeCompare(b.code, 'id', { numeric: true }));
}

/** Cocok di nama menampilkan semua attempt; cocok di workcode hanya yang cocok. */
export function filterDesignGroups(groups: SamplingDesignGroup[], query: string) {
  const key = productKey(query);
  if (!key) return groups.map(group => ({ ...group, byCode: false }));
  return groups.flatMap(group => {
    if (productKey(group.product).includes(key)) return [{ ...group, byCode: false }];
    const attempts = group.attempts.filter(attempt => attempt.sampleCode.toLowerCase().includes(key));
    if (attempts.length) return [{ ...group, attempts, byCode: true }];
    return !group.attempts.length && group.code.toLowerCase().includes(key) ? [{ ...group, byCode: false }] : [];
  });
}
