import { randomUuid } from '../../lib/utils.ts';
import type { AccessLevel } from '@/lib/dashboardAccess';
import type { AppRole } from '@/types/pipeline';
import type { MaterialBalance, MaterialInventory } from '@/services/materialInventory';

export type Count = MaterialInventory['counts'][number];

export function permissions(role: AppRole, access: AccessLevel) {
  const write = (access === 'edit' || access === 'full') && (role === 'owner' || role === 'inventory');
  return {
    write,
    decide: (count: Pick<Count, 'status' | 'mine'>) =>
      write && role === 'owner' && count.status === 'PENDING' && count.mine === false,
  };
}

export const movementLabels = {
  RESERVE: 'Reservasi', RELEASE: 'Lepas reservasi', ISSUE: 'Keluarkan ke produksi',
  RETURN: 'Kembali dari produksi', CONSUME: 'Pemakaian', WASTE: 'Limbah', RETURN_CLIENT: 'Retur ke Client',
};

export function isMovement(kind: string): kind is keyof typeof movementLabels {
  return Object.hasOwn(movementLabels, kind);
}

export function stockLimit(lot: MaterialBalance, kind: string) {
  switch (kind) {
    case 'RESERVE': case 'RETURN_CLIENT': return lot.available;
    case 'RELEASE': return lot.reserved;
    case 'ISSUE': return lot.onHand;
    case 'RETURN': case 'WASTE': case 'CONSUME': return lot.wip;
    default: return 0;
  }
}

export function stockChange(lot: MaterialBalance, action: string, raw: string, memo: string) {
  const quantity = Number(raw.trim().replace(',', '.'));
  const note = memo.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(raw.trim()) || quantity > 1_000_000_000 || note.length > 1000) return null;
  const { lotId, orderId } = lot;
  if (action === 'COUNT') {
    if (!note || quantity === lot.onHand || quantity < lot.reserved) return null;
    return { lotId, expected: lot.onHand, actual: quantity, reason: note };
  }
  if (!isMovement(action) || (!orderId && action !== 'RETURN_CLIENT')) return null;
  if (quantity <= 0 || quantity > stockLimit(lot, action)) return null;
  if (!note && (action === 'WASTE' || action === 'RETURN_CLIENT')) return null;
  return { lotId, orderId, kind: action, quantity, note: note || null };
}

// One cache per active operation. A failed response can mean the write committed.
export function retryKeys() {
  const keys = new Map<string, string>();
  return (payload: object) => {
    const signature = JSON.stringify(payload);
    const key = keys.get(signature) ?? randomUuid();
    keys.set(signature, key);
    return key;
  };
}

export function clientInventory(data: MaterialInventory, client: string) {
  const balances = data.balances.filter(lot => !client || client === lot.owner);
  const lots = new Map(balances.map(lot => [lot.lotId, lot]));
  const orders = new Map(balances.filter(lot => lot.orderId).map(lot => [lot.orderId, lot.owner]));
  const movements = data.movements.filter(m => !client || lots.has(m.lotId))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const counts = data.counts.filter(c => !client || lots.has(c.lotId));
  const requirements = data.requirements.filter(r => !client || orders.has(r.orderId));
  return { balances, lots, orders, movements, counts, requirements };
}

const formatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 12 });
export const qty = (value: number | null) => value === null ? '—' : formatter.format(value);

// Only history is paged by the service. Never filter a partial history as if it were complete.
export async function loadInventory(read: typeof import('@/services/materialInventory').read, history: boolean, signal?: AbortSignal) {
  const limit = history ? 200 : 1;
  const first = await read({ limit, offset: 0 });
  if (first.error) throw first.error;
  const data = first.data;
  if (!history) return data;
  const movements = [...data.movements];
  while (movements.length < data.total) {
    signal?.throwIfAborted();
    const next = await read({ limit, offset: movements.length });
    if (next.error) throw next.error;
    if (!next.data.movements.length || next.data.total !== data.total) throw new Error('Riwayat berubah');
    movements.push(...next.data.movements);
  }
  if (new Set(movements.map(m => m.actionKey)).size !== data.total) throw new Error('Riwayat tidak lengkap');
  return { ...data, movements };
}