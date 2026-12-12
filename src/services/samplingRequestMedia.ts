import {
  isSamplingRequestMediaContentType,
  isSamplingRequestMediaPath,
  MAX_R2_UPLOAD_BYTES,
  SAMPLING_REQUEST_MEDIA_EXTENSIONS,
  type SamplingRequestMediaContentType,
  type SamplingRequestMediaKind,
} from '@/lib/r2';
import { durableAttachmentUrlFor, publicUrlFor, uploadToR2 } from '@/services/r2Storage';
import { randomUuid } from '@/lib/utils';

/** Upload output, NOT a persisted Request attachment or proof of ownership. */
export interface UploadedSamplingRequestMedia {
  readonly kind: SamplingRequestMediaKind;
  readonly path: string;
  readonly fileName: string;
  readonly contentType: SamplingRequestMediaContentType;
  readonly sizeBytes: number;
  /** Durable URL follows existing attachment convention; empty on loopback. Read by path. */
  readonly fileUrl: string;
}

/** Existing Cloudflare transport; Worker fails closed until server association is available. */
export async function uploadSamplingRequestMedia(input: {
  requestId: string;
  kind: SamplingRequestMediaKind;
  file: File;
}): Promise<{ data: UploadedSamplingRequestMedia | null; error: Error | null }> {
  try {
    const { requestId, kind, file } = input;
    if (!isSamplingRequestMediaContentType(kind, file.type)) {
      throw new Error('Document Sample harus PDF/JPEG/PNG/WebP; Photo Design Sample harus JPEG/PNG/WebP.');
    }
    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_R2_UPLOAD_BYTES) {
      throw new Error('Lampiran Request harus berukuran 1 byte hingga 10 MB.');
    }
    const path = `${requestId}/${kind}/${randomUuid()}.${SAMPLING_REQUEST_MEDIA_EXTENSIONS[file.type]}`;
    if (!isSamplingRequestMediaPath(path, kind)) throw new Error('Identitas Request Sampling tidak valid.');
    const { error } = await uploadToR2({ logicalBucket: 'sampling-request-media', path, file });
    if (error) return { data: null, error };
    return {
      data: { kind, path, fileName: file.name, contentType: file.type, sizeBytes: file.size,
        fileUrl: durableAttachmentUrlFor('sampling-request-media', path) },
      error: null,
    };
  } catch (cause) {
    return { data: null, error: cause instanceof Error ? cause : new Error('Unggah lampiran Request gagal.') };
  }
}

export function samplingRequestMediaUrl(path: string | null | undefined): string | null {
  return isSamplingRequestMediaPath(path) ? publicUrlFor('sampling-request-media', path) : null;
}
