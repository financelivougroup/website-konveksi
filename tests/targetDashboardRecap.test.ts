import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildStaffRecapIndex } from '../src/lib/targetRecap.ts';
import { debtHistory } from '../src/components/TargetJahit/debtHistory.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const target = (nama: string, posisi: string, bulan_tahun: string, salaryAmount: number, realisasiCostPosisi: number, realisasiMonthly: number) => ({
  nama,
  posisi,
  bulan_tahun,
  salaryAmount,
  realisasiCostPosisi,
  realisasiMonthly,
  targetAccum: realisasiMonthly * 2,
  realisasiAccum: realisasiMonthly,
});

const settlement = (nama: string, posisi: string, months: { month: string; salary: number; cost: number; actual: number }[]) => ({
  staffId: 1,
  nama,
  posisi,
  months: months.map((m) => ({ ...m, salaryMissing: false })),
});

test('rekap memakai baris target + settlement yang sama dan hanya penjahit', () => {
  const rows = [
    target('Suwati', 'Penjahit', 'Januari 2026', 100, 80, 4),
    target('Suwati', 'Penjahit', 'Februari 2026', 100, 130, 6),
    target('Arief Budiman', 'Penjahit', 'Januari 2026', 200, 250, 8),
    target('Boss', 'Owner', 'Januari 2026', 500, 0, 0),
  ];
  const people = [
    settlement('Suwati', 'Penjahit', [
      { month: '2026-01-01', salary: 100, cost: 80, actual: 4 },
      { month: '2026-02-01', salary: 100, cost: 130, actual: 6 },
    ]),
    settlement('Leader', 'Leader', [{ month: '2026-01-01', salary: 900, cost: 10, actual: 1 }]),
  ];
  const contacts = [
    { id: 1, picPenjahit: 'Suwati', tanggalMulaiBekerja: '2026-01-05' },
    { id: 3, picPenjahit: 'Arief Budiman', tanggalMulaiBekerja: '2025-12-01' },
  ];
  const totals = [
    { nama: 'Suwati', posisi: 'Penjahit' },
    { nama: 'Arief Budiman', posisi: 'Penjahit' },
    { nama: 'Boss', posisi: 'Owner' },
  ];

  const index = buildStaffRecapIndex(rows as never, people as never, contacts, totals as never);
  const suwati = index.get('Suwati');
  assert.ok(suwati);
  assert.equal(suwati.nama, 'Suwati');
  assert.equal(suwati.start, '2026-01-05');
  assert.equal(suwati.person?.nama, 'Suwati');
  assert.equal(suwati.targets.length, 2, 'semua bulan Jan–Feb ikut, bukan hanya satu bulan');
  assert.deepEqual(suwati.accum, { nama: 'Suwati', posisi: 'Penjahit' });

  const history = debtHistory(suwati.person?.months ?? [], suwati.targets);
  assert.deepEqual(history.months.map((m) => [m.month, m.salary, m.earnings, m.pcs, m.difference]), [
    ['2026-01', 100, 80, 4, -20],
    ['2026-02', 100, 130, 6, 30],
  ]);
  assert.deepEqual(history.total, { salary: 200, earnings: 210, pcs: 10, difference: 10 });

  assert.equal(index.get('Leader'), undefined, 'posisi Leader tidak pernah dibuatkan kartu');
  assert.equal(index.get('Boss'), undefined, 'posisi Owner tidak pernah dibuatkan kartu');
  const arief = index.get('Arief Budiman');
  assert.ok(arief, 'penjahit tanpa settlement tetap memakai baris target');
  assert.equal(arief.person, undefined);
  assert.equal(arief.start, '2025-12-01');
  assert.equal(arief.targets.length, 1);
});

test('alias nama kontak kanonik tetap menemukan kartu penjahit terpilih', () => {
  const rows = [
    target('Arief Budiman', 'Penjahit', 'Januari 2026', 100, 120, 5),
  ];
  const people = [settlement('Arif', 'Penjahit', [{ month: '2026-01-01', salary: 100, cost: 120, actual: 5 }])];
  const contacts = [{ id: 1, picPenjahit: 'Arief Budiman', tanggalMulaiBekerja: '2026-01-01' }];
  const index = buildStaffRecapIndex(rows as never, people as never, contacts, []);
  const card = index.get('Arief Budiman');
  assert.ok(card);
  assert.equal(card.person?.nama, 'Arif');
  assert.equal(card.targets.length, 1);
  assert.equal(index.get('Arif'), card, 'nama settlement lama tetap menunjuk kartu yang sama');
});

test('kartu rekap dashboard hanya dirender di Per Penjahit saat Akumulasi dan recap berizin', () => {
  const report = read('src/components/Laporan/TargetJahitReportPage.tsx');
  const dashboard = read('src/components/Laporan/TargetDashboard.tsx');
  const card = read('src/components/TargetJahit/StaffDebtCard.tsx');

  assert.match(
    report,
    /if \(canSeeCost\) \{\s*const people = penjahitOnly\(money\.data\);\s*setRecap\(buildStaffRecapIndex\(financialRows, people, reg\.data \?\? \[\], buildPersonAccumTotals\(financialRows\)\)\);/,
    'rekap dihitung di dalam gerbang canSeeCost',
  );
  assert.match(report, /recap=\{canSeeCost \? recap : undefined\}/, 'peran tanpa canSeeCost tidak menerima recap');
  assert.match(dashboard, /recap\?: Map<string, StaffDebtRow>;/);
  assert.match(dashboard, /const recapRow = person \? recap\?\.get\(person\) : undefined;/);
  assert.match(dashboard, /\{period === 'Akumulasi' && recapRow && \(\s*<StaffDebtCard row=\{\{ \.\.\.recapRow, throughMonth: key \}\} showDebt=\{false\} rupiah \/>/);
  assert.match(card, /onDetail\?: \(id: number\) => void;/);
  assert.match(card, /showDebt = true/);
  assert.match(card, /\{showDebt && \(/, 'bagian utang dapat disembunyikan hanya lewat prop opsional');
  assert.match(card, /\{person && onDetail && <Button/, 'tombol Detail tetap butuh handler');
});
