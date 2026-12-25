/**
 * Salin teks ke clipboard. `navigator.clipboard` hanya ada di https dan
 * localhost, jadi alamat http biasa (mis. link Tailscale) memakai cara lama.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Izin clipboard ditolak: coba cara lama di bawah.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  return copied;
}
