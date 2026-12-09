/**
 * Server menolak nilai desimal/negatif pada komponen costing; terjemahkan
 * pesan teknisnya menjadi kalimat yang bisa ditindaklanjuti pengguna.
 */
export function friendlyCostingError(raw: string, labels: Record<string, string> = {}): string {
  const value = /INVALID_INPUT: component value (\w+)/.exec(raw);
  if (value) return `Nilai ${labels[value[1]] ?? value[1]} harus angka bulat tanpa desimal.`;
  const key = /INVALID_INPUT: component key (\w+)/.exec(raw);
  if (key) return `Komponen biaya "${key[1]}" tidak dikenal.`;
  if (/permission denied|42501|FORBIDDEN/i.test(raw)) return 'Kamu tidak punya izin menyimpan costing untuk order ini.';
  if (/NOT_FOUND/i.test(raw)) return 'Order tidak ditemukan. Muat ulang halaman lalu coba lagi.';
  if (/REVISION|conflict/i.test(raw)) return 'Data sudah berubah di tab lain. Muat ulang lalu simpan lagi.';
  return raw;
}
