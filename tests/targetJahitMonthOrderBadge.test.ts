import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  enrichTargetRows,
  sortTargetRowsDescendingByMonth,
  POSISI_TONE,
  posisiTone,
  guardSettlementMonth,
} from '../src/lib/targetCompute.ts';
import { buildSalaryLookup } from '../src/lib/staffSalary.ts';
import type { TargetJahitRow } from '../src/services/targetJahit.ts';
import type { SewingRecord } from '../src/types/pipeline.ts';
import type { WorkOrderDesignIdentity } from '../src/lib/targetDetailIdentity.ts';

// Target Jahit: (A) Bulan Tahun terbaru di atas (Des 2026 → Jan 2025),
// kronologis 'YYYY-MM', BUKAN alfabet nama bulan, dan BUKAN mengubah
// akumulasi internal; (B) badge Posisi sama dengan Contact/KaryawanTab
// (Leader=blue, Penjahit=amber, Finishing=violet); (C) overlay RPC tidak
// mengosongkan hitungan klien dengan 0.
//
// Catatan jujur soal warna: user mendeskripsikan "Penjahit=amber (hijau)",
// "Finishing=violet (biru)" — tapi tone `amber` di `softBadgeClass` adalah
// kuning-oranye (`bg-amber-50`/`text-amber-700`, lihat tableStyles) dan
// `violet` adalah ungu muda (`bg-violet-50`/`text-violet-700`). Yang harus
// SAMA adalah warna TAMPILAN-nya dengan Contact, jadi peta di bawah sama
// persis dengan `POSISI_BADGE` di KaryawanTab.tsx:59-63 — bukan menebak
// warna lain dari deskripsi lisan. Test sumber di bawah mengunci itu.

function targetRow(over: Partial<TargetJahitRow> = {}): TargetJahitRow {
  return {
    id: 1,
    bulan_tahun: '2026-10',
    nama: 'Arief Budiman',
    posisi: 'Penjahit',
    total_hari_kerja: 0,
    hari_kerja_hari_ini: 0,
    sisa_hari: 0,
    target_daily: 0,
    target_ngebut_hari: 0,
    target_monthly: 1000,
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

function sewing(over: Partial<SewingRecord> = {}): SewingRecord {
  return {
    id: 'SR-1',
    workOrderId: 'WO-1',
    workCode: 'WC-1',
    picPenjahit: 'Arief Budiman',
    qtySelesai: 10,
    tanggalLaporan: '2026-10-05',
    inputBy: 'tester',
    inputAt: '2026-10-05T08:00:00Z',
    ...over,
  };
}

const design = new Map<string, WorkOrderDesignIdentity>([
  ['WO-1', { productNote: 'PN-001', product: 'Kemeja', warna: 'Hitam' }],
]);
const prices = { 'pn-001': { jahit: 5000, obras: 1000 } };
const TODAY = new Date(2026, 11, 15); // 15 Des 2026

test('(A) enrich ascending (akumulasi dari awal) lalu tampil descending: Des 2026 atas, Jan 2025 bawah', () => {
  const rows = enrichTargetRows(
    [
      targetRow({ id: 3, bulan_tahun: '2026-12', nama: 'Arief Budiman', target_monthly: 3000 }),
      targetRow({ id: 1, bulan_tahun: '2025-01', nama: 'Arief Budiman', target_monthly: 1000 }),
      targetRow({ id: 2, bulan_tahun: '2025-06', nama: 'Arief Budiman', target_monthly: 2000 }),
    ],
    [
      sewing({ id: 'jan', qtySelesai: 100, tanggalLaporan: '2025-01-10' }),
      sewing({ id: 'jun', qtySelesai: 200, tanggalLaporan: '2025-06-10' }),
      sewing({ id: 'dec', qtySelesai: 300, tanggalLaporan: '2026-12-10' }),
    ],
    design, prices, [], [], TODAY,
    buildSalaryLookup([]),
  );

  // Internal enrichment tetap ascending (Jan 2025 pertama) — akumulasi
  // dihitung dari bulan paling awal.
  assert.deepEqual(rows.map((r) => r.bulan_tahun), ['2025-01', '2025-06', '2026-12']);
  assert.deepEqual(rows.map((r) => r.targetAccum), [1000, 3000, 6000]);
  assert.deepEqual(rows.map((r) => r.realisasiAccum), [100, 300, 600]);
  assert.deepEqual(rows.map((r) => r.realisasiMonthly), [100, 200, 300]);

  // Urutan TAMPIL: terbaru paling atas, kronologis 'YYYY-MM'.
  const shown = sortTargetRowsDescendingByMonth(rows);
  assert.deepEqual(shown.map((r) => r.bulan_tahun), ['2026-12', '2025-06', '2025-01']);
  // Nilai akumulasi per baris TIDAK berubah karena dibalik di layar.
  assert.deepEqual(shown.map((r) => r.targetAccum), [6000, 3000, 1000]);
  assert.deepEqual(shown.map((r) => r.realisasiAccum), [600, 300, 100]);
  assert.deepEqual(shown.map((r) => r.selisihAccum), [-5400, -2700, -900]);

  // Sorting tidak memutasi array asal.
  assert.deepEqual(rows.map((r) => r.bulan_tahun), ['2025-01', '2025-06', '2026-12']);
});

test('(A) descending kronologis YYYY-MM, bukan alfabet nama bulan', () => {
  // Alfabet nama bulan: April < Desember < Januari < Juni. Kronologis
  // 'YYYY-MM' harus menang di sini.
  const rows = [
    { bulan_tahun: '2025-01', nama: 'B' },
    { bulan_tahun: '2025-04', nama: 'B' },
    { bulan_tahun: '2025-06', nama: 'A' },
    { bulan_tahun: '2026-12', nama: 'A' },
  ];
  assert.deepEqual(
    sortTargetRowsDescendingByMonth(rows).map((r) => r.bulan_tahun),
    ['2026-12', '2025-06', '2025-04', '2025-01'],
  );
  // Seri bulan yang sama: nama alfabet (stabil).
  assert.deepEqual(
    sortTargetRowsDescendingByMonth([
      { bulan_tahun: '2026-12', nama: 'Zulaika' },
      { bulan_tahun: '2026-12', nama: 'Arief' },
    ]).map((r) => r.nama),
    ['Arief', 'Zulaika'],
  );
});

test('(A) descending kronologis lintas format: November 2026 > April 2026 > 2026-11 seri lalu nama, akumulasi per baris TIDAK berubah', () => {
  // Teks Inggris dari DB live vs YYYY-MM: localeCompare mentah mengurutkan
  // secara abjad/format, bukan waktu — November harus PALING BARU.
  const rows = sortTargetRowsDescendingByMonth([
    { bulan_tahun: 'April 2026', nama: 'Arief Budiman' },
    { bulan_tahun: '2026-11', nama: 'Zulaika' },
    { bulan_tahun: 'November 2026', nama: 'Arief Budiman' },
    { bulan_tahun: '2026-05', nama: 'Arief Budiman' },
  ]);
  assert.deepEqual(
    rows.map((r) => r.bulan_tahun),
    // 2026-11 seri (teks & YYYY-MM kunci sama) → nama alfabet; lalu 2026-05; lalu April.
    ['November 2026', '2026-11', '2026-05', 'April 2026'],
  );

  // Akumulasi internal tetap naik dari bulan paling awal walau tampilan
  // dibalik: enrich mengurutkan ascending via monthKey, lalu descending
  // hanya membalik posisi layar.
  const enriched = enrichTargetRows(
    [
      targetRow({ id: 3, bulan_tahun: 'November 2026', nama: 'Arief Budiman', target_monthly: 3000 }),
      targetRow({ id: 1, bulan_tahun: 'April 2026', nama: 'Arief Budiman', target_monthly: 1000 }),
      targetRow({ id: 2, bulan_tahun: '2026-05', nama: 'Arief Budiman', target_monthly: 2000 }),
    ],
    [
      sewing({ id: 'apr', qtySelesai: 100, tanggalLaporan: '2026-04-10' }),
      sewing({ id: 'may', qtySelesai: 200, tanggalLaporan: '2026-05-10' }),
      sewing({ id: 'nov', qtySelesai: 300, tanggalLaporan: '2026-11-10' }),
    ],
    design, prices, [], [], TODAY,
    buildSalaryLookup([]),
  );
  assert.deepEqual(enriched.map((r) => r.bulan_tahun), ['April 2026', '2026-05', 'November 2026'], 'internal tetap ascending kronologis');
  assert.deepEqual(enriched.map((r) => r.targetAccum), [1000, 3000, 6000]);
  assert.deepEqual(enriched.map((r) => r.realisasiAccum), [100, 300, 600]);
  assert.deepEqual(enriched.map((r) => r.realisasiMonthly), [100, 200, 300]);

  const shown = sortTargetRowsDescendingByMonth(enriched);
  assert.deepEqual(shown.map((r) => r.bulan_tahun), ['November 2026', '2026-05', 'April 2026']);
  assert.deepEqual(shown.map((r) => r.targetAccum), [6000, 3000, 1000], 'akumulasi per baris tidak berubah karena tampilan dibalik');
  assert.deepEqual(shown.map((r) => r.realisasiAccum), [600, 300, 100]);
});

test('(A) bulan tak dikenal tidak crash dan tenggelam ke bawah; null aman', () => {
  const rows = sortTargetRowsDescendingByMonth([
    { bulan_tahun: 'bukan-bulan', nama: 'A' },
    { bulan_tahun: 'April 2026', nama: 'A' },
    { bulan_tahun: null, nama: 'A' },
    { bulan_tahun: '2026-11', nama: 'A' },
  ] as { bulan_tahun: string | null; nama: string }[]);
  assert.equal(rows[0].bulan_tahun, '2026-11');
  assert.equal(rows[1].bulan_tahun, 'April 2026');
  assert.deepEqual(rows.slice(2).map((r) => r.bulan_tahun), ['bukan-bulan', null]);
});

test('(A) halaman mengurutkan descending SEBELUM applyFilters/applySorts (default terbaru di atas, SortButton tetap menang)', () => {
  const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');
  const sortIdx = page.indexOf('sortTargetRowsDescendingByMonth(overlaid)');
  const normalizeIdx = page.indexOf('applySorts(applyFilters(', sortIdx);
  assert.ok(sortIdx > -1, 'helper descending dipakai di allEnriched');
  assert.ok(normalizeIdx > sortIdx, 'descending diterapkan sebelum filter/sort user');
});

test('(B) badge Posisi sama persis dengan Contact/KaryawanTab', () => {
  assert.deepEqual({ ...POSISI_TONE }, { Leader: 'blue', Penjahit: 'amber', Finishing: 'violet' });
  assert.equal(posisiTone('Leader'), 'blue');
  assert.equal(posisiTone('Penjahit'), 'amber');
  assert.equal(posisiTone('Finishing'), 'violet');
  // Tak dikenal/kosong jatuh ke netral slate — jangan menebak warna lain.
  assert.equal(posisiTone('Karyawan'), 'slate');
  assert.equal(posisiTone(' penjahit '), 'slate', 'kapitalisasi Contact memakai kunci eksak');
  assert.equal(posisiTone(null), 'slate');
  assert.equal(posisiTone(''), 'slate');

  // Kunci sumber: peta di halaman HARUS memakai POSISI_TONE yang sama, dan
  // cabang renderCell untuk col.key==='posisi' ada (sebelumnya semua badge
  // non-status jatuh ke 'slate').
  const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /col\.key === 'posisi'\) tone = POSISI_TONE\[s\] \?\? 'slate'/);
  const karyawan = readFileSync(new URL('../src/components/Contact/KaryawanTab.tsx', import.meta.url), 'utf8');
  assert.match(karyawan, /'Leader': 'blue'/);
  assert.match(karyawan, /'Penjahit': 'amber'/);
  assert.match(karyawan, /'Finishing': 'violet'/);
});

// (C) Guard overlay diuji lewat `guardSettlementMonth` (helper murni di
// targetCompute) + kunci sumber bahwa `applySettlementMonths` di service
// mendelegasikan kepadanya. Service sendiri tidak bisa diimpor `node --test`
// karena mengimpor `@/lib/supabase`.

test('(C) guard overlay: actual=0 dari RPC TIDAK mengosongkan realisasi klien (akar screenshot 0)', () => {
  // Baris klien sudah ter-enrich dari laporan sewing: Nov 2026 = 450 pcs.
  const row = { realisasiMonthly: 450, realisasiCostPosisi: 2_700_000, extraProduction: 0, benefitAmount: 0 };
  // Bulan snapshot RPC kosong (actual 0, cost finite 0) — dulu inilah yang
  // menimpa klien menjadi 0 di semua baris.
  const out = guardSettlementMonth(row, { actual: 0, cost: 0, extra: 0, benefit: 0 });
  assert.equal(out.realisasiMonthly, 450, 'actual 0 RPC tidak menimpa hitungan klien > 0');
  assert.equal(out.realisasiCostPosisi, 2_700_000, 'cost 0 RPC tidak menimpa cost klien > 0');

  const svc = readFileSync(new URL('../src/services/staffSettlement.ts', import.meta.url), 'utf8');
  assert.match(svc, /guardSettlementMonth\(row, ?month\)/, 'service mendelegasikan ke guard');
  assert.doesNotMatch(svc, /realisasiMonthly:month\.actual/, 'timpaan buta lama sudah hilang');
});

test('(C) guard overlay: nilai RPC positif tetap menang; baris 0 klien tetap 0', () => {
  const row = { realisasiMonthly: 450, realisasiCostPosisi: 2_700_000, extraProduction: 0, benefitAmount: 0 };
  const won = guardSettlementMonth(row, { actual: 500, cost: 3_000_000, extra: 0, benefit: 0 });
  assert.equal(won.realisasiMonthly, 500);
  assert.equal(won.realisasiCostPosisi, 3_000_000);

  const zero = guardSettlementMonth(
    { ...row, realisasiMonthly: 0, realisasiCostPosisi: 0 },
    { actual: 0, cost: 0, extra: 0, benefit: 0 },
  );
  assert.equal(zero.realisasiMonthly, 0);
  assert.equal(zero.realisasiCostPosisi, 0);
});

test('(C) guard overlay: tanpa bulan RPC yang cocok, klien dipertahankan apa adanya (bukan NaN)', () => {
  const row = { realisasiMonthly: 450, realisasiCostPosisi: 2_700_000, extraProduction: 12, benefitAmount: 60_000 };
  // `monthMonth` undefined = RPC tidak punya bulan itu untuk orang ini
  // (pilihan bulan yang cocok terjadi di service sebelum guard dipanggil).
  const out = guardSettlementMonth(row, undefined);
  assert.equal(out.realisasiMonthly, 450);
  assert.equal(out.realisasiCostPosisi, 2_700_000);
  assert.equal(out.extraProduction, 12);
  assert.equal(out.benefitAmount, 60_000);
  assert.ok(Number.isFinite(out.realisasiCostPosisi));
  // cost null dari RPC juga tidak menimpa.
  const nullCost = guardSettlementMonth(row, { actual: 0, cost: null, extra: null, benefit: null });
  assert.equal(nullCost.realisasiCostPosisi, 2_700_000);
  assert.equal(nullCost.extraProduction, 12);
});
