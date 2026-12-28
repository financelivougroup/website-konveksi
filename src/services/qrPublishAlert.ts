import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const recordId = z.string().trim().min(1);
const video = z.strictObject({
  recordId,
  orderCode: z.string().nullable(),
  product: z.string().trim().min(1),
  color: z.string().nullable(),
  size: z.string().nullable(),
  serial: z.int().positive(),
  finishedAt: z.iso.datetime({ offset: true }),
});
export type UnpublishedVideo = z.infer<typeof video>;

function uniqueRecords(rows: { recordId: string }[]) {
  return new Set(rows.map(row => row.recordId)).size === rows.length;
}
const queue = z.array(video).refine(uniqueRecords);

export async function readUnpublishedVideos(): Promise<UnpublishedVideo[]> {
  try {
    const { data, error } = await supabase.rpc('qr_customer_unpublished');
    if (!error) return queue.parse(data);
  } catch { /* Never expose backend or validation details. */ }
  throw new Error('Daftar video gagal dimuat. Coba lagi.');
}

const failure = z.strictObject({
  recordId,
  reason: z.enum(['QR_PUBLICATION_HELD', 'QR_PUBLICATION_PROOF_REQUIRED', 'QR_PUBLICATION_REVOKED', 'ERROR']),
});
const receipt = z.strictObject({
  published: z.int().nonnegative(),
  failed: z.array(failure).refine(uniqueRecords),
});

export function publicationFailureMessage(reason: z.infer<typeof failure>['reason']) {
  if (reason === 'QR_PUBLICATION_HELD') return 'Penerbitan belum aktif.';
  if (reason === 'QR_PUBLICATION_PROOF_REQUIRED') return 'Video Jahit belum terverifikasi.';
  return 'Gagal. Coba lagi.';
}

export async function publishUnpublishedVideos() {
  try {
    const { data, error } = await supabase.rpc('qr_customer_publish_unpublished');
    if (!error) return receipt.parse(data);
  } catch { /* The caller reconciles even ambiguous writes against the queue. */ }
  throw new Error(publicationFailureMessage('ERROR'));
}
