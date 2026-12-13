import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMonthAggregates,
  buildPenjahitMonthRows,
  kronologisMenaik,
  targetJahitReportToCsv,
} from '../src/lib/targetJahitReport.ts';
import type { EnrichedTargetRow } from '../src/lib/targetCompute.ts';
import { buildComplainSummary } from '../src/lib/complainSummary.ts';
import { buildProfitLossMonths, monthOptions } from '../src/lib/profitLoss.ts';
import { monthKey } from '../src/lib/monthYear.ts';

// =============================================================================
// URUTAN TAMPIL Bulan Tahun: terbaru-di-atas di tabel/list, KRONOLOGIS MENAIK
// di dalam hitungan akumulasi dan di sumbu waktu grafik.
//
// Prinsip yang dikunci berkas ini:
//   1. `buildMonthAggregates` / `buildPenjahitMonthRows` mengembalikan
//      TERBARU DULU untuk ditampilkan, tetapi NILAI akumulasi tiap baris tetap
//      hasil tumpukan kronologis menaik (Jan 2025 -> Des 2026).
//   2. CSV 'bulan' mengikuti urutan tabel yang sama (terbaru dulu).
//   3. Grafik menerima salinan menaik (`kronologisMenaik`) -- tidak dibalik.
//   4. Complain Summary: bulan terbaru dulu, PIC alfabet di dalamnya.
//   5. Profit & Loss: `buildProfitLossMonths` tetap menaik (sumbu grafik);
//      halaman membalik salinannya khusus tabel Bulanan, dan dropdown bulan
//      memakai `monthOptions` (terbaru dulu).
//
// Bukti kronologis-vs-abjad: teks bulan Inggris (format nyata
// `target_jahit.bulanTahun` di DB) terurut abjad akan menaruh
// 'December 2026' sebelum 'February 2026'/'January 2026' dan
// 'September 2026' terakhir. Lewat `monthKey` urutannya harus persis waktu.
// =============================================================================

/** Baris enriched minimal -- hanya field yang dipakai agregasi laporan. */
function tjtRow(over: Partial<EnrichedTargetRow> & { nama: string; bulan_tahun: string }): EnrichedTargetRow {
  return {
    id: 1,
    posisi: 'Penjahit',
    target_monthly: 0,
    realisasiMonthly: 0,
    target_cost_posisi: 0,
    realisasiCostPosisi: 0,
    benefitAmount: 0,
    statusFinal: 'Berjalan',
    statusFinalAkumulasi: 'Berjalan',
    ...over,
  } as EnrichedTargetRow;
}

// ===== (a) Target Jahit: output terbaru dulu, akumulasi per baris tetap =====

test('(a) buildMonthAggregates terbaru dulu dengan akumulasi per baris tetap benar', () => {
  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-08', target_monthly: 100, realisasiMonthly: 30 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-06', target_monthly: 200, realisasiMonthly: 50 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-07', target_monthly: 100, realisasiMonthly: 20 }),
  ];
  const agg = buildMonthAggregates(rows);
  assert.deepEqual(
    agg.map((m) => m.bulan),
    ['2026-08', '2026-07', '2026-06'],
    'urutan TAMPIL terbaru dulu',
  );
  const perBulan = new Map(agg.map((m) => [m.bulan, m]));
  // Nilai akumulasi TIDAK berubah karena dibalik: ditumpuk menaik Juni->Juli->Agustus.
  assert.equal(perBulan.get('2026-06')?.targetAccum, 200, 'Juni bulan pertama waktu');
  assert.equal(perBulan.get('2026-07')?.targetAccum, 300);
  assert.equal(perBulan.get('2026-08')?.targetAccum, 400);
  assert.equal(perBulan.get('2026-06')?.realisasiAccum, 50);
  assert.equal(perBulan.get('2026-07')?.realisasiAccum, 70);
  assert.equal(perBulan.get('2026-08')?.realisasiAccum, 100);
  assert.equal(perBulan.get('2026-08')?.kurangAccum, 300);
});

test('(a) buildPenjahitMonthRows terbaru dulu dengan akumulasi per baris tetap benar', () => {
  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-08', target_monthly: 100, realisasiMonthly: 30 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-06', target_monthly: 200, realisasiMonthly: 50 }),
    tjtRow({ nama: 'Suwati', bulan_tahun: '2026-07', target_monthly: 999, realisasiMonthly: 999 }),
  ];
  const out = buildPenjahitMonthRows(rows, 'Sidik');
  assert.deepEqual(out.map((r) => r.bulan), ['2026-08', '2026-06'], 'terbaru dulu');
  assert.deepEqual(
    out.map((r) => r.targetAccum),
    [300, 200],
    'nilai akumulasi tetap tumpukan menaik (Agustus 300, Juni 200)',
  );
  assert.deepEqual(out.map((r) => r.realisasiAccum), [80, 50]);
  assert.equal(out[0].kurangAccum, 220);
});

test('(a) teks Inggris DB: kronologis via monthKey, BUKAN abjad', () => {
  // Prasyarat bukti: abjad mentah memang berbeda dari kronologis untuk data ini.
  const abjad = ['September 2026', 'February 2026', 'December 2026', 'January 2026']
    .slice()
    .sort((a, b) => a.localeCompare(b));
  assert.deepEqual(
    abjad,
    ['December 2026', 'February 2026', 'January 2026', 'September 2026'],
    'abjad menaruh Desember pertama dan September terakhir',
  );
  assert.equal(monthKey('December 2026'), '2026-12');
  assert.equal(monthKey('September 2026'), '2026-09');

  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: 'September 2026', target_monthly: 300 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: 'February 2026', target_monthly: 200 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: 'December 2026', target_monthly: 400 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: 'January 2026', target_monthly: 100 }),
  ];
  const agg = buildMonthAggregates(rows);
  assert.deepEqual(
    agg.map((m) => m.bulan),
    ['December 2026', 'September 2026', 'February 2026', 'January 2026'],
    'terbaru dulu secara kronologis',
  );
  assert.notDeepEqual(
    agg.map((m) => m.bulan),
    [...abjad].reverse(),
    'bukan sekadar abjad dibalik (itu menaruh September pertama)',
  );
  const perBulan = new Map(agg.map((m) => [m.bulan, m]));
  assert.equal(perBulan.get('January 2026')?.targetAccum, 100);
  assert.equal(perBulan.get('February 2026')?.targetAccum, 300);
  assert.equal(perBulan.get('September 2026')?.targetAccum, 600);
  assert.equal(perBulan.get('December 2026')?.targetAccum, 1000, 'total akhir waktu');
});

test('(a) bulan tak dikenal tetap di akhir dengan urutan stabil', () => {
  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-07', target_monthly: 200 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: 'bulan-aneh', target_monthly: 999 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-06', target_monthly: 100 }),
  ];
  const agg = buildMonthAggregates(rows);
  assert.deepEqual(
    agg.map((m) => m.bulan),
    ['2026-07', '2026-06', 'bulan-aneh'],
    'bulan tak dikenal di dasar tabel, bukan paling atas',
  );
  // Akumulasi bulan dikenal tidak berubah oleh adanya bulan tak dikenal di akhir.
  const perBulan = new Map(agg.map((m) => [m.bulan, m]));
  assert.equal(perBulan.get('2026-06')?.targetAccum, 100);
  assert.equal(perBulan.get('2026-07')?.targetAccum, 300);
});

test('(a) salinan grafik kronologisMenaik menaik kembali dengan akumulasi monoton', () => {
  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-08', target_monthly: 100, realisasiMonthly: 30 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-06', target_monthly: 200, realisasiMonthly: 50 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-07', target_monthly: 100, realisasiMonthly: 20 }),
  ];
  const untukTabel = buildMonthAggregates(rows);
  const untukGrafik = kronologisMenaik(untukTabel);
  assert.deepEqual(
    untukGrafik.map((m) => m.bulan),
    ['2026-06', '2026-07', '2026-08'],
    'grafik tetap kiri->kanan kronologis',
  );
  assert.deepEqual(untukGrafik.map((m) => m.targetAccum), [200, 300, 400]);
  assert.deepEqual(untukGrafik.map((m) => m.realisasiAccum), [50, 70, 100]);
  // Helper tidak memutasi array tabel.
  assert.deepEqual(untukTabel.map((m) => m.bulan), ['2026-08', '2026-07', '2026-06']);

  const penjahit = buildPenjahitMonthRows(rows, 'Sidik');
  assert.deepEqual(
    kronologisMenaik(penjahit).map((r) => r.bulan),
    ['2026-06', '2026-07', '2026-08'],
  );
});

// ===== (b) CSV bulan terbaru dulu =====

test('(b) CSV per bulan terbaru dulu mengikuti urutan tabel', () => {
  const rows = [
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-06', target_monthly: 100, realisasiMonthly: 10 }),
    tjtRow({ nama: 'Suwati', bulan_tahun: '2026-08', target_monthly: 100, realisasiMonthly: 20 }),
    tjtRow({ nama: 'Sidik', bulan_tahun: '2026-07', target_monthly: 100, realisasiMonthly: 30 }),
  ];
  const lines = targetJahitReportToCsv(rows, 'bulan', false).split('\r\n');
  assert.ok(lines[1].includes('"Agustus 2026"'), `baris 1 harus terbaru: ${lines[1]}`);
  assert.ok(lines[2].includes('"Juli 2026"'), `baris 2: ${lines[2]}`);
  assert.ok(lines[3].includes('"Juni 2026"'), `baris 3: ${lines[3]}`);
  assert.ok(lines[lines.length - 1].includes('"TOTAL"'), 'TOTAL tetap terakhir');
});

// ===== (c) Complain Summary terbaru dulu =====

test('(c) complain summary bulan terbaru dulu, PIC alfabet di dalam bulan', () => {
  const hasil = buildComplainSummary([
    { tanggal: '2026-09-24', pic: 'Suwati', pcs: 1, potonganPerPcs: 5000 },
    { tanggal: '2026-10-02', pic: 'Iman', pcs: 1, potonganPerPcs: 7000 },
    { tanggal: '2026-10-01', pic: 'Suwati', pcs: 2, potonganPerPcs: 3000 },
    { tanggal: '2026-09-01', pic: 'Iman', pcs: 1, potonganPerPcs: 1000 },
  ]);
  assert.deepEqual(
    hasil.map((r) => `${r.bulan} ${r.pic}`),
    ['2026-10 Iman', '2026-10 Suwati', '2026-09 Iman', '2026-09 Suwati'],
    'bulan menurun kronologis; di dalam bulan PIC alfabet; kolom Bulan tidak melompat',
  );
  // Nilai tidak berubah oleh urutan baru.
  assert.equal(hasil.find((r) => r.bulan === '2026-10' && r.pic === 'Suwati')?.totalPotongan, 6000);
  assert.equal(hasil.find((r) => r.bulan === '2026-09' && r.pic === 'Iman')?.totalPotongan, 1000);
});

// ===== Profit & Loss: lib tetap menaik, opsi dropdown terbaru dulu =====

test('profitLoss: months tetap kronologis menaik, monthOptions terbaru dulu', () => {
  const months = buildProfitLossMonths(
    [],
    [
      { invoiceDate: '2026-12-01', totalAmount: 3 },
      { invoiceDate: '2026-01-01', totalAmount: 1 },
      { invoiceDate: '2026-08-01', totalAmount: 2 },
      { invoiceDate: '2025-11-01', totalAmount: 0 },
    ],
  );
  assert.deepEqual(
    months.map((m) => m.month),
    ['2025-11', '2026-01', '2026-08', '2026-12'],
    'sumbu waktu grafik tetap menaik lintas tahun',
  );
  assert.deepEqual(
    monthOptions(months).map((o) => o.value),
    ['2026-12', '2026-08', '2026-01', '2025-11'],
    'dropdown bulan terbaru dulu secara kronologis',
  );
  // Tab Bulanan di halaman memakai salinan terbalik dari array menaik ini;
  // BarChart tetap membaca array menaiknya. Keduanya dikunci di sini sebagai
  // kontrak urutan, tanpa mengubah `months` aslinya.
  assert.deepEqual(
    [...months].reverse().map((m) => m.month),
    ['2026-12', '2026-08', '2026-01', '2025-11'],
  );
  assert.deepEqual(
    months.map((m) => m.month),
    ['2025-11', '2026-01', '2026-08', '2026-12'],
    'array sumber tidak dimutasi oleh pembalikan tampilan',
  );
});
