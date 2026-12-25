const NUMBER = new Intl.NumberFormat('id-ID');

/** `1150` menjadi `1.150`. Nilai yang bukan angka dikembalikan apa adanya. */
export function formatNumber(value: unknown): string {
  const number = typeof value === 'number' ? value : Number(String(value ?? '').trim() || NaN);
  return Number.isFinite(number) ? NUMBER.format(number) : String(value ?? '');
}

/** Rasio `0.5904` menjadi `59,0%`. */
export function formatRatio(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits).replace('.', ',')}%`;
}
