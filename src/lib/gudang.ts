import { moduleLimit, type Access } from './dashboardAccess.ts';
import type { Shipment } from '../services/delivery.ts';
import { receiptRemaining } from '../components/Delivery/receipt.ts';

export function warehouseAccess(access: Access) {
  const inbound = moduleLimit(access, 'receive-barang');
  const outbound = moduleLimit(access, 'delivery');
  return {
    inbound, outbound,
    receive: (inbound === 'full' || inbound === 'edit') && (access.isGudang || ['inventory', 'owner', 'finance'].includes(access.role)),
    dispatch: (outbound === 'full' || outbound === 'edit') && (access.isGudang || ['inventory', 'owner'].includes(access.role)),
  };
}

export const statuses = ['Menunggu Penyerahan', 'Dalam Perjalanan', 'Selesai'] as const;
export function shipmentStatus(s: Pick<Shipment, 'lines' | 'receivedDate' | 'dispatchedDate'>) {
  if (s.receivedDate || (s.lines.length && s.lines.every(line => !receiptRemaining(s, line)))) return 2;
  return s.dispatchedDate ? 1 : 0;
}

export function matchesShipment(s: Shipment, query: string) {
  return [s.number, s.client, ...s.lines.flatMap(l => [l.code, l.product, l.color, l.size])]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase());
}