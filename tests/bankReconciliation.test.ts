import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidatesFor, dayGap, matchTotal, summarize } from '../src/lib/bankReconciliation.ts';
import type { Mutation, ReconcileCandidates } from '../src/services/bankMutations.ts';

const mutation = (values: Partial<Mutation> = {}) => ({ amount: 1_500_000, date: '2026-12-10', direction: 'DEBIT', matches: [], ...values }) as unknown as Mutation;
const item = (refId: string, amount: number, date: string, direction = 'DEBIT') => ({ kind: direction === 'DEBIT' ? 'EXPENSE' : 'INVOICE_PAYMENT', refId, direction, date, title: 'CONTOH', subtitle: '', amount });
const pending = (refId: string, amount: number, date: string) => ({ refId, requestNo: 'CONTOH', stage: 'REVIEW', date, title: 'CONTOH', subtitle: '', amount });
const find = (row: Mutation, items: object[], waiting: object[] = []) => {
  const found = candidatesFor(row, { items, pending: waiting } as unknown as ReconcileCandidates);
  const short = (rows: { refId: string; days: number | null }[]) => rows.map(value => [value.refId, value.days]);
  return { same: short(found.same), other: short(found.other), pending: short(found.pending) };
};

test('kandidat: arah harus cocok, nominal sama lebih dulu, lalu tanggal terdekat', () => {
  assert.deepEqual(find(mutation(), [
    item('beda-jauh', 900_000, '2026-11-01'), item('sama-jauh', 1_500_000, '2026-11-30'), item('masuk', 1_500_000, '2026-12-10', 'CREDIT'),
    item('beda-dekat', 1_493_500, '2026-12-09'), item('sama-sesudah', 1_500_000, '2026-12-12'), item('sama-dekat', 1_500_000, '2026-12-09'),
  ]), {
    same: [['sama-dekat', 1], ['sama-sesudah', -2], ['sama-jauh', 10]],
    other: [['beda-dekat', 1], ['beda-jauh', 39]],
    pending: [],
  });
  assert.deepEqual(find(mutation({ direction: 'CREDIT' }), [item('keluar', 1_500_000, '2026-12-10'), item('masuk', 1_500_000, '2026-12-10', 'CREDIT')]).same, [['masuk', 0]]);
});

test('jarak tanggal yang sama mempertahankan urutan server', () => {
  assert.deepEqual(find(mutation(), [item('b', 1_500_000, '2026-12-11'), item('a', 1_500_000, '2026-12-09'), item('c', 1_500_000, '2026-12-11')]).same.map(([id]) => id), ['b', 'a', 'c']);
});

test('pengajuan pending bernominal sama hanya menjadi keterangan untuk uang keluar', () => {
  const waiting = [pending('jauh', 1_500_000, '2026-12-01'), pending('lain', 1_400_000, '2026-12-10'), pending('dekat', 1_500_000, '2026-12-09')];
  assert.deepEqual(find(mutation(), [], waiting).pending, [['dekat', 1], ['jauh', 9]]);
  assert.deepEqual(find(mutation({ direction: 'CREDIT' }), [], waiting).pending, []);
});

test('mutasi yang sudah punya sebagian pasangan mencari sisanya', () => {
  const partly = mutation({ matches: [{ amount: 1_000_000.1 }] as Mutation['matches'] });
  assert.deepEqual(find(partly, [item('penuh', 1_500_000, '2026-12-10'), item('sisa', 499_999.9, '2026-12-01')], [pending('sisa', 499_999.9, '2026-12-10')]),
    { same: [['sisa', 9]], other: [['penuh', 0]], pending: [['sisa', 0]] });
});

test('selisih hari positif bila bank bergerak sesudah tanggal transaksi', () => {
  assert.equal(dayGap('2026-12-30', '2027-01-02'), 3);
  assert.equal(dayGap('2026-12-10', '2026-12-09'), -1);
  assert.equal(dayGap('', '2026-12-09'), null);
});

test('total pasangan dan selisihnya terhadap mutasi, tanpa sisa pecahan', () => {
  assert.deepEqual(matchTotal(1_506_500, [{ amount: 1_000_000 }, { amount: 500_000 }]), { total: 1_500_000, difference: 6_500 });
  assert.deepEqual(matchTotal(0.3, [{ amount: 0.1 }, { amount: 0.2 }]), { total: 0.3, difference: 0 });
  assert.deepEqual(matchTotal(100, [{ amount: 250 }]), { total: 250, difference: -150 });
  assert.deepEqual(matchTotal(100, []), { total: 0, difference: 100 });
});

test('ringkasan memisahkan status, uang keluar, dan uang masuk', () => {
  const row = (status: string, direction: string, amount: number) => ({ status, direction, amount }) as Mutation;
  assert.deepEqual(summarize([
    row('RECONCILED', 'DEBIT', 0.1), row('RECONCILED', 'DEBIT', 0.2), row('UNMATCHED', 'CREDIT', 500), row('UNMATCHED', 'DEBIT', 70), row('IGNORED', 'DEBIT', 6_500),
  ]), {
    total: { count: 5, debit: 6_570.3, credit: 500 }, reconciled: { count: 2, debit: 0.3, credit: 0 },
    unmatched: { count: 2, debit: 70, credit: 500 }, ignored: { count: 1, debit: 6_500, credit: 0 },
  });
  assert.deepEqual(summarize([]).total, { count: 0, debit: 0, credit: 0 });
});
