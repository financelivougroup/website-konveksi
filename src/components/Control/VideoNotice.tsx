import { useEffect, useRef, useState } from 'react';
import { Loader2, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/dateFormat';
import { notify } from '@/lib/notify';
import {
  publicationFailureMessage, publishUnpublishedVideos, readUnpublishedVideos, type UnpublishedVideo,
} from '@/services/qrPublishAlert';

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' });
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

function finishedAt(timestamp: string) {
  const date = new Date(timestamp);
  return `${formatDate(day.format(date))} ${time.format(date)}`;
}

export function VideoNotice() {
  const { profile } = useAuth();
  return profile.role === 'owner' ? <OwnerVideoNotice key={profile.id} /> : null;
}

function OwnerVideoNotice() {
  const [rows, setRows] = useState<UnpublishedVideo[]>([]);
  const [messages, setMessages] = useState(new Map<string, string>());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef({ revision: 0, publishing: false });

  useEffect(() => {
    const current = operation.current;
    const refresh = async () => {
      if (document.hidden || current.publishing) return;
      const request = ++current.revision;
      // A failed refresh keeps the last known list, so a network blip never clears the alert.
      const next = await readUnpublishedVideos().catch(() => null);
      if (!next || request !== current.revision) return;
      setRows(next);
      if (!next.length) setOpen(false);
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current.revision++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  async function publish() {
    const current = operation.current;
    if (current.publishing) return;
    current.publishing = true;
    const request = ++current.revision;
    setBusy(true);
    try {
      // Even a lost reply may have committed. Only a fresh read can clear the notice.
      const receipt = await publishUnpublishedVideos().catch(() => null);
      if (request !== current.revision) return;
      const next = await readUnpublishedVideos();
      if (request !== current.revision) return;
      setRows(next);
      if (!next.length) {
        setOpen(false);
        notify.success('Semua video sudah tampil ke customer.');
      }
      const reasons = new Map(receipt?.failed.map(item => [item.reservationId, item.reason]));
      const attempted = new Set(rows.map(row => row.reservationId));
      const failures = new Map<string, string>();
      for (const { reservationId } of next) {
        const reason = reasons.get(reservationId);
        if (reason || attempted.has(reservationId)) {
          failures.set(reservationId, publicationFailureMessage(reason ?? 'ERROR'));
        }
      }
      setMessages(failures);
    } catch (error) {
      if (request === current.revision) notify.error(error, 'Daftar video gagal dimuat. Coba lagi.');
    } finally {
      current.publishing = false;
      if (request === current.revision) setBusy(false);
    }
  }

  if (!rows.length) return null;
  const label = `${rows.length} video belum tampil ke customer`;
  return <>
    <div className="flex justify-center pb-2" aria-live="polite">
      <Button type="button" variant="ghost" size="icon" className="relative" title={label} aria-label={label} onClick={() => setOpen(true)}>
        <VideoOff className="size-5" />
        <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-destructive px-1 text-[11px] leading-4 text-destructive-foreground">{rows.length}</span>
      </Button>
    </div>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent aria-describedby={undefined} showCloseButton={!busy} className="flex max-h-[90dvh] flex-col p-3 sm:max-w-3xl sm:p-5">
        <DialogHeader className="text-left"><DialogTitle>Video belum tampil ke customer</DialogTitle></DialogHeader>
        <div className="production-order-tables flex min-h-0 flex-col overflow-hidden rounded-lg">
          <Table className="table-fixed [overflow-wrap:anywhere] max-sm:[&_td]:!px-1 [&_th]:!whitespace-normal max-sm:[&_th]:!px-1">
            <TableHeader className="sticky top-0">
              <TableRow>
                <TableHead>Produk</TableHead>
                <TableHead className="w-[21%] sm:w-[19%]">Warna / Ukuran</TableHead>
                <TableHead className="w-[27%] sm:w-[32%]">Kode Produksi</TableHead>
                <TableHead className="w-[26%] sm:w-[23%]">Selesai Finishing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(row => <TableRow key={row.reservationId}>
                <TableCell>
                  {row.product} #{row.serial}
                  {messages.has(row.reservationId) && <div className="text-destructive">{messages.get(row.reservationId)}</div>}
                </TableCell>
                <TableCell>{row.color || '—'} / {row.size || '—'}</TableCell>
                <TableCell className="tabular-nums">
                  {row.orderCode ? row.orderCode.split('/').map((part, index) => (
                    <span key={index}>{index > 0 && <>/<wbr /></>}{part}</span>
                  )) : '—'}
                </TableCell>
                <TableCell className="tabular-nums">{finishedAt(row.finishedAt)}</TableCell>
              </TableRow>)}
            </TableBody>
          </Table>
        </div>
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={publish}>
            {busy && <Loader2 className="size-4 animate-spin" />}Tampilkan ke customer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
