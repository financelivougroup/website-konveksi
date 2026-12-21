import type { DeliveryLine, DeliverySnapshot, Shipment } from '@/services/delivery';
import type { AppRole } from '@/types/pipeline';
import type { AccessLevel } from '@/lib/dashboardAccess';

export type ShipmentView = Shipment & { partialView: boolean };

export function deliveryView(data: DeliverySnapshot, orderId?: string, search = '') {
  const inScope = (line: { orderId: string }) => orderId === undefined || line.orderId === orderId;
  const lines = data.lines.filter(inScope);
  const available = lines.filter(l => l.available > 0 && l.status !== 'CLOSED');
  const shipments = data.shipments.flatMap(shipment => {
    const items = shipment.lines.filter(inScope);
    return items.length ? [{ ...shipment, lines: items, partialView: items.length !== shipment.lines.length }] : [];
  }).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, 'id', { numeric: true }));
  const sent = new Set<string>();
  const pending = new Set<string>();
  for (const shipment of shipments) for (const item of shipment.lines) {
    sent.add(item.orderId);
    if (!shipment.dispatchedDate) pending.add(item.orderId);
  }
  const groups = new Map<string, DeliveryLine[]>();
  for (const line of lines) {
    const group = groups.get(line.orderId);
    if (group) group.push(line);
    else groups.set(line.orderId, [line]);
  }
  const query = search.trim().toLowerCase();
  const matches = (item: Shipment['lines'][number] | DeliveryLine) =>
    [item.code, item.product, item.color, item.size].join(' ').toLowerCase().includes(query);
  // Preserve the service's order chronology. Search selects whole orders, never a subset of their totals.
  const orders = [...groups.values()].filter(group => group.some(l => matches(l) ||
    [l.client, l.status, l.invoiceStatus, l.paymentStatus].join(' ').toLowerCase().includes(query))).map(group => {
    const { orderId, code, client, product, invoiceQty, invoiceStatus, paymentStatus, reason } = group[0];
    const sum = (key: 'plan' | 'delivered' | 'received') => group.reduce((n, l) => n + l[key], 0);
    const received = sum('received');
    const delivered = sum('delivered');
    return {
      orderId, code, client, product, invoiceQty, invoiceStatus, paymentStatus, reason, lines: group,
      plan: sum('plan'), delivered, received,
      needsReason: group.some(l => l.plan !== l.delivered || l.cutting !== l.finished || l.sewing !== l.finished || (l.kancing > 0 && l.kancing !== l.finished)),
      canClose: sent.has(orderId) && !pending.has(orderId) && delivered > 0 &&
        group.every(l => (l.status === 'RECEIVED' || l.status === 'DELIVERED' || (l.status === 'PROGRESS' && l.finished === 0)) && l.finished === l.delivered),
    };
  });
  return { available, orders, shipments: shipments.filter(s => s.lines.some(matches) ||
    [s.client, s.number, s.date, s.sender, s.receiver].join(' ').toLowerCase().includes(query)) };
}
export type Order = ReturnType<typeof deliveryView>['orders'][number];

export function rights(role: AppRole, access: AccessLevel) {
  const write = (access === 'edit' || access === 'full') && (role === 'owner' || role === 'inventory');
  return { write, close: write && role === 'owner' };
}

export function shipmentLines(lines: DeliveryLine[], client: string, quantities: Record<string, string>) {
  const eligible = new Map(lines.filter(l => l.client === client && l.status !== 'CLOSED').map(l => [l.woId, l.available]));
  const items = [];
  for (const [woId, value] of Object.entries(quantities)) {
    if (!value) continue;
    const qty = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(qty) || qty < 1 || qty > 999999999 || qty > (eligible.get(woId) ?? 0)) return null;
    items.push({ woId, qty });
  }
  return items.length ? items : null;
}

export const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export function validImage(file: File | null): file is File {
  return !!file && file.size > 0 && file.size <= 3 * 1024 * 1024 && imageTypes.includes(file.type);
}

export function total(shipment: Shipment) {
  return shipment.lines.reduce((n, l) => n + l.qty, 0);
}