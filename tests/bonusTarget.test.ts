import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  bonusLedger,
  bonusPaymentRef,
  bonusTotals,
  filterBonusStaff,
  formatBonusDate,
  formatBonusMonth,
  formatBonusPeriodRange,
} from '../src/components/TargetJahit/bonusTarget.ts';
import type { BonusEntry, BonusPayment } from '../src/components/TargetJahit/bonusTarget.ts';

const entry = (staffId: number, month: string, amount: number, name = `Staf ${staffId}`): BonusEntry => ({
  staffId, name, month, amount,
});
const payment = (staffId: number, date: string, amount: number, ref = '0001'): BonusPayment => ({
  staffId, date, amount, ref,
});

test('alokasi oldest first: pembayaran memecah beberapa bulan dan bulan terakhir parsial', () => {
  const staff = bonusLedger(
    [entry(1, '2026-07', 200), entry(1, '2026-08', 250), entry(1, '2026-09', 300)],
    [payment(1, '2026-09-05', 450, '0121')],
  );
  assert.equal(staff.length, 1);
  const [person] = staff;
  assert.deepEqual(person.months.map(row => [row.month, row.paid, row.left]), [
    ['2026-07', 200, 0],
    ['2026-08', 250, 0],
    ['2026-09', 0, 300],
  ]);
  assert.equal(person.earned, 750);
  assert.equal(person.paid, 450);
  assert.equal(person.left, 300);
  assert.equal(person.overpaid, 0);
  assert.deepEqual(person.periods, {
    earned: 'Jul–Sep 2026',
    paid: 'Jul–Agu 2026',
    left: 'Sep 2026',
  });
  assert.equal(person.latest, '5 Sep 2026');
  assert.equal(person.payments.length, 1);
  assert.deepEqual(person.payments[0].parts, [
    { month: '2026-07', amount: 200 },
    { month: '2026-08', amount: 250 },
  ]);
  assert.equal(person.payments[0].allocated, 450);
  assert.equal(person.payments[0].unallocated, 0);
});

test('detail parsial: pembayaran sebagian menyisakan sisa dan parts hanya nominal yang terpakai', () => {
  const [person] = bonusLedger(
    [entry(1, '2026-07', 200), entry(1, '2026-08', 100)],
    [payment(1, '2026-07-20', 120), payment(1, '2026-08-02', 100)],
  );
  // Pembayaran pertama 120 hanya mengenai Juli (parsial); pembayaran kedua
  // melunasi sisa Juli lalu sebagian Agustus.
  assert.deepEqual(person.payments.map(row => row.parts), [
    [{ month: '2026-07', amount: 80 }, { month: '2026-08', amount: 20 }],
    [{ month: '2026-07', amount: 120 }],
  ]);
  assert.deepEqual(person.months.map(row => [row.month, row.paid, row.left]), [
    ['2026-07', 200, 0],
    ['2026-08', 20, 80],
  ]);
  assert.equal(person.paid, 220);
  assert.equal(person.left, 80);
  assert.equal(person.overpaid, 0);
});

test('pembayaran tidak pernah membayar bulan bonus setelah bulan tanggal bayar', () => {
  const [person] = bonusLedger(
    [entry(1, '2026-07', 100), entry(1, '2026-08', 100), entry(1, '2026-09', 100)],
    [payment(1, '2026-08-15', 250)],
  );
  assert.deepEqual(person.months.map(row => [row.month, row.paid, row.left]), [
    ['2026-07', 100, 0],
    ['2026-08', 100, 0],
    ['2026-09', 0, 100],
  ]);
  assert.equal(person.paid, 200);
  assert.equal(person.left, 100);
  assert.equal(person.overpaid, 50);
  assert.equal(person.payments[0].unallocated, 50);
});

test('overpayment: sisa tidak negatif, kelebihan dicatat dan tidak bocor ke staf/bulan lain', () => {
  const entries = [
    entry(1, '2026-07', 300, 'Arief'),
    entry(2, '2026-07', 300, 'Suwati'),
  ];
  const payments = [
    payment(1, '2026-07-10', 500, '0413'),
    payment(2, '2026-07-11', 100, '0414'),
    payment(99, '2026-07-12', 999, '0999'),
  ];
  const staff = bonusLedger(entries, payments);
  // Urutan daftar: pembayaran terbaru lebih dulu (Suwati 11 Jul, Arief 10 Jul).
  assert.deepEqual(staff.map(person => person.staffId), [2, 1]);
  const arief = staff.find(person => person.staffId === 1)!;
  const suwati = staff.find(person => person.staffId === 2)!;

  assert.equal(arief.earned, 300);
  assert.equal(arief.paid, 300);
  assert.equal(arief.left, 0);
  assert.equal(arief.overpaid, 200);
  assert.equal(arief.payments[0].allocated, 300);
  assert.equal(arief.payments[0].unallocated, 200);
  assert.deepEqual(arief.months.map(row => [row.paid, row.left]), [[300, 0]]);

  assert.equal(suwati.paid, 100);
  assert.equal(suwati.left, 200);
  assert.equal(suwati.overpaid, 0);
  assert.equal(suwati.payments.length, 1);
});

test('period cutoff memotong bonus dan pembayaran; detail memakai periode yang sama', () => {
  const entries = [
    entry(1, '2026-07', 100),
    entry(1, '2026-08', 100),
    entry(1, '2026-09', 100),
  ];
  const payments = [
    payment(1, '2026-08-10', 100),
    payment(1, '2026-09-10', 150),
  ];

  const throughAugust = bonusLedger(entries, payments, '2026-08');
  assert.equal(throughAugust[0].months.length, 2);
  assert.equal(throughAugust[0].earned, 200);
  assert.equal(throughAugust[0].paid, 100);
  assert.equal(throughAugust[0].left, 100);
  assert.equal(throughAugust[0].payments.length, 1);
  assert.equal(throughAugust[0].latest, '10 Agu 2026');
  assert.equal(throughAugust[0].periods.earned, 'Jul–Agu 2026');

  const throughSeptember = bonusLedger(entries, payments, '2026-09');
  assert.equal(throughSeptember[0].earned, 300);
  assert.equal(throughSeptember[0].paid, 250);
  assert.equal(throughSeptember[0].left, 50);
  assert.equal(throughSeptember[0].payments.length, 2);
  // Urutan riwayat: terbaru lebih dulu.
  assert.deepEqual(throughSeptember[0].payments.map(row => row.date), ['2026-09-10', '2026-08-10']);
});

test('filter pencarian/status dan total mengikuti baris yang tampil saja', () => {
  const ledger = bonusLedger(
    [
      entry(1, '2026-07', 300, 'Arief Budiman'),
      entry(2, '2026-07', 200, 'Suwati'),
    ],
    [payment(1, '2026-07-05', 300)],
  );
  const arief = filterBonusStaff(ledger, { query: 'arief' });
  assert.deepEqual(arief.map(person => person.staffId), [1]);
  assert.deepEqual(filterBonusStaff(ledger, { status: 'unpaid' }).map(person => person.staffId), [2]);
  assert.deepEqual(filterBonusStaff(ledger, { status: 'paid' }).map(person => person.staffId), [1]);

  assert.deepEqual(bonusTotals(arief), {
    earned: 300,
    paid: 300,
    left: 0,
    overpaid: 0,
    periods: { earned: 'Jul 2026', paid: 'Jul 2026', left: '—' },
  });
  assert.deepEqual(bonusTotals(filterBonusStaff(ledger, { query: 'tidak ada' })), {
    earned: 0,
    paid: 0,
    left: 0,
    overpaid: 0,
    periods: { earned: '—', paid: '—', left: '—' },
  });
});

test('roster bonus nol tetap tampil agar jumlah penjahit tidak menyesatkan', () => {
  const roster = [1, 2, 3].map(id => entry(id, '2026-07', 0, `Penjahit ${id}`));
  const staff = bonusLedger(roster, []);
  assert.deepEqual(staff.map(person => person.name), ['Penjahit 1', 'Penjahit 2', 'Penjahit 3']);
  assert.ok(staff.every(person => person.earned === 0 && person.left === 0));
  assert.ok(staff.every(person => person.months.length === 1 && person.months[0].amount === 0));
  assert.equal(filterBonusStaff(staff, { status: 'unpaid' }).length, 0);
  assert.equal(filterBonusStaff(staff, { status: 'paid' }).length, 3);
});

test('data tidak valid diabaikan; input tidak dimutasi; tanggal non-ISO tidak diterima', () => {
  const entries: BonusEntry[] = [
    entry(1, '2026-07', 100),
    entry(1, 'bukan-bulan', 50),
    entry(1, '2026-08', Number.NaN),
    entry(1, '2026-09', -5),
  ];
  const payments: BonusPayment[] = [
    payment(1, '2026-07-05', 100),
    payment(1, '2026-07-06T10:00:00Z', 100),
    payment(1, '2026-07-07', Number.NaN),
  ];
  const entriesBefore = JSON.stringify(entries);
  const paymentsBefore = JSON.stringify(payments);

  const [person] = bonusLedger(entries, payments);
  assert.equal(person.months.length, 1);
  assert.equal(person.months[0].month, '2026-07');
  assert.equal(person.earned, 100);
  assert.equal(person.paid, 100);
  assert.equal(person.left, 0);
  assert.equal(person.payments.length, 1);
  assert.equal(person.payments[0].date, '2026-07-05');
  assert.equal(JSON.stringify(entries), entriesBefore);
  assert.equal(JSON.stringify(payments), paymentsBefore);
});

test('label bulan, tanggal, rentang periode dan referensi', () => {
  assert.equal(formatBonusMonth('2026-07'), 'Jul 2026');
  assert.equal(formatBonusMonth('bukan-bulan'), '—');
  assert.equal(formatBonusDate('2026-12-17'), '17 Des 2026');
  assert.equal(formatBonusPeriodRange(['2026-07', '2026-09']), 'Jul, Sep 2026');
  assert.equal(formatBonusPeriodRange(['2025-11', '2025-12', '2026-01', '2026-02']), 'Nov 2025–Feb 2026');
  assert.equal(formatBonusPeriodRange([]), '—');
  assert.equal(bonusPaymentRef('0121'), 'EXP-2026-0121');
  assert.equal(bonusPaymentRef('EXP-2026-0121'), 'EXP-2026-0121');
});

test('panel memakai komponen shadcn yang ada dan mengekspor BonusTargetPanel', () => {
  const source = readFileSync(
    new URL('../src/components/TargetJahit/BonusTargetPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /export function BonusTargetPanel\(\{ entries, payments \}: BonusTargetPanelProps\)/);
  for (const component of ['Dialog', 'Table', 'Select', 'Button', 'Input', 'Card', 'Avatar']) {
    assert.match(source, new RegExp(`from '@/components/ui/${component.toLowerCase()}'`));
  }
  assert.match(source, /bonusLedger\(entries, payments, effectiveMonth \|\| undefined\)/);
  assert.doesNotMatch(source, /<dialog\b|dangerouslySetInnerHTML|localStorage/);
});
