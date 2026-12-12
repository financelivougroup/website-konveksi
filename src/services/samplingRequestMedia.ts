import {
  isSamplingRequestMediaContentType, isSamplingRequestMediaPath,
  MAX_SAMPLING_UPLOAD_BYTES, SAMPLING_REQUEST_MEDIA_EXTENSIONS,
  type SamplingRequestMediaContentType, type SamplingRequestMediaKind,
} from '@/lib/r2';
import { durableAttachmentUrlFor, publicUrlFor, uploadToR2 } from '@/services/r2Storage';

export interface UploadedSamplingRequestMedia {
  kind: SamplingRequestMediaKind;
  path: string;
  fileName: string;
  contentType: SamplingRequestMediaContentType;
  sizeBytes: number;
  fileUrl: string | null;
}

function randomUuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  throw new Error('Identitas berkas tidak tersedia di perangkat ini.');
}

/**
 * Uploads the verified Worker transport and returns the durable design-photo
 * path. The caller must persist this path on the Sampling request (through
 * request_details.designPhoto) before claiming the photo is saved; an upload
 * result alone is not an association, and transport failure never fakes one.
 * The Worker reserves the path with the caller's JWT, writes R2, then verifies
 * it with the service role (sampling_request_design_photo_reserve/_verify).
 */
export async function uploadSamplingRequestMedia(input: {
  requestId: string;
  kind: SamplingRequestMediaKind;
  file: File;
}): Promise<UploadedSamplingRequestMedia> {
  const { requestId, kind, file } = input;
  if (!isSamplingRequestMediaContentType(kind, file.type)) {
    throw new Error('Photo Design Sample harus JPEG/PNG/WebP.');
  }
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_SAMPLING_UPLOAD_BYTES) {
    throw new Error('Photo Design Sample harus berukuran 1 byte hingga 20 MB.');
  }
  const path = `${requestId}/${kind}/${randomUuid()}.${SAMPLING_REQUEST_MEDIA_EXTENSIONS[file.type]}`;
  if (!isSamplingRequestMediaPath(path, kind)) throw new Error('Identitas Request Sampling tidak valid.');
  try {
    await uploadToR2({ logicalBucket: 'sampling-request-media', path, file });
  } catch (error) {
    throw new Error(error instanceof Error && error.message ? error.message : 'Unggah Photo Design Sample gagal.');
  }
  return {
    kind,
    path,
    fileName: file.name,
    contentType: file.type,
    sizeBytes: file.size,
    fileUrl: durableAttachmentUrlFor('sampling-request-media', path),
  };
}

export function samplingRequestMediaUrl(path: string | null | undefined): string | null {
  return isSamplingRequestMediaPath(path) ? publicUrlFor('sampling-request-media', path) : null;
}
