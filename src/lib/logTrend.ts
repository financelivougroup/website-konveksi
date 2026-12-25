/** Jumlah pcs per tanggal, dari yang paling lama. Baris tanpa tanggal dilewati. */
export function dailyTrend(rows: ReadonlyArray<{ tanggal: string; qty: number }>): Array<{ tanggal: string; qty: number }> {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (row.tanggal) byDate.set(row.tanggal, (byDate.get(row.tanggal) ?? 0) + (Number(row.qty) || 0));
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([tanggal, qty]) => ({ tanggal, qty }));
}

/**
 * Titik yang diberi angka: hari tertinggi (yang paling baru bila seri) dan hari
 * terakhir. `yearly` = rentangnya lebih dari setahun, jadi sumbu memakai
 * bulan dan tahun karena dd/mm saja akan berulang.
 */
export function trendHighlights(data: ReadonlyArray<{ tanggal: string; qty: number }>) {
  const last = data.length - 1;
  let peak = 0;
  data.forEach((point, index) => { if (point.qty >= data[peak].qty) peak = index; });
  const days = last < 1 ? 0 : (Date.parse(data[last].tanggal) - Date.parse(data[0].tanggal)) / 86_400_000;
  return { peak, last, yearly: days > 365 };
}
