import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import type { HistoryPublication } from '@/services/qrCustomerPublish';
import { getHistoryPublication, publishQrCustomerPublication } from '@/services/qrCustomerPublishClient';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { loadHistoryVideo } from '@/services/qrHistoryVideo';

function Player({ id }: { id: string }) {
  const [source, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 75_000);
    let url: string | undefined;
    let disposed = false;
    loadHistoryVideo(id, controller.signal).then(blob => {
      if (disposed) return;
      url = URL.createObjectURL(blob);
      setSource(url);
    }).catch(() => {
      if (!disposed) setFailed(true);
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  if (failed) return <p role="alert">Video tidak tersedia atau Anda tidak memiliki akses.</p>;
  if (!source) return <p role="status">Memuat video…</p>;
  return <video aria-label="Video bukti" className="max-h-[75dvh] w-full bg-black object-contain" src={source}
    controls playsInline autoPlay onError={() => setFailed(true)} />;
}

const publicationLabels = {
  pending: 'Belum terbit', published: 'Sudah terbit', revoked: 'Dicabut', expired: 'Video kedaluwarsa',
};

function CustomerPublication({ id }: { id: string }) {
  const [piece, setPiece] = useState<HistoryPublication | null>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  useEffect(() => {
    let disposed = false;
    getHistoryPublication(id).then(result => { if (!disposed) setPiece(result); });
    return () => { disposed = true; };
  }, [id]);

  async function publish() {
    if (!confirm || piece?.status !== 'pending' || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setConfirm(false);
    const result = await publishQrCustomerPublication(piece.productToken);
    const current = await getHistoryPublication(id);
    setPiece(current);
    if (current?.status === 'pending') {
      setError(result.status === 'published' ? 'Penerbitan belum terkonfirmasi.' : result.message);
    }
    setBusy(false);
    submitting.current = false;
  }

  if (piece === undefined) return <p role="status">Memeriksa status customer…</p>;
  if (!piece) return <p role="alert">Status penerbitan tidak tersedia.</p>;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span role="status">Pcs #{piece.serial} · {busy ? 'Menerbitkan halaman produk…' : publicationLabels[piece.status]}</span>
    {piece.status === 'pending' && !busy && (confirm
      ? <div role="group" aria-label="Konfirmasi penerbitan" className="flex gap-2">
          <Button type="button" size="sm" onClick={() => void publish()}>Terbitkan ke customer</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>Batal</Button>
        </div>
      : <Button type="button" size="sm" variant="outline" onClick={() => { setError(''); setConfirm(true); }}>Terbitkan untuk customer</Button>)}
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function QrHistoryVideo({ id, finishing }: { id: string; finishing: boolean }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="link" size="sm" aria-label="Putar video bukti">Video</Button>
    </DialogTrigger>
    <DialogContent aria-describedby={undefined} className="max-h-[95dvh] overflow-y-auto">
      <DialogTitle>Video bukti</DialogTitle>
      {open && <Player id={id} />}
      {open && finishing && profile.role === 'owner' && <CustomerPublication key={`${profile.id}:${id}`} id={id} />}
    </DialogContent>
  </Dialog>;
}
