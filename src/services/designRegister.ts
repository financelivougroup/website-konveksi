import { supabase } from '@/lib/supabase';
import {
  invalidCode,
  validCode,
  mediaTypes,
  productSchema,
  photoSchema,
  mediaPayload,
  type Design,
  type Photo,
} from '@/lib/designRegister';

async function rpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const messages = {
      STALE_REVISION: 'Data sudah berubah. Tutup dan muat ulang sebelum mengedit lagi.',
      INVALID_CODE: invalidCode,
      UNKNOWN_BRAND: 'Brand pada kode sample design tidak ditemukan.',
      DUPLICATE_DESIGN: 'Nama atau kode desain sudah terdaftar untuk brand ini.',
      INVALID_FILE: 'Media tidak valid. Periksa format dan ukuran file.',
      INVALID_INPUT: 'Periksa kembali data desain dan media.',
    };
    const match = Object.entries(messages).find(([code]) => error.message.includes(code));
    throw new Error(match?.[1] ?? 'Gagal memproses desain. Coba lagi.');
  }
  return data;
}
export async function listDesigns() {
  return productSchema.array().parse(await rpc('design_register_list'));
}
export async function listPhotos(productId: number) {
  return photoSchema.array().parse(await rpc('design_media_list', { p_product_id: productId }));
}
export async function loadPhoto(id: string) {
  const url = await rpc('design_media_content', { p_id: id });
  if (typeof url !== 'string' || !mediaTypes.some((type) => url.startsWith(`data:${type};base64,`)))
    throw new Error('Media tidak valid.');
  return url;
}

async function prepareMedia(photos: Photo[]) {
  const payload = [];
  const chunkSize = 480000;
  for (const item of mediaPayload(photos)) {
    const { dataUrl, ...meta } = item;
    if (!dataUrl || dataUrl.length <= 500000) {
      payload.push(item);
      continue;
    }
    const chunkCount = Math.ceil(dataUrl.length / chunkSize);
    for (let index = 0; index < chunkCount; index++) {
      const saved = await rpc('design_media_chunk', {
        p_id: item.id,
        p_index: index,
        p_content: dataUrl.slice(index * chunkSize, (index + 1) * chunkSize),
      });
      if (saved !== true) throw new Error('Unggahan belum terkonfirmasi. Coba lagi.');
    }
    payload.push({ ...meta, chunkCount });
  }
  return payload;
}

export async function createDesign(requestId: string, product: string, code: string, photos: Photo[]) {
  if (!product.trim() || product.trim().length > 180) throw new Error('Periksa nama desain.');
  if (!validCode(code)) throw new Error(invalidCode);
  const id = await rpc('design_register_create', {
    p_request_id: requestId,
    p_product: product.trim(),
    p_code: code.trim().toUpperCase(),
    p_media: await prepareMedia(photos),
  });
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || !id)
    throw new Error('Penyimpanan belum terkonfirmasi. Coba lagi.');
  return id;
}

export async function saveDesign(row: Design, pic: string, photos: Photo[]) {
  const saved = await rpc('design_register_save', {
    p_product_id: row.id,
    p_revision: row.revision,
    p_pic: pic.trim() || null,
    p_media: await prepareMedia(photos),
  });
  if (saved !== true) throw new Error('Penyimpanan belum terkonfirmasi.');
}
