import {
  isSamplingMediaContentType,
  isSamplingMediaPath,
  MAX_SAMPLING_UPLOAD_BYTES,
  SAMPLING_MEDIA_EXTENSIONS,
  type SamplingMediaContentType,
} from '@/lib/r2';
import { publicUrlFor, uploadToR2 } from '@/services/r2Storage';
import { randomUuid } from '@/lib/utils';
import { getDevEvidence, putDevEvidence, useDevEvidence } from './samplingDevEvidence';

export async function resolveSamplingMediaUrl(path: string): Promise<string | null> {
  if (!isSamplingMediaPath(path)) return null;
  if (useDevEvidence) return getDevEvidence(path);

  try {
    const { supabase } = await import('@/lib/supabase');
    const { data, error } = await supabase.rpc('sampling_imported_evidence', { p_path: path });
    if (!error && typeof data === 'string') {
      const header = /^data:([a-z]+\/[a-z0-9]+);base64,/.exec(data);
      if (header && isSamplingMediaContentType(header[1]) &&
          path.toLowerCase().endsWith(`.${SAMPLING_MEDIA_EXTENSIONS[header[1]]}`)) {
        const payload = data.slice(header[0].length);
        if (payload.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return data;
      }
    }
  } catch {
    // Imported test evidence is optional; keep existing R2 playback available.
  }
  return samplingMediaUrl(path);
}

/** Upload output only: the Progress mutation must persist and read back the reference. */
export interface UploadedSamplingMedia {
  readonly path: string;
  readonly contentType: SamplingMediaContentType;
  readonly mediaType: 'PHOTO' | 'VIDEO';
  readonly sizeBytes: number;
}

/** Preserve the object identity on an ambiguous retry of the same File. */
const uploadPaths = new WeakMap<File, Map<string, string>>();

/** The Worker returns success only after durable media verification. Progress draft saving remains separate. */
export async function uploadSamplingMedia(input: {
  requestId: string;
  attemptId: string;
  file: File;
}): Promise<{ data: UploadedSamplingMedia | null; error: Error | null }> {
  try {
    const { requestId, attemptId, file } = input;
    if (!isSamplingMediaContentType(file.type)) {
      throw new Error('Bukti Sampling harus JPEG, PNG, WebP, MP4, atau WebM.');
    }
    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_SAMPLING_UPLOAD_BYTES) {
      throw new Error('Bukti Sampling harus berukuran 1 byte hingga 20 MB.');
    }
    const scope = `${requestId}/${attemptId}`;
    const paths = uploadPaths.get(file) ?? new Map<string, string>();
    const path = paths.get(scope) ?? `${scope}/${randomUuid()}.${SAMPLING_MEDIA_EXTENSIONS[file.type]}`;
    if (!isSamplingMediaPath(path)) throw new Error('Identitas Request/attempt Sampling tidak valid.');
    paths.set(scope, path);
    uploadPaths.set(file, paths);
    if (useDevEvidence) {
      await putDevEvidence(requestId, attemptId, path, file);
    } else {
      const { error } = await uploadToR2({ logicalBucket: 'sampling-evidence', path, file });
      if (error) return { data: null, error };
    }
    return {
      data: { path, contentType: file.type, mediaType: file.type.startsWith('video/') ? 'VIDEO' : 'PHOTO', sizeBytes: file.size },
      error: null,
    };
  } catch (cause) {
    return { data: null, error: cause instanceof Error ? cause : new Error('Unggah bukti Sampling gagal.') };
  }
}

export function samplingMediaUrl(path: string | null | undefined): string | null {
  if (!isSamplingMediaPath(path)) return null;
  return publicUrlFor('sampling-evidence', path);
}
