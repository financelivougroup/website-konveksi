import type { Mutation, ReconcileCandidates } from '../services/bankMutations.ts';

// Hitung dalam sen agar penjumlahan pecahan tidak menghasilkan selisih semu.
const cents = (amount: number) => Math.round(amount * 100);
export function matchTotal(amount: number, matches: readonly { amount: number }[]) {
  const sum = matches.reduce((total, match) => total + cents(match.amount), 0);
  return { total: sum / 100, difference: (cents(amount) - sum) / 100 };
}

export function dayGap(transaction: string, bank: string) {
  const days = (Date.parse(bank) - Date.parse(transaction)) / 86_400_000;
  return Number.isFinite(days) ? days : null;
}

export function candidatesFor(row: Mutation, candidates: ReconcileCandidates) {
  const remaining = cents(matchTotal(row.amount, row.matches).difference);
  const sameAmount = (item: { amount: number }) => cents(item.amount) === remaining;
  const distance = (item: { days: number | null }) => Math.abs(item.days ?? Infinity);
  const nearest = <T extends { date: string }>(items: T[]) => items
    .map(item => ({ ...item, days: dayGap(item.date, row.date) }))
    .sort((a, b) => distance(a) - distance(b));
  const items = nearest(candidates.items.filter(item => item.direction === row.direction));
  return {
    same: items.filter(sameAmount), other: items.filter(item => !sameAmount(item)),
    pending: row.direction === 'DEBIT' ? nearest(candidates.pending.filter(sameAmount)) : [],
  };
}

export function summarize(items: readonly Pick<Mutation, 'status' | 'direction' | 'amount'>[]) {
  const empty = () => ({ count: 0, debit: 0, credit: 0 });
  const buckets = { total: empty(), reconciled: empty(), unmatched: empty(), ignored: empty() };
  const byStatus = { RECONCILED: buckets.reconciled, UNMATCHED: buckets.unmatched, IGNORED: buckets.ignored };
  for (const item of items) {
    const key = item.direction === 'DEBIT' ? 'debit' : 'credit';
    for (const bucket of [buckets.total, byStatus[item.status]]) {
      bucket.count++;
      bucket[key] += cents(item.amount);
    }
  }
  for (const bucket of Object.values(buckets)) {
    bucket.debit /= 100;
    bucket.credit /= 100;
  }
  return buckets;
}
