import { supabase } from '@/lib/supabase';
import { randomUuid } from '@/lib/utils';

const image = /^image\/(jpeg|png|webp)$/;
export async function uploadProofPola(requestId: string, attemptId: string, file: File): Promise<string> {
  if (!image.test(file.type) || !file.size || file.size > 20 * 1024 * 1024) {
    throw new Error('Pilih foto JPEG, PNG, atau WebP maksimal 20 MB.');
  }
  const id = randomUuid();
  const step = 360000;
  for (let offset = 0; offset < file.size; offset += step) {
    const chunk = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reader.onabort = () => reject(new Error('Foto tidak dapat dibaca.'));
      reader.readAsDataURL(file.slice(offset, offset + step));
    });
    const { error, data } = await supabase.rpc('design_media_chunk', { p_id: id, p_index: offset / step, p_content: chunk });
    if (error || data !== true) throw new Error('Unggah Proof Pola gagal. Coba lagi.');
  }
  const { data, error } = await supabase.rpc('sampling_pattern_upload', {
    p_request: requestId, p_attempt: attemptId, p_file: id, p_mime: file.type, p_count: Math.ceil(file.size / step),
  });
  if (error || data !== `${requestId}/${attemptId}/pola/${id}`) throw new Error('Proof Pola belum terverifikasi. Coba lagi.');
  return data;
}

export async function resolveProofPola(path: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/pola\/[0-9a-f-]{36}$/.test(path)) return null;
  const { data, error } = await supabase.rpc('sampling_pattern_get', { p_path: path });
  return !error && typeof data === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(data) ? data : null;
}
