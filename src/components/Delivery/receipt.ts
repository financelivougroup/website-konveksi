import type { Shipment } from '@/services/delivery';

export type ReceiptLineInput = { woId: string; qty: number };

type ReceiptShipment = Pick<Shipment, 'receivedDate'>;
type ReceiptItem = { qty: number; received?: number };

/** Legacy shipments only stored receivedDate; without per-line quantities it means every sent piece arrived. */
export function receiptReceived(shipment: ReceiptShipment, line: ReceiptItem) {
  if (typeof line.received === 'number') return line.received;
  return shipment.receivedDate ? line.qty : 0;
}

export function receiptRemaining(shipment: ReceiptShipment, line: ReceiptItem) {
  return Math.max(0, line.qty - receiptReceived(shipment, line));
}

/** Blank inputs are skipped so a receipt may cover any subset of the shipped variations. */
export function parseReceiptLines(shipment: Shipment, quantities: Record<string, string>): ReceiptLineInput[] | null {
  const remaining = new Map(shipment.lines.map(line => [line.woId, receiptRemaining(shipment, line)]));
  const items: ReceiptLineInput[] = [];
  for (const [woId, value] of Object.entries(quantities)) {
    if (!value.trim()) continue;
    const qty = Number(value);
    const left = remaining.get(woId);
    if (left === undefined || !/^\d+$/.test(value) || !Number.isSafeInteger(qty) || qty < 1 || qty > 999999999 || qty > left) return null;
    items.push({ woId, qty });
  }
  return items.length ? items : null;
}
