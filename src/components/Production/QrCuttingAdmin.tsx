import { useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { qrLabels } from '@/services/qrLabelAdmin';
import type { QrBatch, QrProductLabel } from '@/services/qrLabels';
import { QrPrintButton, QrPrintableLabel, type PrintableQrLabel } from './QrPrintableLabel';
import './qrAdminLight.css';

const PAGE_SIZE = 12;
function printable(batch: QrBatch, piece: QrProductLabel): PrintableQrLabel {
  return { title: [batch.product, [piece.color, piece.size].filter(Boolean).join(' '), `${piece.serialNo}/${batch.quantity}`].filter(Boolean).join(' • '), code: piece.serial, token: piece.token, kind: 'product' };
}

export default function QrCuttingAdmin({ orderId, currentCutting = false }: { orderId?: string; currentCutting?: boolean }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [batch, setBatch] = useState<QrBatch | null>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const active = useRef(false);

  function report(error: unknown) {
    const code = error instanceof Error ? error.message : 'QR_UNKNOWN_ERROR';
    setError(code === 'QR_CUTTING_CHANGED' ? 'Actual Cutting berubah sejak label diterbitkan. Cetak dihentikan; periksa data Cutting. (QR_CUTTING_CHANGED)' : `Label QR tidak tersedia: ${code}`);
    setBatch(null);
    setVerified(false);
  }

  async function load(issue: boolean) {
    if (!orderId || active.current || (issue && (!currentCutting || !verified || batch))) return;
    active.current = true;
    setWorking(true);
    setError('');
    setVerified(false);
    try {
      setBatch(await (issue ? qrLabels.issueBatch(orderId) : qrLabels.readBatch(orderId)));
      setPage(0);
      setVerified(true);
    } catch (error) { report(error); }
    finally { active.current = false; setWorking(false); }
  }

  return <div data-qr-admin-light className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 text-foreground" aria-label="Label produk per batch">
    <Dialog open={open} onOpenChange={next => {
      if (active.current) return;
      setOpen(next);
      if (next) void load(false);
    }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline"><QrCode aria-hidden="true" />Label produk per batch</Button></DialogTrigger>
      <DialogContent data-qr-admin-light className="max-h-[86dvh] overflow-y-auto p-4 text-foreground sm:max-w-5xl" data-qr-batch-preview>
        <DialogHeader><DialogTitle>Label produk per batch</DialogTitle><DialogDescription>Label QR internal dari Actual Cutting yang telah tersimpan dan dikunci.</DialogDescription></DialogHeader>
        {!orderId && <Card className="space-y-2 p-4">
          <p role="status" className="text-sm">Penerbitan dan cetak label produk belum tersedia.</p>
          <Button size="sm" disabled>Terbitkan label produk</Button>
        </Card>}
        {working && <p role="status" className="text-xs text-muted-foreground">{batch ? 'Memuat label…' : 'Memeriksa label batch…'}</p>}
        {error && <div className="space-y-2"><p role="alert" className="text-xs text-destructive">{error}</p><Button size="sm" variant="outline" onClick={() => void load(false)}>Muat ulang label</Button></div>}
        {!working && verified && !batch && <Card className="space-y-2 p-4">
          <p className="text-sm">Belum ada label terbit.</p>
          {currentCutting ? <Button size="sm" onClick={() => void load(true)}>Terbitkan label produk</Button> : <p className="text-xs text-muted-foreground">Penerbitan pertama hanya tersedia saat order berada di Cutting.</p>}
        </Card>}
        {orderId && verified && batch && <>
          <Card className="space-y-2 p-4 pr-10">
            <h2 className="break-words text-base font-semibold">{batch.batchCode}</h2>
            <p className="break-words text-xs font-medium">{batch.quantity} label: {batch.labels[0].serial} sampai {batch.labels.at(-1)?.serial}</p>
            <p className="text-xs text-muted-foreground">Label dibuat {new Date(batch.issuedAt).toLocaleString('id-ID')}</p>
            <QrPrintButton onError={report} prepare={async () => {
              // Re-check the cutting manifest and all cursor pages on every reprint.
              const latest = await qrLabels.readBatch(orderId);
              if (!latest || latest.issuedAt !== batch.issuedAt || latest.quantity !== batch.quantity
                || latest.batchCode !== batch.batchCode || latest.labels.some((item, index) => item.token !== batch.labels[index].token)) {
                throw new Error('QR_BATCH_CHANGED');
              }
              return latest.labels.map(piece => printable(latest, piece));
            }}>Cetak semua label (PDF)</QrPrintButton>
          </Card>
          <div className="flex flex-wrap items-center gap-2">
            <p aria-live="polite" className="mr-1 text-xs text-muted-foreground">Pratinjau {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, batch.quantity)} dari {batch.quantity}</p>
            <Button variant="outline" size="sm" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
            <Button variant="outline" size="sm" type="button" disabled={(page + 1) * PAGE_SIZE >= batch.quantity} onClick={() => setPage(page + 1)}>Berikutnya</Button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Pratinjau label produk">
            {batch.labels.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(piece => <QrPrintableLabel key={piece.serial} item={printable(batch, piece)} />)}
          </div>
        </>}
      </DialogContent>
    </Dialog>
    <span className="text-xs text-muted-foreground">QR internal · tautan pelanggan belum tersedia</span>
  </div>;
}
