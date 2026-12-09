import { useState, useSyncExternalStore } from 'react';
import { Barcode } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getQrPrototypeSnapshot, qrPrototypeOrder, qrPrototypeStageLabels, qrPrototypeTailors, subscribeQrPrototype, type QrStage } from '@/pages/qrPrototypeMobileState';
import { QrAdminLabel, QrLabelPrintButton } from './QrAdminLabel';
import './qrAdminLight.css';

const PAGE_SIZE = 12;
const createdByBatch = new Map<string, string>();
export type QrSavedCuttingVariation = { id: string; color?: string; size?: string; actual: number | null };

function batchPrefix(orderCode: string, clientCode: string | null) {
  // G is the production sequence when present. For legacy codes, retain the
  // order identity instead of truncating it to a potentially shared batch suffix.
  return /(?:^|[/_-])(G\d+)$/i.exec(orderCode)?.[1]?.toUpperCase()
    ?? /(?:^|[/_-])(G\d+)$/i.exec(clientCode ?? '')?.[1]?.toUpperCase()
    ?? Array.from(orderCode, ch => /^[0-9A-Z. $/+-]$/.test(ch) ? ch : `%${ch.codePointAt(0)?.toString(16).toUpperCase()}%`).join('');
}

export function QrCuttingLabels({ orderCode, clientCode, product, variations }: {
  orderCode: string;
  clientCode: string | null;
  product: string;
  variations: QrSavedCuttingVariation[];
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [createdAt, setCreatedAt] = useState('');
  const parts = variations.filter(variation => variation.actual !== null && Number.isSafeInteger(variation.actual) && variation.actual > 0)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(variation => ({ ...variation, count: variation.actual ?? 0 }));
  const count = parts.reduce((sum, variation) => sum + variation.count, 0);
  const prefix = batchPrefix(orderCode, clientCode);
  const serial = (index: number) => `${prefix}-${String(index + 1).padStart(3, '0')}`;
  const maxPage = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1);
  const visiblePage = Math.min(page, maxPage);
  const offset = visiblePage * PAGE_SIZE;
  const end = Math.min(count, offset + PAGE_SIZE);
  function label(index: number) {
    let relative = index;
    const variation = parts.find(part => {
      if (relative < part.count) return true;
      relative -= part.count;
      return false;
    });
    const name = [variation?.color, variation?.size].filter(Boolean).join(' ');
    return { title: [product, name, `${index + 1}/${count}`].filter(Boolean).join(' • '), code: serial(index) };
  }

  return <div data-qr-admin-light className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 text-foreground" aria-label="Label produk per batch">
    <Dialog open={open} onOpenChange={next => {
      if (next) {
        let stamp = createdByBatch.get(orderCode);
        if (!stamp) {
          const now = new Date();
          stamp = `${now.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':')}`;
          createdByBatch.set(orderCode, stamp);
        }
        setCreatedAt(stamp);
        setPage(0);
      }
      setOpen(next);
    }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!count}><Barcode aria-hidden="true" />Label produk per batch</Button></DialogTrigger>
      <DialogContent data-qr-admin-light className="max-h-[86dvh] overflow-y-auto p-4 text-foreground sm:max-w-5xl" data-qr-batch-preview>
        <DialogHeader className="sr-only"><DialogTitle>Label produk per batch</DialogTitle><DialogDescription>Pratinjau label demo dari Actual Cutting tersimpan.</DialogDescription></DialogHeader>
        <Card className="space-y-2 p-4 pr-10">
          <h2 className="break-words text-base font-semibold">{orderCode}</h2>
          {clientCode && <p className="break-words text-xs text-muted-foreground">{clientCode}</p>}
          {count > 0 && <p className="break-words text-xs font-medium">{count} label: {serial(0)} sampai {serial(count - 1)}</p>}
          <p className="text-xs text-muted-foreground">Label dibuat {createdAt}</p>
          <QrLabelPrintButton count={count} labels={label}>Cetak semua label (PDF)</QrLabelPrintButton>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <p aria-live="polite" className="mr-1 text-xs text-muted-foreground">Pratinjau {count ? offset + 1 : 0}–{end} dari {count}</p>
          <Button variant="outline" size="sm" type="button" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Sebelumnya</Button>
          <Button variant="outline" size="sm" type="button" disabled={visiblePage === maxPage} onClick={() => setPage(visiblePage + 1)}>Berikutnya</Button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Pratinjau label produk">
          {Array.from({ length: end - offset }, (_, index) => { const item = label(offset + index); return <QrAdminLabel key={item.code} {...item} />; })}
        </div>
      </DialogContent>
    </Dialog>
    <span className="text-xs text-muted-foreground">{count > 0 ? `${count} label · Actual Cutting tersimpan` : 'Belum ada Actual Cutting tersimpan'}</span>
    <Badge variant="outline">Demo</Badge>
  </div>;
}

const scanTime = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

export function QrScanOutput({ stage, selection }: {
  stage: QrStage;
  selection: { orderCode: string; clientCode: string | null; product?: string } | null;
}) {
  const snapshot = useSyncExternalStore(subscribeQrPrototype, getQrPrototypeSnapshot);
  // Keep demo scans separate from the production log. Only the demo product and
  // batch can match a selected code; a G-number alone need not be unique.
  const matchesBatch = selection === null || (
    selection.product === qrPrototypeOrder.product && (
      selection.orderCode === qrPrototypeOrder.id ||
      batchPrefix(selection.orderCode, selection.clientCode) === qrPrototypeOrder.variant
    )
  );
  const rows = !matchesBatch ? [] : Object.entries(snapshot).flatMap(([serial, record]) => {
    const clip = record?.[stage];
    return record && clip ? [{ serial, tailorId: record.tailorId, savedAt: new Date(clip.savedAt) }] : [];
  }).sort((a, b) => b.savedAt.getTime() - a.savedAt.getTime() || a.serial.localeCompare(b.serial));
  return <Card data-qr-admin-light className="shrink-0 space-y-2 p-3" aria-label="Scan OUTPUT">
    <div className="flex items-center gap-2"><h2 className="text-sm font-semibold">Scan OUTPUT</h2><Badge variant="outline">Contoh · Demo</Badge></div>
    {!matchesBatch ? <p className="text-xs text-muted-foreground">Tidak ada scan demo untuk kode produksi ini.</p> : <>
        <p className="text-xs text-muted-foreground">{qrPrototypeOrder.product} · {qrPrototypeOrder.variant}</p>
        <Table className="text-xs"><TableHeader><TableRow><TableHead className="h-8">Jam (WIB)</TableHead><TableHead className="h-8">Serial produk</TableHead><TableHead className="h-8">Penjahit asal</TableHead><TableHead className="h-8">Output</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map(row => <TableRow key={row.serial}><TableCell className="py-1.5">{scanTime.format(row.savedAt).replace('.', ':')}</TableCell><TableCell className="py-1.5">{row.serial}</TableCell><TableCell className="py-1.5">{qrPrototypeTailors[row.tailorId].name} · {row.tailorId}</TableCell><TableCell className="py-1.5">{qrPrototypeStageLabels[stage]}</TableCell></TableRow>)}
            {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">Belum ada scan tersimpan.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </>}
  </Card>;
}
