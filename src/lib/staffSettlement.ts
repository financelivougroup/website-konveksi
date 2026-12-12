// Pure reference model for the server settlement contract; no IO or browser state.
export interface SettlementEntry {
  id: string; date: string; inputAt: string; pcs: number; rate: number | null;
}
export function allocateMonthlyExtra(entries: readonly SettlementEntry[], target: number | null) {
  let accumulated = 0;
  return [...entries].sort((a,b) => a.date.localeCompare(b.date) || a.inputAt.localeCompare(b.inputAt) || a.id.localeCompare(b.id)).map(entry => {
    const extra = target === null ? 0 : Math.max(0, accumulated + entry.pcs - target) - Math.max(0, accumulated - target);
    accumulated += entry.pcs;
    return { ...entry, extra, cost: entry.rate === null ? null : entry.pcs * entry.rate, benefit: entry.rate === null ? null : extra * entry.rate };
  });
}
export function settlementBalance(cost: number, salary: number, benefit: number, paid: number) {
  const debtBeforeBenefit = Math.max(0, salary - cost);
  const grossRemaining = Math.max(0, benefit - paid);
  return {
    debtBeforeBenefit,
    benefitOffset: Math.min(debtBeforeBenefit, grossRemaining),
    debt: Math.max(0, salary - cost + paid - benefit),
    grossRemaining,
    payable: Math.max(0, Math.min(benefit - paid, cost - salary + benefit - paid)),
  };
}

/**
 * Tab Utang Staff HANYA menampilkan orang yang posisinya Penjahit (spec user
 * 2026-12-12). `posisi`-nya sendiri datang dari settlement (`posisi` RPC) —
 * bila RPC lama masih mengembalikan Leader/Finishing, saringan klien ini
 * tetap menegakkannya. Bandingkan case-insensitive + trim karena nilai
 * register tidak konsisten kapitalnya.
 */
export function isPenjahitPosisi(posisi: string | null | undefined): boolean {
  return String(posisi ?? '').trim().toLowerCase() === 'penjahit';
}

export function penjahitOnly<T extends { posisi?: string | null | undefined }>(people: readonly T[]): T[] {
  return people.filter((person) => isPenjahitPosisi(person.posisi));
}
