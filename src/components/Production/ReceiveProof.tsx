import { Dialog, DialogContent, DialogTrigger, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useEffect, useState } from 'react';
import { receiveProofUrl } from '@/services/receiveForm';

export function ReceiveProof({ path }: { path: string }) {
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    void receiveProofUrl(path).then(url => {
      if (!active) return URL.revokeObjectURL(url);
      objectUrl = url;
      setPreview({ path, url });
    }).catch(() => { if (active) setPreview(null); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  const url = preview?.path === path ? preview.url : null;
  return url ? <Dialog>
    <DialogTrigger asChild><Button type="button" variant="link" className="h-8 px-2 text-xs pointer-coarse:h-10">Lihat</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] sm:max-w-3xl" aria-describedby={undefined}>
      <DialogTitle>Bukti penerimaan</DialogTitle>
      <img src={url} alt="Bukti penerimaan material" className="max-h-[75dvh] w-full object-contain" />
    </DialogContent>
  </Dialog> : <span className="text-muted-foreground">Foto belum tersedia</span>;
}
