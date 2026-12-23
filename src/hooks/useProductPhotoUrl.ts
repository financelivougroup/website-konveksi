import { useEffect, useState } from 'react';
import { productPhotoUrl } from '@/services/productPhotos';
import { isSamplingMediaPath, isSamplingRequestMediaPath } from '@/lib/r2';
import { resolveSamplingMediaUrl } from '@/services/samplingMedia';
import { samplingRequestMediaUrl } from '@/services/samplingRequestMedia';
import { isLocalProductionMedia, loadLocalProductionMedia } from '@/services/localProductionMedia';

export function useProductPhotoUrl(path?: string | null): string | null {
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    if (isSamplingMediaPath(path)) {
      void resolveSamplingMediaUrl(path).then(url => {
        if (active && url) setPreview({ path, url });
      }).catch(() => { if (active) setPreview(null); });
      return () => { active = false; };
    }
    if (!isLocalProductionMedia(path)) return;
    let objectUrl: string | undefined;
    void loadLocalProductionMedia(path).then(url => {
      if (!active) return URL.revokeObjectURL(url);
      objectUrl = url;
      setPreview({ path, url });
    }).catch(() => { if (active) setPreview(null); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path]);
  if (path && isSamplingRequestMediaPath(path)) return samplingRequestMediaUrl(path);
  if (!path || (!isSamplingMediaPath(path) && !isLocalProductionMedia(path))) return productPhotoUrl(path);
  return preview && preview.path === path ? preview.url : null;
}
