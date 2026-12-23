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
      needsReason: group.some(l => l.plan !== l.delivered || l.cutting !== l.finished || l.sewing !== l.finished),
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

export type TrackingShipmentLine = Shipment['lines'][number];
export type TrackingShipment = Shipment;
export type TrackingLine = DeliveryLine;
export type ReceiptStatus = 'none' | 'partial' | 'full';

function receiptQty(shipment: TrackingShipment, woId: string) {
  return (shipment.receipts ?? []).reduce((n, receipt) => n + receipt.lines.reduce((m, item) => item.woId === woId ? m + item.qty : m, 0), 0);
}

/** Received per shipment line; legacy shipments with only receivedDate are fully received. */
export function lineReceived(shipment: TrackingShipment, line: TrackingShipmentLine) {
  if (typeof line.received === 'number') return Math.max(0, line.received);
  if (shipment.receipts?.length) {
    const fromReceipts = receiptQty(shipment, line.woId);
    if (fromReceipts > 0 || !shipment.receivedDate) return Math.max(0, fromReceipts);
  }
  return shipment.receivedDate ? line.qty : 0;
}

export function shipmentReceipt(shipment: TrackingShipment) {
  const totalQty = shipment.lines.reduce((n, line) => n + line.qty, 0);
  const received = shipment.lines.reduce((n, line) => n + lineReceived(shipment, line), 0);
  const fully = shipment.lines.every(line => lineReceived(shipment, line) >= line.qty);
  const status: ReceiptStatus = received <= 0 ? 'none' : fully ? 'full' : 'partial';
  return { total: totalQty, received, status };
}

function linkedReceipts(shipment: TrackingShipment, line: TrackingShipmentLine) {
  const explicit = (shipment.receipts ?? []).flatMap(receipt => {
    const qty = receipt.lines.filter(item => item.woId === line.woId).reduce((n, item) => n + item.qty, 0);
    return qty > 0 ? [{ id: receipt.id, date: receipt.date, receiver: receipt.receiver, qty }] : [];
  });
  if (explicit.length) return explicit;
  const received = lineReceived(shipment, line);
  return shipment.receivedDate && received > 0
    ? [{ id: `${shipment.id}:legacy`, date: shipment.receivedDate, receiver: shipment.receiver ?? '', qty: received }]
    : [];
}

/**
 * PO tracking per variation. Ordered/received shortages are summed per variation so
 * a surplus on one color/size never hides a shortage on another. Only dispatched
 * shipments count as sent.
 */
export function trackingView(data: DeliverySnapshot, orderId?: string, search = '') {
  const inScope = (line: { orderId: string }) => orderId === undefined || line.orderId === orderId;
  const lines = data.lines.filter(inScope);
  const shipments = data.shipments.filter(shipment => shipment.lines.some(inScope));
  const groups = new Map<string, TrackingLine[]>();
  for (const line of lines) {
    const group = groups.get(line.orderId);
    if (group) group.push(line);
    else groups.set(line.orderId, [line]);
  }
  const query = search.trim().toLowerCase();
  const matchesQuery = (values: (string | null | undefined)[]) => values.join(' ').toLowerCase().includes(query);
  const orders = [...groups.values()].filter(group => {
    if (!query) return true;
    const first = group[0];
    return matchesQuery([first.code, first.client, first.product, first.status, first.invoiceStatus, first.paymentStatus]) ||
      group.some(line => matchesQuery([line.code, line.product, line.color, line.size])) ||
      shipments.some(shipment => shipment.lines.some(line => line.orderId === first.orderId) &&
        matchesQuery([shipment.number, shipment.date, shipment.sender, shipment.receiver]));
  }).map(group => {
    const first = group[0];
    const orderShipments = shipments.filter(shipment => shipment.lines.some(line => line.orderId === first.orderId));
    const variations = group.map(line => {
      const links = orderShipments.flatMap(shipment => {
        const item = shipment.lines.find(candidate => candidate.woId === line.woId);
        if (!item) return [];
        return [{
          id: shipment.id, number: shipment.number, date: shipment.date, dispatchedDate: shipment.dispatchedDate,
          qty: item.qty, received: lineReceived(shipment, item), receipts: linkedReceipts(shipment, item),
        }];
      }).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, 'id', { numeric: true }));
      const dispatched = links.reduce((n, link) => n + (link.dispatchedDate ? link.qty : 0), 0);
      const received = links.reduce((n, link) => n + link.received, 0);
      const ordered = typeof line.ordered === 'number' ? line.ordered : null;
      return {
        woId: line.woId, code: line.code, product: line.product, color: line.color, size: line.size,
        ordered, dispatched, received,
        notDispatched: ordered === null ? null : Math.max(ordered - dispatched, 0),
        inTransit: Math.max(dispatched - received, 0),
        shortToClient: ordered === null ? null : Math.max(ordered - received, 0),
        shipments: links,
      };
    });
    const ordered = variations.every(variation => variation.ordered !== null)
      ? variations.reduce((n, variation) => n + (variation.ordered ?? 0), 0)
      : null;
    const dispatched = variations.reduce((n, variation) => n + variation.dispatched, 0);
    const received = variations.reduce((n, variation) => n + variation.received, 0);
    return {
      orderId: first.orderId, code: first.code, client: first.client, product: first.product,
      ordered, dispatched, received,
      notDispatched: ordered === null ? null : variations.reduce((n, variation) => n + (variation.notDispatched ?? 0), 0),
      inTransit: variations.reduce((n, variation) => n + variation.inTransit, 0),
      shortToClient: ordered === null ? null : variations.reduce((n, variation) => n + (variation.shortToClient ?? 0), 0),
      shipments: orderShipments.length,
      variations,
    };
  });
  return { orders };
}
export type TrackingOrder = ReturnType<typeof trackingView>['orders'][number];
export type TrackingVariation = TrackingOrder['variations'][number];