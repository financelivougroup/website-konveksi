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
  return url ? <a href={url} target="_blank" rel="noreferrer" className="ml-2 text-[12px] text-blue-600 underline">Lihat</a>
    : <span className="text-muted-foreground">Foto belum tersedia</span>;
}
