import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { ProductionListGrid as Grid } from '@/components/Table/ProductionListGrid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDisplayDate } from '@/lib/typedDate';
import type { DeliverySnapshot } from '@/services/delivery';
import { trackingView } from './model';

const headers = ['Order', 'Client', 'Produk', 'Dipesan', 'Dikirim', 'Diterima', 'Belum Kirim', 'Dalam Perjalanan', 'Kurang ke Client', 'Surat Jalan'];

function qty(value: number | null) {
  return value === null ? '—' : value;
}

export function TrackingPanel({ data, orderId }: { data: DeliverySnapshot; orderId?: string }) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const { orders } = useMemo(() => trackingView(data, orderId, search), [data, orderId, search]);

  function toggle(orderIdValue: string) {
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(orderIdValue)) next.delete(orderIdValue);
      else next.add(orderIdValue);
      return next;
    });
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2">
    <div className="relative w-full md:max-w-xs">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" aria-label="Cari PO" placeholder="Cari PO, client, atau produk"
        value={search} onChange={event => setSearch(event.target.value)} className="h-8 pl-8 text-[12px]" />
    </div>
    <Grid rows={orders} headers={headers} unit="PO"
      cells={order => [
        <Button key="toggle" type="button" variant="ghost" size="sm" title={order.code} className="h-7 max-w-full gap-1 px-1 text-xs"
          aria-expanded={expanded.has(order.orderId)} onClick={() => toggle(order.orderId)}>
          {expanded.has(order.orderId) ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          <span className="truncate">{order.code}</span>
        </Button>,
        order.client, order.product,
        qty(order.ordered), order.dispatched, order.received,
        qty(order.notDispatched), order.inTransit, qty(order.shortToClient),
        order.shipments ? `${order.shipments} SJ` : '—',
      ]}
      details={order => expanded.has(order.orderId) ? order.variations.map(variation => [
        <span key="variation" className="pl-5 text-xs text-muted-foreground">{variation.color} / {variation.size}</span>,
        '', '',
        qty(variation.ordered), variation.dispatched, variation.received,
        qty(variation.notDispatched), variation.inTransit, qty(variation.shortToClient),
        <div key="shipments" className="flex flex-col gap-0.5 whitespace-normal py-1 text-[11px] leading-snug">
          {variation.shipments.length ? variation.shipments.map(shipment => <span key={shipment.id}>
            <span className="font-medium">{shipment.number}</span>
            {' · '}{formatDisplayDate(shipment.date)} · {shipment.qty} pcs
            {shipment.receipts.length
              ? ` · terima ${shipment.receipts.map(receipt => formatDisplayDate(receipt.date)).filter(Boolean).join(', ')}`
              : shipment.dispatchedDate ? ` · kirim ${formatDisplayDate(shipment.dispatchedDate)}` : ''}
          </span>) : '—'}
        </div>,
      ]) : []}
    />
  </div>;
}