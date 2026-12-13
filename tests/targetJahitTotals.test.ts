import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPersonAccumTotals,
  enrichTargetRows,
  sortTargetRowsDescendingByMonth,
  type EnrichedTargetRow,
} from '../src/lib/targetCompute.ts';
import { buildSalaryLookup } from '../src/lib/staffSalary.ts';
import type { TargetJahitRow } from '../src/services/targetJahit.ts';
import type { SewingRecord } from '../src/types/pipeline.ts';
import type { WorkOrderDesignIdentity } from '../src/lib/targetDetailIdentity.ts';

// Total Akumulasi per Penjahit: satu baris per orang, nilainya adalah
// akumulasi AKHIR orang itu (baris bulan terakhirnya) — BUKAN jumlah semua
// baris bulanan (baris bulanan sudah kumulatif, menjumlahkannya lagi dobel
// hitung). Diuji lewat jalur nyata `enrichTargetRows` supaya tidak ada
// fixture akumulasi yang dikarang di sini.

function targetRow(over: Partial<TargetJahitRow> = {}): TargetJahitRow {
  return {
    id: 1,
    bulan_tahun: '2026-01',
    nama: 'Arief Budiman',
    posisi: 'Penjahit',
    total_hari_kerja: 0,
    hari_kerja_hari_ini: 0,
    sisa_hari: 0,
    target_daily: 0,
    target_ngebut_hari: 0,
    target_monthly: 100,
    realisasi_monthly: 0,
    sisa_target_monthly: 0,
    progress_monthly: 0,
    status_final: null,
    target_cost_posisi: 0,
    realisasi_cost_posisi: 0,
    target_accum: 0,
    realisasi_accum: 0,
    selisih_accum: 0,
    target_ngebut_hari_akumulasi: 0,
    progress_accum: 0,
    status_final_akumulasi: null,
    benefit_per_pcs: null,
    ...over,
  } as TargetJahitRow;
}

let seq = 0;
function sewingFor(person: string, ym: string, qty: number): SewingRecord {
  seq += 1;
  return {
    id: `SR-${seq}`,
    workOrderId: 'WO-1',
    workCode: 'WC-1',
    picPenjahit: person,
    qtySelesai: qty,
    tanggalLaporan: `${ym}-05`,
    inputBy: 'tester',
    inputAt: `${ym}-05T08:00:00Z`,
  } as SewingRecord;
}

const design = new Map<string, WorkOrderDesignIdentity>([
  ['WO-1', { productNote: 'PN-001', product: 'Kemeja', warna: 'Hitam' }],
]);
const prices = { 'pn-001': { jahit: 5000, obras: 1000 } };
// "Hari ini" jauh setelah bulan-bulan fixture (Jan–Mar 2026 semua lampau),
// supaya status final akumulasi mengikuti cabang lampau finalStatus.
const TODAY = new Date(2026, 9, 20);

function enrich(rows: TargetJahitRow[], sewing: SewingRecord[]): EnrichedTargetRow[] {
  return sortTargetRowsDescendingByMonth(
    enrichTargetRows(rows, sewing, design, prices, [], [], TODAY, buildSalaryLookup([])),
  );
}

// `buildPersonAccumTotals` memakai `new Date()` secara default (sama seperti
// halaman), jadi TANPA parameter today hasil statusnya bergantung tanggal
// jalan mesin yang menjalankan test. Semua panggilan di file ini melewatkan
// TODAY eksplisit supaya deterministik kapan pun test dijalankan — pola yang
// sama dengan `enrichTargetRows(..., today, ...)` di test lain.
function totalsOf(rows: EnrichedTargetRow[]): ReturnType<typeof buildPersonAccumTotals> {
  return buildPersonAccumTotals(rows, TODAY);
}

test('2 orang × 3 bulan → 2 baris total, nilai = akumulasi baris terakhir (bukan jumlah semua baris)', () => {
  const rows = [
    targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 100 }),
    targetRow({ id: 2, nama: 'Arief Budiman', bulan_tahun: '2026-02', target_monthly: 200 }),
    targetRow({ id: 3, nama: 'Arief Budiman', bulan_tahun: '2026-03', target_monthly: 300 }),
    targetRow({ id: 4, nama: 'Budi Santoso', bulan_tahun: '2026-01', target_monthly: 50 }),
    targetRow({ id: 5, nama: 'Budi Santoso', bulan_tahun: '2026-02', target_monthly: 50 }),
    targetRow({ id: 6, nama: 'Budi Santoso', bulan_tahun: '2026-03', target_monthly: 50 }),
  ];
  const sewing = [
    sewingFor('Arief Budiman', '2026-01', 10),
    sewingFor('Arief Budiman', '2026-02', 20),
    sewingFor('Arief Budiman', '2026-03', 30),
    sewingFor('Budi Santoso', '2026-01', 5),
    sewingFor('Budi Santoso', '2026-02', 5),
    sewingFor('Budi Santoso', '2026-03', 5),
  ];
  const enriched = enrich(rows, sewing);
  const totals = totalsOf(enriched);

  assert.equal(totals.length, 2, 'satu baris per penjahit, bukan per bulan');

  const arief = totals.find((t) => t.nama === 'Arief Budiman')!;
  // Akumulasi akhir Arief = 100+200+300 = 600 target, 10+20+30 = 60 realisasi.
  // Menjumlahkan semua baris bulanan akan menghasilkan 100+300+600 = 1000 —
  // nilai yang salah ini dipin sebagai bukti anti-dobel-hitung.
  assert.equal(arief.totalTarget, 600);
  assert.notEqual(arief.totalTarget, 1000, 'bukan jumlah nilai akumulasi semua baris bulanan');
  assert.equal(arief.totalRealisasi, 60);
  assert.notEqual(arief.totalRealisasi, 100, '10 + 30 + 60 (jumlah baris kumulatif) adalah dobel hitung');

  const budi = totals.find((t) => t.nama === 'Budi Santoso')!;
  assert.equal(budi.totalTarget, 150);
  assert.equal(budi.totalRealisasi, 15);
});

test('selisih = realisasi − target dan progress = realisasi/target', () => {
  const totals = totalsOf(enrich(
    [
      targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 100 }),
      targetRow({ id: 2, nama: 'Arief Budiman', bulan_tahun: '2026-02', target_monthly: 100 }),
    ],
    [sewingFor('Arief Budiman', '2026-01', 50), sewingFor('Arief Budiman', '2026-02', 100)],
  ));
  assert.equal(totals.length, 1);
  assert.equal(totals[0].totalTarget, 200);
  assert.equal(totals[0].totalRealisasi, 150);
  assert.equal(totals[0].selisih, 150 - 200, 'selisihAccum = realisasiAccum − targetAccum');
  assert.equal(totals[0].progress, 150 / 200);
});

test('status final akumulasi mengikuti finalStatus dari bulan terakhir orang itu', () => {
  const tercapai = totalsOf(enrich(
    [targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 100 })],
    [sewingFor('Arief Budiman', '2026-01', 120)],
  ));
  assert.equal(tercapai[0].statusFinalAkumulasi, 'Tercapai', 'bulan lampau & realisasi ≥ target');

  const tidakTercapai = totalsOf(enrich(
    [targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 100 })],
    [sewingFor('Arief Budiman', '2026-01', 80)],
  ));
  assert.equal(tidakTercapai[0].statusFinalAkumulasi, 'Tidak Tercapai', 'bulan lampau & realisasi < target');

  const berjalan = totalsOf(
    enrichTargetRows(
      [targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-10', target_monthly: 100 })],
      [sewingFor('Arief Budiman', '2026-10', 10)],
      design, prices, [], [], TODAY, buildSalaryLookup([]),
    ),
  );
  assert.equal(berjalan[0].statusFinalAkumulasi, 'Berjalan', 'bulan terakhir = bulan berjalan (Okt 2026 vs TODAY)');
});

test('orang dengan 1 bulan saja → total = akumulasi baris tunggal itu', () => {
  const totals = totalsOf(enrich(
    [targetRow({ id: 1, nama: 'Citra Lestari', posisi: 'Finishing', bulan_tahun: '2026-02', target_monthly: 250 })],
    [sewingFor('Citra Lestari', '2026-02', 200)],
  ));
  assert.equal(totals.length, 1);
  assert.equal(totals[0].nama, 'Citra Lestari');
  assert.equal(totals[0].posisi, 'Finishing');
  assert.equal(totals[0].totalTarget, 250);
  assert.equal(totals[0].totalRealisasi, 200);
  assert.equal(totals[0].selisih, -50);
  assert.equal(totals[0].progress, 200 / 250);
});

test('posisi mengikuti baris terakhir orang itu; urutan = kemunculan pertama di input (bukan alfabet)', () => {
  // Input adalah urutan TAMPIL halaman: bulan terbaru dulu, dan seri bulan
  // yang sama diurutkan nama alfabet oleh `sortTargetRowsDescendingByMonth`
  // — jadi kemunculan pertama Arief (Mar) mendahului Zeta (Mar) di input.
  // Yang dipin di sini: fungsi memakai urutan kemunculan itu apa adanya
  // (TIDAK mengurut ulang alfabet sendiri — hasil alfabet murni akan
  // menaruh Arief duluan juga, jadi buktinya ada di test kemunculan di
  // bawah dengan input yang sengaja tidak alfabet).
  const totals = totalsOf(enrich(
    [
      targetRow({ id: 1, nama: 'Zeta Orang', bulan_tahun: '2026-01', target_monthly: 100 }),
      targetRow({ id: 2, nama: 'Zeta Orang', bulan_tahun: '2026-03', posisi: 'Leader', target_monthly: 100 }),
      targetRow({ id: 3, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 100 }),
      targetRow({ id: 4, nama: 'Arief Budiman', bulan_tahun: '2026-03', target_monthly: 100 }),
    ],
    [],
  ));
  assert.deepEqual(totals.map((t) => t.nama), ['Arief Budiman', 'Zeta Orang'], 'urutan kemunculan pertama di input tampilan');
  const zeta = totals.find((t) => t.nama === 'Zeta Orang')!;
  assert.equal(zeta.posisi, 'Leader', 'posisi dari baris bulan terakhir orang itu (Mar), bukan baris pertama');
  assert.equal(zeta.totalTarget, 200);
});

test('urutan hasil mengikuti kemunculan pertama, BUKAN alfabet, dan bulan terakhir ditentukan monthKey', () => {
  // Baris mentah (sudah ter-enrich) disusun manual agar urutan input bisa
  // sengaja terbalik alfabet: Zeta muncul duluan. Fungsi tidak boleh
  // mengurutkan ulang.
  const base = {
    totalHariKerja: 0, hariKerjaHariIni: 0, sisaHari: 0, targetDaily: 0,
    targetNgebutHari: 0, realisasiMonthly: 0, sisaTargetMonthly: 0,
    progressMonthly: 0, realisasiCostPosisi: 0, selisihCostPosisi: null,
    targetNgebutHariAkumulasi: 0, extraProduction: 0, benefitAmount: 0,
    salaryAmount: null, statusFinal: 'Berjalan',
  } as const;
  const zetaJan = {
    ...base, id: 1, bulan_tahun: '2026-01', nama: 'Zeta Orang', posisi: 'Penjahit',
    targetAccum: 100, realisasiAccum: 10, selisihAccum: -90, progressAccum: 0.1,
    statusFinalAkumulasi: 'Tidak Tercapai',
  } as unknown as EnrichedTargetRow;
  const zetaMar = {
    ...zetaJan, id: 2, bulan_tahun: '2026-03', posisi: 'Leader',
    targetAccum: 300, realisasiAccum: 160, selisihAccum: -140, progressAccum: 160 / 300,
  } as unknown as EnrichedTargetRow;
  const ariefFeb = {
    ...zetaJan, id: 3, bulan_tahun: '2026-02', nama: 'Arief Budiman', posisi: 'Penjahit',
    targetAccum: 200, realisasiAccum: 200, selisihAccum: 0, progressAccum: 1,
    statusFinalAkumulasi: 'Tercapai',
  } as unknown as EnrichedTargetRow;

  const totals = totalsOf([zetaMar, ariefFeb, zetaJan]);
  assert.deepEqual(totals.map((t) => t.nama), ['Zeta Orang', 'Arief Budiman'], 'Zeta duluan karena muncul duluan — bukan alfabet');
  assert.equal(totals[0].posisi, 'Leader', 'bulan terakhir (Mar) walau baris Jan muncul belakangan di input');
  assert.equal(totals[0].totalTarget, 300, 'nilai akumulasi baris Mar, bukan penjumlahan baris');
  assert.equal(totals[0].totalRealisasi, 160);
  assert.equal(totals[1].totalTarget, 200);
});

test('target total 0 → progress 0 (bukan NaN/Infinity)', () => {
  const totals = totalsOf(enrich(
    [targetRow({ id: 1, nama: 'Arief Budiman', bulan_tahun: '2026-01', target_monthly: 0 })],
    [sewingFor('Arief Budiman', '2026-01', 10)],
  ));
  assert.equal(totals[0].totalTarget, 0);
  assert.equal(totals[0].progress, 0);
  assert.equal(totals[0].selisih, 10);
});
