import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import * as orders from '@/services/productionOrders';
import { receiptTotals } from '@/lib/materialReceiptTotals';

const metre = (value: number | null | undefined) => (value == null
  ? '—'
  : value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

interface Metric {
  label: string;
  value: (summary: orders.MaterialClientSummary) => string;
}

const METRICS: readonly Metric[] = [
  { label: 'Terpakai (m)', value: summary => metre(summary.consumedM) },
  { label: 'Sisa kain (m)', value: summary => metre(summary.remnantM) },
  { label: 'Dikembalikan (m)', value: summary => metre(summary.returnedM) },
  { label: 'Disimpan (m)', value: summary => metre(summary.keptM) },
  { label: 'Belum ditentukan (m)', value: summary => metre(summary.pendingM) },
  { label: 'Saldo (m)', value: summary => metre(summary.balanceM) },
];

interface Props {
  orderId: string;
  refreshKey?: number;
}

/** Ringkasan Material Client per order: penerimaan − terpakai − sisa kain. */
export function MaterialClientSummaryCard({ orderId, refreshKey = 0 }: Props) {
  const [summary, setSummary] = useState<orders.MaterialClientSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = orderId.trim();
    if (!id) return;
    let active = true;
    void orders.fetchMaterialClientSummary(id).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Ringkasan material client gagal dimuat');
        return;
      }
      setError('');
      setSummary(result.data);
    });
    return () => { active = false; };
  }, [orderId, refreshKey]);

  const received = receiptTotals(summary?.receivedM ?? null, summary?.receipts ?? []);
  const metrics: Metric[] = [
    { label: received.mixed ? 'Diterima' : 'Diterima (m)', value: () => received.value },
    ...METRICS,
  ];
  return <Card aria-label="Material client">
    <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
      <CardTitle className="text-[13px]">Material Client</CardTitle>
      {summary?.unknownUnits && <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">Panjang kain belum lengkap</Badge>}
    </CardHeader>
    <CardContent className="space-y-3">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
        {metrics.map(metric => <div key={metric.label} className="rounded-md border p-2">
          <p className="text-[11px] text-slate-500">{metric.label}</p>
          <p className="text-right text-[13px] font-semibold tabular-nums text-slate-800">
            {summary ? metric.value(summary) : '—'}
          </p>
        </div>)}
      </div>
    </CardContent>
  </Card>;
}
