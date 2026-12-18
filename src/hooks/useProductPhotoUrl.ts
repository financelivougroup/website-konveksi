import { useEffect, useState } from 'react';
import { productPhotoUrl } from '@/services/productPhotos';
import { isLocalProductionMedia, loadLocalProductionMedia } from '@/services/localProductionMedia';

export function useProductPhotoUrl(path?: string | null): string | null {
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path || !isLocalProductionMedia(path)) return;
    let active = true;
    let objectUrl: string | undefined;
    void loadLocalProductionMedia(path).then(url => {
      if (!active) return URL.revokeObjectURL(url);
      objectUrl = url;
      setPreview({ path, url });
    }).catch(() => { if (active) setPreview(null); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path]);
  if (!isLocalProductionMedia(path)) return productPhotoUrl(path);
  return preview && preview.path === path ? preview.url : null;
}
