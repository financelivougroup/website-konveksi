import { randomUuid } from '../../lib/utils.ts';
import type { AccessLevel } from '@/lib/dashboardAccess';
import type { AppRole } from '@/types/pipeline';
import type { DeliveryReceipt, DeliverySnapshot } from '@/services/delivery';
import type { MaterialBalance, MaterialInventory, MaterialMovement } from '@/services/materialInventory';

export type Count = MaterialInventory['counts'][number];
export type Requirement = MaterialInventory['requirements'][number];

export function permissions(role: AppRole, access: AccessLevel) {
  const write = (access === 'edit' || access === 'full') && (role === 'owner' || role === 'inventory');
  return {
    write,
    decide: (count: Pick<Count, 'status' | 'mine'>) =>
      write && role === 'owner' && count.status === 'PENDING' && count.mine === false,
  };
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

/** Total received for a lot comes from every RECEIVE movement, never a partial page. */
export function receivedQty(lotId: string, movements: readonly Pick<MaterialMovement, 'lotId' | 'kind' | 'quantity'>[]) {
  return movements.reduce((total, movement) =>
    movement.lotId === lotId && movement.kind === 'RECEIVE' ? total + movement.quantity : total, 0);
}

export const USED_STAGES = new Set(['CUTTING', 'PROGRESS', 'COMPLETED']);

/** Usage starts at CUTTING; a differing lot unit means the whole received lot is consumed. */
export function terpakaiQty(
  requirement: Pick<Requirement, 'required' | 'unit' | 'bomUnit' | 'stage'> | null | undefined,
  received: number,
) {
  if (!requirement?.stage || !USED_STAGES.has(requirement.stage) || requirement.required == null) return 0;
  if (requirement.bomUnit == null || requirement.bomUnit === requirement.unit) return requirement.required;
  return received;
}

export function sisaQty(received: number, terpakai: number) {
  return received - terpakai;
}

/** Counts arrive newest first from the read RPC, so the first matching lot wins. */
export function latestCount(counts: readonly Count[], lotId: string): Count | null {
  return counts.find(count => count.lotId === lotId) ?? null;
}

const requirementKey = (requirement: Pick<Requirement, 'orderId' | 'material' | 'unit'>) =>
  `${requirement.orderId}\u0000${requirement.material}\u0000${requirement.unit}`;

export interface LotRow {
  lot: MaterialBalance;
  received: number;
  terpakai: number;
  sisa: number;
  count: Count | null;
}

/** One row per lot: received movements, BOM requirement, remaining stock and latest physical count. */
export function lotRows(data: MaterialInventory, client: string): LotRow[] {
  const { balances, movements, counts, requirements } = clientInventory(data, client);
  const byRequirement = new Map(requirements.map(requirement => [requirementKey(requirement), requirement]));
  return balances.map(lot => {
    const received = receivedQty(lot.lotId, movements);
    const requirement = lot.orderId
      ? byRequirement.get(requirementKey({ orderId: lot.orderId, material: lot.material, unit: lot.unit }))
      : undefined;
    const terpakai = terpakaiQty(requirement, received);
    return { lot, received, terpakai, sisa: sisaQty(received, terpakai), count: latestCount(counts, lot.lotId) };
  });
}

export type PhysicalCount = { lotId: string; expected: number; actual: number; reason: string };
export type PhysicalCheck = { input: PhysicalCount } | { error: string };

/** Inline physical count validation; the reason is fixed because the table records counts only. */
export function physicalCount(lot: Pick<MaterialBalance, 'lotId' | 'onHand' | 'reserved' | 'unit'>, raw: string): PhysicalCheck {
  const text = raw.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return { error: 'Masukkan angka fisik yang valid.' };
  const actual = Number(text.replace(',', '.'));
  if (!Number.isFinite(actual) || actual < 0 || actual >= 1_000_000_000) {
    return { error: 'Fisik harus di antara 0 dan 1.000.000.000.' };
  }
  if (actual < lot.reserved) return { error: `Fisik minimal ${qty(lot.reserved)} ${lot.unit}.` };
  if (actual === lot.onHand) return { error: 'Fisik harus berbeda dari stok sistem.' };
  return { input: { lotId: lot.lotId, expected: lot.onHand, actual, reason: 'Hitung fisik' } };
}

export type DeliveryProof =
  | { status: 'none' }
  | { status: 'sent' }
  | { status: 'received'; receipt: DeliveryReceipt; date: string; photo: boolean; signature: boolean };

/** Latest receipt proof for an order, matched through the delivery lines that reference it. */
export function deliveryProofFor(orderId: string | null, snapshot: DeliverySnapshot | null): DeliveryProof {
  if (!orderId || !snapshot) return { status: 'none' };
  const shipments = snapshot.shipments.filter(shipment => shipment.lines.some(line => line.orderId === orderId));
  if (!shipments.length) return { status: 'none' };
  const receipts = shipments.flatMap(shipment => shipment.receipts ?? []);
  if (!receipts.length) return { status: 'sent' };
  const latest = receipts.reduce((newest, receipt) =>
    Date.parse(receipt.date) > Date.parse(newest.date) ? receipt : newest);
  return {
    status: 'received', receipt: latest, date: latest.date,
    photo: latest.hasPhoto, signature: latest.hasSignature,
  };
}

export function formatDateDMY(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

// Only history is paged by the service. Always load every movement page for complete totals.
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
