import { z } from 'zod';

const coordinate = z.number().int().min(0).max(10000);
const stroke = z.object({
  tool: z.enum(['pen', 'eraser']),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  points: z.array(z.tuple([coordinate, coordinate])).min(1),
});
export type Stroke = z.infer<typeof stroke>;
export const photoSchema = z.object({ id: z.string().uuid(), name: z.string(), drawing: z.array(stroke) });
export type Photo = z.infer<typeof photoSchema> & { dataUrl?: string };
export const productSchema = z.object({
  id: z.number().int(),
  brand: z.string(),
  clientId: z.number().int(),
  product: z.string(),
  kodeProduk: z.string().nullable(),
  sampleCode: z.string(),
  pic: z.string().nullable(),
  createdAt: z.string(),
  mediaCount: z.number().int(),
  revision: z.number().int(),
  coverId: z.string().uuid().nullable(),
  /** Nama brand pemilik bila desain ini pinjaman (sample bersama Livou dan Cassca). */
  sharedFrom: z.string().nullish(),
});
export type Design = z.infer<typeof productSchema>;
export const maxPhotos = 8;
export const mediaTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
];
export const maxMediaBytes = 20 * 1024 * 1024;
export const invalidCode = 'Gunakan kode seperti AD_LVU-09 atau SMPL_LVU-09.';
export function validCode(code: string) {
  return /^(AD|SMPL)_[A-Z0-9]+-(0[1-9]|[1-9][0-9]{0,6})$/.test(code.trim().toUpperCase());
}
export function checkFiles(files: Pick<File, 'type' | 'size'>[], count: number) {
  if (files.length + count > maxPhotos) throw new Error('Maksimal 8 media per desain.');
  for (const file of files) {
    if (!file.size || !mediaTypes.includes(file.type))
      throw new Error('Pilih file JPG, PNG, WebP, MP4, WebM atau MOV yang valid.');
    if (file.size > maxMediaBytes) throw new Error('Maksimum 20 MB per file.');
  }
}
export function mediaPayload(photos: Photo[]) {
  checkFiles([], photos.length);
  return photos.map(({ id, name, drawing, dataUrl }) => {
    if (dataUrl) {
      const start = dataUrl.indexOf(',') + 1;
      const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
      if ((dataUrl.length - start) * 0.75 - padding > maxMediaBytes)
        throw new Error('Maksimum 20 MB per file.');
      if (dataUrl.startsWith('data:video/')) drawing = [];
    }
    if (JSON.stringify(drawing).length > 400000)
      throw new Error('Terlalu banyak coretan pada satu foto. Gunakan Undo.');
    return { id, name, drawing, ...(dataUrl ? { dataUrl } : {}) };
  });
}
export function matchesDesign(row: Design, search: string, brand: string, pic: string) {
  return (
    (!brand || row.brand === brand) &&
    (!pic || row.pic === pic) &&
    [row.brand, row.product, row.kodeProduk, row.sampleCode, row.pic].some((value) =>
      value?.toLowerCase().includes(search.trim().toLowerCase()),
    )
  );
}
