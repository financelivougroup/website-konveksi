import { supabase } from '@/lib/supabase';
import { randomUuid } from '@/lib/utils';

export function localProductionMediaEnabled(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_DEV_LOCAL_AUTH_PROXY === 'true';
}
export function isLocalProductionMedia(path?: string | null): boolean {
  return !!path && /\/local-[a-f0-9-]{32,36}\.(jpe?g|png|webp)$/i.test(path);
}

// Limit both the RPC body and decode footprint; re-encode phone photos without EXIF.
async function photoBytes(file: File): Promise<string> {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('Pilih foto maksimal 20 MB.');
  const image = await createImageBitmap(file).catch(() => { throw new Error('Foto tidak terbaca. Pilih JPG, PNG atau WebP.'); });
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Foto tidak dapat diproses.');
    for (const max of [1920, 1440, 1024, 768]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
      if (data && data.length <= 1200000) return data;
    }
    throw new Error('Ukuran foto terlalu besar.');
  } finally { image.close(); }
}

async function transfer(path: string, data: string | null, token?: string): Promise<string> {
  if (!localProductionMediaEnabled() || !isLocalProductionMedia(path)) throw new Error('Lokasi foto tidak valid.');
  const result = await supabase.rpc('production_local_photo', { p_path: path, p_token: token ?? null, p_data: data });
  if (result.error || typeof result.data !== 'string') {
    if (result.error?.message === 'STAGE_CHANGED') throw new Error('Tahap order sudah berubah. Muat ulang order.');
    throw new Error(data ? 'Unggah foto gagal. Periksa akses order dan coba lagi.' : 'Foto tidak dapat dimuat.');
  }
  return result.data;
}
export async function uploadLocalProductionMedia(path: string, file: File, token?: string): Promise<void> {
  const data = await photoBytes(file);
  if (await transfer(path, data, token) !== path) throw new Error('Foto belum tersimpan.');
}
export async function loadLocalProductionMedia(path: string, token?: string): Promise<string> {
  const data = await transfer(path, null, token);
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  const type = bytes[0] === 137 ? 'image/png' : bytes[0] === 82 ? 'image/webp' : 'image/jpeg';
  return URL.createObjectURL(new Blob([bytes], { type }));
}
export async function saveLocalPhoto(originalPath: string, file: File) {
  const filePath = originalPath.slice(0, originalPath.lastIndexOf('/') + 1) + `local-${randomUuid()}.jpg`;
  try {
    await uploadLocalProductionMedia(filePath, file);
    return { filePath, error: null };
  } catch (e) {
    return { filePath, error: e instanceof Error ? e : new Error('Unggah foto gagal.') };
  }
}
