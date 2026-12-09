/**
 * Pemetaan nama brand ke tone warna badge. Dipisah dari komponen supaya bisa
 * diuji tanpa JSX dan dipakai ulang di halaman lain.
 */
export type BrandTone = 'purple' | 'blue' | 'neutral';

export function brandTone(brand: string | null | undefined): BrandTone {
  const key = (brand ?? '').trim().toLowerCase();
  if (key === 'cassca') return 'purple';
  if (key === 'livou') return 'blue';
  return 'neutral';
}
