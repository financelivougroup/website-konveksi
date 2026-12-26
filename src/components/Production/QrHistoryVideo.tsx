import { useEffect, useState } from 'react';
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

export function QrHistoryVideo({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="link" size="sm" aria-label="Putar video bukti">Video</Button>
    </DialogTrigger>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>Video bukti</DialogTitle>
      {open && <Player id={id} />}
    </DialogContent>
  </Dialog>;
}
