import { useEffect, useState, type ReactNode } from 'react';
import type { Design } from '@/lib/designRegister';
import { listPhotos, loadPhoto } from '@/services/designRegister';

async function firstImage(id: number) {
  for (const photo of await listPhotos(id)) {
    try {
      const url = await loadPhoto(photo.id);
      if (url.startsWith('data:image/')) return url;
    } catch { /* A deleted cover should not hide the remaining images. */ }
  }
  return null;
}

// Share simultaneous reads for duplicate cards without retaining large data URLs after unmount.
const loading = new Map<string, Promise<string | null>>();

export function SamplingDesignImage({ design, alt, className, children }: {
  design?: Design; alt: string; className: string; children: ReactNode;
}) {
  const id = design?.id;
  const key = `${design?.clientId}:${id}:${design?.revision}:${design?.coverId}`;
  const [image, setImage] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (id == null || design?.mediaCount === 0) return;
    let active = true;
    const pending = loading.get(key) ?? firstImage(id).catch(() => null).finally(() => loading.delete(key));
    loading.set(key, pending);
    void pending.then(url => { if (active && url) setImage({ key, url }); });
    return () => { active = false; };
  }, [id, key, design?.mediaCount]);
  return image?.key === key
    ? <img src={image.url} alt={alt} className={className} onError={() => setImage(null)} />
    : children;
}
