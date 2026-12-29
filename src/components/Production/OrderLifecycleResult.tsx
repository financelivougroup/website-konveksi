import { useEffect, useState } from 'react';
import { ListSkeleton } from '@/components/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InvoiceImage } from '@/components/Invoice/InvoiceImage';
import { PaymentModal } from '@/components/Modals/PaymentModal';
import { checkGroupInvoiceReadiness } from '@/lib/invoiceGrouping';
import { formatCurrency } from '@/lib/utils';
import { fetchInvoiceByProductionOrderId } from '@/services/invoices';
import { fetchById } from '@/services/productionOrders';
import type { KanbanGroup } from '@/lib/kanban';
import type { InvoiceRow } from '@/types/pipeline';

/** Read-only stage entry: invoice creation remains exclusively in the production service. */
export function OrderLifecycleResult({ group, invoiced, canViewFinance }: { group: KanbanGroup; invoiced: boolean; canViewFinance: boolean }) {
  const orderId = group.sourceOrderId ?? group.workOrders[0]?.sourceOrderId;
  const [result, setResult] = useState<{ invoice: InvoiceRow | null; priceReady: boolean; error: string | null } | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    let cancelled = false;
    if (!canViewFinance || !orderId) return;
    Promise.all([fetchInvoiceByProductionOrderId(orderId), fetchById(orderId)]).then(([invoice, order]) => {
      if (!cancelled) setResult({ invoice: invoice.data, priceReady: Boolean(order.data?.pricing.complete && order.data.pricing.totalPerPiece > 0), error: invoice.error?.message ?? order.error?.message ?? null });
    }).catch(error => { if (!cancelled) setResult({ invoice: null, priceReady: false, error: String(error) }); });
    return () => { cancelled = true; };
  }, [canViewFinance, orderId, revision]);
  const readiness = checkGroupInvoiceReadiness(group.workOrders.map(wo => ({
    variationId: wo.sourceVariationId ?? null, workOrderId: wo.id,
    cutting: wo.cuttingTotal ?? 0, sewing: wo.sewingTotal ?? 0, finishing: wo.finishingTotal ?? 0,
  })));
  return <section className="space-y-4 p-5 text-[13px]">
    <h2 className="font-semibold">{canViewFinance && invoiced ? 'Invoice & pembayaran' : 'Hasil akhir produksi'}</h2>
    <p>{readiness.totalPcs.toLocaleString('id-ID')} pcs · {readiness.variationCount} variasi</p>
    <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
      <Table className={BOM_TABLE}><TableHeader><TableRow>{['Warna / Size', 'Qty', 'Cutting', 'Sewing', 'Finishing'].map((label, index) => <TableHead key={label} className={index > 0 ? '!text-right' : undefined}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{group.workOrders.map(wo => <TableRow key={wo.id}><TableCell>{wo.warna} / {wo.size}</TableCell>{[wo.quantity, wo.cuttingTotal ?? 0, wo.sewingTotal ?? 0, wo.finishingTotal ?? 0].map((qty, i) => <TableCell className="text-right tabular-nums" key={i}>{qty.toLocaleString('id-ID')}</TableCell>)}</TableRow>)}</TableBody>
      </Table>
    </CardContent></Card>
    {canViewFinance && <>
      {!orderId ? <p>Order sumber tidak tersedia; invoice tidak dapat dimuat.</p> : !result ? <ListSkeleton rows={1} rowClassName="h-28" /> : result.error ? <Alert variant="destructive"><AlertDescription>{result.error}</AlertDescription></Alert> : <>
        {result.invoice ? <div className="space-y-3 rounded-md border p-4">
          <h3 className="font-semibold">{result.invoice.invoiceCode}</h3>
          <p>Status invoice: {result.invoice.financeValidation}</p>
          <p>Total tagihan: {formatCurrency(result.invoice.totalAmount)}</p>
          <p>{result.invoice.pcsLinked.toLocaleString('id-ID')} pcs · seluruh kode produksi</p>
          {invoiced && <>
            <Button variant="outline" onClick={() => setPaymentOpen(true)}>Lihat pembayaran</Button>
            <Collapsible>
              <CollapsibleTrigger asChild><Button variant="outline">Dokumen invoice</Button></CollapsibleTrigger>
              <CollapsibleContent><div className="mt-3 overflow-auto rounded-md border"><InvoiceImage inline invoice={result.invoice} workOrder={group.workOrders[0] ?? null} /></div></CollapsibleContent>
            </Collapsible>
          </>}
        </div> : null}
      </>}
      {feedback && <p role="status">{feedback}</p>}
      {result?.invoice && <PaymentModal open={paymentOpen} invoice={result.invoice} onClose={() => setPaymentOpen(false)} onSaved={() => { setPaymentOpen(false); setRevision(value => value + 1); }} onError={setFeedback} onSuccess={setFeedback} />}
    </>}
  </section>;
}