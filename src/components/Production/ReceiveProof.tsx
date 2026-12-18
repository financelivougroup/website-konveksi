import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { isLocalProductionMedia } from '@/services/localProductionMedia';
import { receiveProofUrl } from '@/services/receiveForm';

export function ReceiveProof({ path }: { path: string }) {
  const local = isLocalProductionMedia(path);
  const preview = useProductPhotoUrl(local ? path : null);
  const url = local ? preview : receiveProofUrl(path);
  return url ? <a href={url} target="_blank" rel="noreferrer" className="ml-2 text-[12px] text-blue-600 underline">Lihat</a>
    : <span className="text-muted-foreground">Foto belum tersedia</span>;
}
