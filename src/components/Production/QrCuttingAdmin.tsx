import { useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { qrLabels } from '@/services/qrLabelAdmin';
import { productLabelBottomText, qrBatchErrorMessage, type QrBatch, type QrProductLabel } from '@/services/qrLabels';
import { QrPrintButton, QrPrintableLabel, type PrintableQrLabel } from './QrPrintableLabel';
import { publicScanUrl } from '@/services/qrLabelGraphic';
import { sendZebra } from '@/services/zebraProduct';
import './qrAdminLight.css';

const PAGE_SIZE = 12;
function printable(batch: QrBatch, piece: QrProductLabel): PrintableQrLabel {
  // No printed title on product labels (user redesign); bottom = product/color/size. Token stays in the QR payload.
  return { bottom: productLabelBottomText(batch.product, piece.color, piece.size), code: piece.serial, token: piece.token, kind: 'product' };
}

export default function QrCuttingAdmin({ orderId, currentCutting = false }: { orderId?: string; currentCutting?: boolean }) {
  // Existing orders already past Cutting (Progress/Completed) must still be
  // able to issue their first batch from this card — the SQL manifest/price
  // gates remain the real safety check. `currentCutting` is kept for the
  // historical call site but no longer blocks first issuance.
  const canIssue = true;
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [batch, setBatch] = useState<QrBatch | null>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const active = useRef(false);
  const [notice, setNotice] = useState('');

  async function prepareLabels() {
    if (!orderId || !verified || !batch) throw new Error('QR_BATCH_CHANGED');
    const latest = await qrLabels.readBatch(orderId);
    if (!latest || latest.issuedAt !== batch.issuedAt || latest.quantity !== batch.quantity
      || latest.labels.length !== batch.labels.length || latest.batchCode !== batch.batchCode
      || latest.labels.some((item, index) => item.token !== batch.labels[index].token)) {
      throw new Error('QR_BATCH_CHANGED');
    }
    return latest.labels.map(piece => printable(latest, piece));
  }

  async function zebra(test: boolean) {
    if (active.current) return;
    active.current = true; setWorking(true); setNotice('');
    try {
      const items = test ? [{ url: `${window.location.origin}/scan/00000000-0000-4000-8000-000000000000`, caption: 'TES | Gena Pants Black M' }]
        : (await prepareLabels().catch(e => { report(e); return []; })).map(item => ({
          url: publicScanUrl(window.location.origin, item.token), caption: item.bottom ?? item.code,
        }));
      if (items.length) setNotice(await sendZebra(items));
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Periksa koneksi Zebra.'); }
    finally { active.current = false; setWorking(false); }
  }

  function report(error: unknown) {
    setError(qrBatchErrorMessage(error));
    setBatch(null);
    setVerified(false);
  }

  async function load(issue: boolean) {
    if (!orderId || active.current || (issue && (!canIssue || !verified || batch))) return;
    active.current = true;
    setBatch(null);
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
      setNotice('');
      setOpen(next);
      if (next) void load(false);
    }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline"><QrCode aria-hidden="true" />Label produk per batch</Button></DialogTrigger>
      <DialogContent data-qr-admin-light className="max-h-[86dvh] overflow-y-auto p-4 text-foreground sm:max-w-5xl" data-qr-batch-preview>
        <DialogHeader><DialogTitle>Label produk per batch</DialogTitle></DialogHeader>
        {!orderId && <Card className="space-y-2 p-4">
          <p role="status" className="text-sm">Penerbitan dan cetak label produk belum tersedia.</p>
          <Button size="sm" disabled>Terbitkan label produk</Button>
        </Card>}
        {working && <p role="status" className="text-xs text-muted-foreground">Memeriksa kesiapan label batch…</p>}
        {error && <div className="space-y-2">
          <p role="alert" className="text-xs text-destructive">{error}</p>
          <Button type="button" size="sm" variant="outline" disabled>Cetak semua label (PDF)</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void load(false)}>Muat ulang label</Button>
        </div>}
        {!working && verified && !batch && <Card className="space-y-2 p-4">
          <p className="text-sm">Belum ada label terbit.{currentCutting && ' Label baru bisa dicetak setelah Submit Cutting dan aktivasi batch di Progress.'}</p>
          {canIssue ? <Button size="sm" onClick={() => void load(true)}>Terbitkan label produk</Button> : <p className="text-xs text-muted-foreground">Penerbitan label belum tersedia untuk order ini.</p>}
        </Card>}
        {orderId && verified && batch && <>
          <Card className="space-y-2 p-4 pr-10">
            <h2 className="break-words text-base font-semibold">{batch.batchCode}</h2>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={working} onClick={() => void zebra(true)}>Tes 1 stiker Zebra</Button>
              <Button size="sm" disabled={working} onClick={() => void zebra(false)}>Cetak Zebra ZPL</Button>
              <QrPrintButton disabled={working} onError={report} prepare={prepareLabels}>Cetak semua label (PDF)</QrPrintButton>
            </div>
            {notice && <p role="status" className="text-xs">{notice}</p>}
          </Card>
          <div className="flex flex-wrap items-center gap-2">
            <p aria-live="polite" className="mr-1 text-xs text-muted-foreground">Batch siap dicetak. Pratinjau {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, batch.quantity)} dari {batch.quantity}</p>
            <Button variant="outline" size="sm" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
            <Button variant="outline" size="sm" type="button" disabled={(page + 1) * PAGE_SIZE >= batch.quantity} onClick={() => setPage(page + 1)}>Berikutnya</Button>
          </div>
          <div className="flex flex-wrap gap-2" aria-label="Pratinjau label produk">
            {batch.labels.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(piece => <QrPrintableLabel key={piece.serial} item={printable(batch, piece)} />)}
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </div>;
}
