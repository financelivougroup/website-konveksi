/**
 * Pemetaan nama brand ke tone warna badge. Dipisah dari komponen supaya bisa
 * diuji tanpa JSX dan dipakai ulang di halaman lain.
 */
export type BrandTone = 'purple' | 'blue' | 'green' | 'neutral';

export function brandTone(brand: string | null | undefined): BrandTone {
  const key = (brand ?? '').trim().toLowerCase();
  if (key === 'cassca') return 'purple';
  if (key === 'livou') return 'blue';
  // Hanya Jojocara hijau — client lain tetap netral. Dulu tone green
  // dipaksakan ke SETIAP sel Client Production Order List, jadi Cassca
  // ikut hijau; pemetaan per-nama ini yang benar: Cassca ungu, Livou biru.
  if (key === 'jojocara') return 'green';
  return 'neutral';
}
