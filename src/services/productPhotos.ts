import { localProductionMediaEnabled, saveLocalPhoto } from '@/services/localProductionMedia';
import { productPhotoPath, variationPhotoPath } from '@/lib/orderEntry';
import { publicUrlFor, removeFromR2, uploadToR2 } from '@/services/r2Storage';

/**
 * Foto produk kini disimpan di Cloudflare R2 (satu bucket, awalan
 * `product-photos/`), bukan lagi di Supabase Storage. Path relatif yang
 * disimpan di database TIDAK berubah — awalan ditambahkan oleh lapisan R2.
 */

/**
 * URL publik untuk path objek foto produk.
 *
 * Mengembalikan null bila path kosong atau basis R2 belum dikonfigurasi, jadi
 * pemanggil cukup mengecek truthy sebelum merender <img>. Sinkron dan tanpa
 * permintaan jaringan — sama seperti sebelumnya, hanya sumber URL yang berganti.
 */
export function productPhotoUrl(path: string | null | undefined): string | null {
  return publicUrlFor('product-photos', path);
}

export interface UploadProductPhotoInput {
  orderId: string;
  file: File;
}

export interface UploadProductPhotoResult {
  filePath: string;
  error: Error | null;
}

/**
 * Unggah satu foto produk ke R2.
 * Mengembalikan path (bukan URL) — path itulah yang disimpan di kolom
 * production_orders.product_photo_path.
 */
export async function uploadProductPhoto(
  input: UploadProductPhotoInput,
): Promise<UploadProductPhotoResult> {
  const filePath = productPhotoPath(input.orderId, input.file.name, Date.now());
  if (localProductionMediaEnabled()) return saveLocalPhoto(filePath, input.file);
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file: input.file });
  if (error) return { filePath, error };
  return { filePath, error: null };
}

/**
 * Unggah bukti marker ke R2 (bucket foto produksi, prefix `marker/`).
 * Mengembalikan path yang disimpan di readiness.marker.evidenceRef.
 */
export async function uploadMarkerProof(orderId: string, file: File): Promise<UploadProductPhotoResult> {
  const filePath = `marker/${orderId}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
  if (localProductionMediaEnabled()) return saveLocalPhoto(filePath, file);
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file });
  return { filePath, error };
}

/**
 * Unggah foto sisa kain per warna ke R2 (bucket foto produksi, prefix
 * `marker-remnants/<orderId>/`). Path inilah yang disimpan di
 * `marker_remnants.rows[].photoPath`, bukan URL.
 */
export async function uploadMarkerRemnantPhoto(
  orderId: string,
  color: string,
  file: File,
): Promise<UploadProductPhotoResult> {
  const safeColor = color.trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'warna';
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const filePath = `marker-remnants/${orderId.trim()}/${safeColor}-${Date.now()}-${safeName}`;
  if (localProductionMediaEnabled()) return saveLocalPhoto(filePath, file);
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file });
  return { filePath, error };
}

/** Tiga foto stage Prepare, sesuai urutan blok di sheet. */
export type MarkerGelarPhotoKind = 'marker' | 'onFabric' | 'cutResult';

/**
 * Unggah satu foto Prepare (marker / marker di atas kain / selesai potong)
 * ke R2 dengan prefix `marker/<orderId>/`.
 *
 * Ketiga jenis memakai folder order yang sama supaya satu order mudah
 * ditelusuri; nama file diawali jenisnya agar tidak saling menimpa walau
 * diunggah pada detik yang sama. Path inilah yang dikirim ke
 * `production_marker_gelar_save` (`photos.marker|onFabric|cutResult`).
 */
export async function uploadMarkerGelarPhoto(
  orderId: string,
  kind: MarkerGelarPhotoKind,
  file: File,
): Promise<UploadProductPhotoResult> {
  const id = orderId.trim();
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const filePath = `marker/${id}/${kind}-${Date.now()}-${safeName}`;
  if (localProductionMediaEnabled()) return saveLocalPhoto(filePath, file);
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file });
  return { filePath, error };
}

/**
 * Unggah satu foto aksesoris untuk tabel BOM Prepare ke R2.
 *
 * Path memuat `materialId` supaya dua aksesoris dalam order yang sama tidak
 * saling menimpa walau nama filenya sama. Path inilah yang dikirim ke
 * `production_accessory_photos_save` (`photos[materialId]`), bukan URL.
 */
export async function uploadAccessoryPhoto(
  orderId: string,
  materialId: string,
  file: File,
): Promise<UploadProductPhotoResult> {
  const id = orderId.trim();
  const safeMaterial = materialId.trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'material';
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const filePath = `accessory-photos/${id}/${safeMaterial}-${Date.now()}-${safeName}`;
  if (localProductionMediaEnabled()) return saveLocalPhoto(filePath, file);
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file });
  return { filePath, error };
}

export interface UploadVariationPhotoInput {
  orderId: string;
  variationId: string;
  file: File;
}

/**
 * Unggah satu foto variasi ke R2.
 *
 * Path-nya memuat id variasi supaya dua variasi dalam order yang sama tidak
 * saling menimpa walau nama filenya sama.
 */
export async function uploadVariationPhoto(
  input: UploadVariationPhotoInput,
): Promise<UploadProductPhotoResult> {
  const filePath = variationPhotoPath(
    input.orderId,
    input.variationId,
    input.file.name,
    Date.now(),
  );
  const { error } = await uploadToR2({ logicalBucket: 'product-photos', path: filePath, file: input.file });
  if (error) return { filePath, error };
  return { filePath, error: null };
}

/**
 * Hapus objek foto dari R2. Best-effort: kegagalan di sini tidak
 * boleh membatalkan penyimpanan order, cukup dibiarkan — kolom sudah
 * dinul-kan lebih dulu oleh clearProductPhoto.
 */
export async function removeProductPhotoByPath(
  path: string | null | undefined,
): Promise<{ error: Error | null }> {
  if (!path) return { error: null };
  return removeFromR2('product-photos', [path]);
}

/**
 * Hapus banyak objek foto sekaligus.
 *
 * Dipakai saat order dihapus permanen: baris database sudah lenyap, jadi
 * pemanggil memperlakukan kegagalan di sini sebagai sampah Storage yang
 * tersisa — bukan kegagalan penghapusan.
 */
export async function removeProductPhotoByPaths(
  paths: string[],
): Promise<{ error: Error | null }> {
  return removeFromR2('product-photos', paths);
}