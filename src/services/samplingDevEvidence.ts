import { supabase } from '@/lib/supabase';

// This API is installed only in konveksi_local. Never forward a dev JWT to the live Worker.
export const useDevEvidence = import.meta.env.DEV &&
  /^http:\/\/(100\.109\.148\.58|localhost|127\.0\.0\.1):54421\/?$/.test(import.meta.env.VITE_SUPABASE_URL ?? '') &&
  (!import.meta.env.VITE_R2_SIGN_ENDPOINT || import.meta.env.VITE_R2_SIGN_ENDPOINT === 'https://placeholder.workers.dev');

function encodePart(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reader.onabort = () => reject(new Error('Bukti tidak bisa dibaca.'));
    reader.readAsDataURL(blob);
  });
}

export async function putDevEvidence(requestId: string, attemptId: string, path: string, file: File) {
  const size = 360000;
  const input = { requestId, attemptId, path, contentType: file.type, sizeBytes: file.size };
  for (let start = 0; start < file.size; start += size) {
    const { data, error } = await supabase.rpc('sampling_local_put', {
      p_input: input, p_index: start / size, p_part: await encodePart(file.slice(start, start + size)),
    });
    if (error || data !== true) throw new Error(error?.message === 'INVALID_FILE' ? 'Format bukti tidak valid.' : 'Bukti belum tersimpan. Coba lagi.');
  }
}

export async function getDevEvidence(path: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('sampling_local_get', { p_path: path });
  if (error || typeof data !== 'string' || !/^data:(image\/(jpeg|png|webp)|video\/(mp4|webm));base64,/.test(data)) return null;
  return data;
}
