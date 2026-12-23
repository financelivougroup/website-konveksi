import { MAX_PHOTO_BYTES, MAX_PHOTOS, fileKey, jpegBytes } from './model';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const DIMENSIONS = [1600, 1200, 900, 700, 520];
const QUALITIES = [0.86, 0.76, 0.66, 0.56];

/**
 * Re-encode a local photo as JPEG until the decoded bytes fit the 350 KiB
 * database limit. Phone photos are usually far larger than the stored proof.
 */
export async function compressPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(`Foto tidak valid: ${file.name}`);
  if (!file.size || file.size > MAX_UPLOAD_BYTES) throw new Error('Ukuran foto maksimal 20 MB.');
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    throw new Error('Foto tidak dapat diproses di perangkat ini.');
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(`Foto tidak terbaca: ${file.name}`);
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Foto tidak dapat diproses.');
    for (const max of DIMENSIONS) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const url = canvas.toDataURL('image/jpeg', quality);
        const bytes = jpegBytes(url);
        if (bytes != null && bytes <= MAX_PHOTO_BYTES) return url;
      }
    }
    throw new Error(`Foto terlalu besar: ${file.name}`);
  } finally {
    image.close();
  }
}

/**
 * Append distinct local photos, preserving order and never exceeding six.
 * Files are compared by identity before compression and by output after it,
 * so picking the same photo twice does not create a duplicate proof.
 */
export async function appendPhotos(current: readonly string[], files: readonly File[]): Promise<string[]> {
  const seen = new Set(current);
  const next = [...current];
  const keys = new Set<string>();
  for (const file of files) {
    if (!file.type.startsWith('image/')) throw new Error(`Foto tidak valid: ${file.name}`);
    const key = fileKey(file);
    if (keys.has(key)) continue;
    keys.add(key);
    const url = await compressPhoto(file);
    if (seen.has(url)) continue;
    if (next.length >= MAX_PHOTOS) throw new Error('Maksimal 6 foto hasil jahitan.');
    seen.add(url);
    next.push(url);
  }
  return next;
}
