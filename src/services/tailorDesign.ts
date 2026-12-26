import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import {
  MAX_PHOTO_BYTES,
  isIsoDate,
  isUuid,
  jpegBytes,
  validateFeedback,
  validateNote,
  validatePhotoList,
  type TailorDesignBundle,
} from '../components/TailorDesign/model';

export type {
  TailorDesignBundle,
  TailorDesignDesign,
  TailorDesignRecord,
  TailorDesignStatus,
  TailorDesignTailor,
} from '../components/TailorDesign/model';

const versionSchema = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((value) => value ?? undefined);

const photoSchema = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

const nullableText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

const tailorDesignBundleSchema = z.object({
  orderDesignKeys: z.record(z.string(), z.array(z.string().min(1))).optional(),
  canReview: z.boolean(),
  tailors: z.array(z.object({ id: z.number().int(), name: z.string() })),
  designs: z.array(
    z.object({
      key: z.string().min(1),
      product: z.string(),
      brand: z.string(),
      photo: photoSchema,
      version: versionSchema,
      orders: z
        .array(z.string())
        .nullish()
        .transform((value) => value ?? []),
    }),
  ),
  records: z.array(
    z.object({
      id: z.string().uuid(),
      tailorId: z.number().int(),
      tailor: z.string(),
      designKey: z.string().min(1),
      product: z.string(),
      brand: z.string(),
      version: versionSchema,
      testDate: z.string().refine(isIsoDate),
      qty: z.number().int(),
      note: z.string(),
      status: z.enum(['pending', 'approved', 'rejected']),
      feedback: z.string(),
      reviewer: nullableText,
      reviewedAt: nullableText,
      photoCount: z.number().int().min(0),
    }),
  ),
});

export interface TailorDesignSubmitInput {
  id: string;
  tailorId: number;
  designKey: string;
  testDate: string;
  qty: number;
  note: string;
  photos: string[];
}

export interface TailorDesignReviewInput {
  id: string;
  status: 'approved' | 'rejected';
  feedback: string;
}

const RPC_MESSAGES: [string, string][] = [
  ['NOT_AUTHORIZED', 'Anda tidak memiliki akses untuk tindakan ini.'],
  ['FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini.'],
  ['STALE', 'Data sudah berubah. Muat ulang daftar.'],
  ['INVALID_FILE', 'Foto tidak valid. Periksa format dan ukuran.'],
  ['INVALID_INPUT', 'Periksa kembali data register design.'],
];

function rpcError(error: { message?: string } | null, fallback: string): Error {
  const message = error?.message ?? '';
  const known = RPC_MESSAGES.find(([code]) => message.includes(code));
  return new Error(known?.[1] ?? fallback);
}

async function rpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw rpcError(error, 'Gagal memproses register design. Coba lagi.');
  return data;
}

export async function listTailorDesigns(): Promise<TailorDesignBundle> {
  const data = await rpc('tailor_design_list');
  const parsed = tailorDesignBundleSchema.safeParse(data);
  if (!parsed.success) throw new Error('Data register design tidak valid.');
  return parsed.data;
}

function validateSubmitInput(input: TailorDesignSubmitInput): TailorDesignSubmitInput {
  if (!isUuid(input.id)) throw new Error('Identitas tes tidak valid.');
  if (!Number.isSafeInteger(input.tailorId) || input.tailorId <= 0) throw new Error('Pilih penjahit.');
  if (typeof input.designKey !== 'string' || !input.designKey.trim()) throw new Error('Pilih desain.');
  if (typeof input.testDate !== 'string' || !isIsoDate(input.testDate)) {
    throw new Error('Tanggal tes tidak valid.');
  }
  if (!Number.isSafeInteger(input.qty) || input.qty < 1) throw new Error('Qty tes minimal 1 pcs.');
  const note = validateNote(input.note);
  const photos = validatePhotoList(input.photos);
  return { ...input, designKey: input.designKey.trim(), note, photos };
}

function assertRpcId(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !isUuid(value)) throw new Error(fallback);
  return value;
}

export async function submitTailorDesign(input: TailorDesignSubmitInput): Promise<string> {
  const payload = validateSubmitInput(input);
  const id = assertRpcId(
    await rpc('tailor_design_submit', { p_input: payload }),
    'Penyimpanan belum terkonfirmasi. Coba lagi.',
  );
  const bundle = await listTailorDesigns();
  const saved = bundle.records.find((record) => record.id === id);
  if (
    !saved ||
    saved.tailorId !== payload.tailorId ||
    saved.designKey !== payload.designKey ||
    saved.testDate !== payload.testDate ||
    saved.qty !== payload.qty ||
    saved.status !== 'pending' ||
    saved.photoCount !== payload.photos.length
  ) {
    throw new Error('Penyimpanan belum terkonfirmasi. Coba lagi.');
  }
  return id;
}

export async function reviewTailorDesign(input: TailorDesignReviewInput): Promise<string> {
  if (!isUuid(input.id)) throw new Error('Identitas tes tidak valid.');
  if (input.status !== 'approved' && input.status !== 'rejected') {
    throw new Error('Status evaluasi tidak valid.');
  }
  const feedback = validateFeedback(input.feedback);
  const id = assertRpcId(
    await rpc('tailor_design_review', { p_input: { id: input.id, status: input.status, feedback } }),
    'Evaluasi belum terkonfirmasi. Coba lagi.',
  );
  const bundle = await listTailorDesigns();
  const saved =
    bundle.records.find((record) => record.id === input.id) ??
    bundle.records.find((record) => record.id === id);
  if (!saved || saved.status !== input.status) {
    throw new Error('Evaluasi belum terkonfirmasi. Coba lagi.');
  }
  return id;
}

export async function listTailorDesignPhotos(id: string): Promise<string[]> {
  if (!isUuid(id)) throw new Error('Identitas tes tidak valid.');
  const data = await rpc('tailor_design_photos', { p_id: id });
  if (!Array.isArray(data)) throw new Error('Foto hasil jahitan tidak dapat dimuat.');
  return data.map((photo) => {
    const bytes = jpegBytes(photo);
    if (bytes == null || bytes > MAX_PHOTO_BYTES) {
      throw new Error('Foto hasil jahitan tidak valid.');
    }
    return photo as string;
  });
}
