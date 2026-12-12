import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countWorkdays,
  enrichTargetRows,
  sewingDirectRealisasiCost,
} from '../src/lib/targetCompute.ts';
import { buildSalaryLookup } from '../src/lib/staffSalary.ts';
import type { TargetJahitRow } from '../src/services/targetJahit.ts';
import type { TargetJahitDetailRow } from '../src/services/targetJahitDetail.ts';
import type { SewingRecord } from '../src/types/pipeline.ts';
import type { WorkOrderDesignIdentity } from '../src/lib/targetDetailIdentity.ts';

// Spec user (2026-12-12):
//   2. Target Cost / Posisi = gaji expense bulan itu.
//   3. Realisasi Monthly = pcs yang dijahit orang itu dari laporan sewing;
//      Realisasi Cost / Posisi = pcs × harga jahit produknya.
//   4. Target Daily = gaji bulan itu ÷ hari kerja efektif bulan itu.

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
const TODAY = new Date(2026, 9, 20); // 20 Oct 2026 — bulan berjalan

test('gaji expense (nama Excel) mengisi Target Cost / Posisi baris register', () => {
  // vendor_name live: "Arif Budiman"; baris target: "Arief Budiman".
  const salaries = buildSalaryLookup([
    { staffName: 'Arif Budiman', staffId: 7, entryDate: '2026-10-05', amount: 2_800_000 },
  ]);
  const [row] = enrichTargetRows([targetRow()], [], design, prices, [], [], TODAY, salaries);
  assert.equal(row.salaryAmount, 2_800_000);
  assert.equal(row.target_cost_posisi, 2_800_000);
});

test('Target Daily = gaji / hari kerja efektif bulan itu, bukan targetMonthly / hari', () => {
  const salaries = buildSalaryLookup([
    { staffName: 'Arief Budiman', entryDate: '2026-10-05', amount: 2_800_000 },
  ]);
  const [row] = enrichTargetRows([targetRow()], [], design, prices, [], [], TODAY, salaries);
  const workdays = countWorkdays('2026-10', []);
  assert.ok(workdays > 0);
  assert.equal(row.totalHariKerja, workdays);
  assert.equal(row.targetDaily, 2_800_000 / workdays);
  // Rumus lama (targetMonthly/hari) akan menghasilkan angka lain:
  assert.notEqual(row.targetDaily, 1000 / workdays);
});

test('Target Daily 0 dan salary null bila gaji bulan itu belum diinput', () => {
  const salaries = buildSalaryLookup([
    { staffName: 'Arief Budiman', entryDate: '2026-09-05', amount: 2_800_000 },
  ]);
  const [row] = enrichTargetRows([targetRow()], [], design, prices, [], [], TODAY, salaries);
  assert.equal(row.salaryAmount, null);
  assert.equal(row.target_cost_posisi, 0);
  assert.equal(row.targetDaily, 0);
});

test('hari kerja efektif berkurang oleh libur manual (daftar_libur)', () => {
  const salaries = buildSalaryLookup([
    { staffName: 'Arief Budiman', entryDate: '2026-10-05', amount: 2_600_000 },
  ]);
  const [tanpaLibur] = enrichTargetRows([targetRow()], [], design, prices, [], [], TODAY, salaries);
  // 2026-10-05 adalah Senin — menjadikannya libur mengurangi denominator.
  const [denganLibur] = enrichTargetRows(
    [targetRow()], [], design, prices, [], ['2026-10-05'], TODAY, salaries,
  );
  assert.equal(denganLibur.totalHariKerja, tanpaLibur.totalHariKerja - 1);
  assert.equal(denganLibur.targetDaily, 2_600_000 / denganLibur.totalHariKerja);
  assert.ok(denganLibur.targetDaily > tanpaLibur.targetDaily);
});

test('Realisasi Monthly = pcs laporan sewing orang itu di bulan itu (prefix YYYY-MM)', () => {
  const rows = enrichTargetRows(
    [targetRow()],
    [
      sewing({ id: 'a', qtySelesai: 10, tanggalLaporan: '2026-10-01' }),
      sewing({ id: 'b', qtySelesai: 5, tanggalLaporan: '2026-10-31' }),
      sewing({ id: 'c', qtySelesai: 99, tanggalLaporan: '2026-09-30' }),
      sewing({ id: 'd', qtySelesai: 77, picPenjahit: 'Orang Lain', tanggalLaporan: '2026-10-10' }),
    ],
    design, prices, [], [], TODAY,
    buildSalaryLookup([]),
  );
  assert.equal(rows[0].realisasiMonthly, 15);
  assert.equal(rows[0].progressMonthly, 15 / 1000);
});

test('tanpa rincian desain: Realisasi Cost = Σ sewing × tarif (jalur langsung)', () => {
  // Keadaan live: target_jahit_detail kosong (0 baris) — jalur lama selalu 0.
  const rows = enrichTargetRows(
    [targetRow()],
    [
      sewing({ id: 'a', qtySelesai: 10 }),
      sewing({ id: 'b', qtySelesai: 5 }),
      sewing({ id: 'c', qtySelesai: 99, tanggalLaporan: '2026-09-30' }),
    ],
    design, prices, [], [], TODAY,
    buildSalaryLookup([]),
  );
  // 15 pcs × (jahit 5000 + obras 1000 lewat productNote PN-001)
  assert.equal(rows[0].realisasiCostPosisi, 15 * 6000);
});

test('jalur langsung memakai peta tarif per work order bila tersedia', () => {
  const byWorkOrder = new Map<string, number>([['WO-1', 7000]]);
  const rows = enrichTargetRows(
    [targetRow()],
    [sewing({ qtySelesai: 3 })],
    design, prices, [], [], TODAY,
    buildSalaryLookup([]),
    byWorkOrder,
  );
  assert.equal(rows[0].realisasiCostPosisi, 3 * 7000);
});

test('dengan rincian desain: jalur per-desain tetap dipakai, tanpa dobel hitung', () => {
  const details: TargetJahitDetailRow[] = [{
    id: 11,
    targetJahitId: 1,
    productNote: 'PN-001',
    product: 'Kemeja',
    warna: 'Hitam',
    qtyTarget: 100,
    qtyRealisasi: 0,
    hargaJahit: 4000,
    hargaObras: 2000,
  }];
  const rows = enrichTargetRows(
    [targetRow()],
    // 10 pcs di WO-1 (PN-001/Kemeja/Hitam) — cocok presisi dengan detail.
    [sewing({ qtySelesai: 10 })],
    design, prices, details, [], TODAY,
    buildSalaryLookup([]),
    new Map([['WO-1', 999_999]]), // tarif langsung SENGAJA beda: harus diabaikan
  );
  // Per-desain: 10 × (4000+2000) harga tersimpan di detail. BUKAN 10×999999,
  // dan bukan jumlah keduanya.
  assert.equal(rows[0].realisasiCostPosisi, 60_000);
});

test('record sewing tanpa tarif dikenal menyumbang 0 ke cost, bukan NaN', () => {
  const rows = enrichTargetRows(
    [targetRow()],
    [sewing({ qtySelesai: 10, workOrderId: 'WO-TAK-DIKENAL' })],
    design, {}, [], [], TODAY,
    buildSalaryLookup([]),
  );
  assert.equal(rows[0].realisasiMonthly, 10, 'pcs tetap terhitung');
  assert.equal(rows[0].realisasiCostPosisi, 0);
  assert.ok(Number.isFinite(rows[0].realisasiCostPosisi));
});

test('sewingDirectRealisasiCost: bulan kosong dan orang lain menghasilkan 0', () => {
  assert.equal(sewingDirectRealisasiCost([sewing()], 'Arief Budiman', '', design, prices), 0);
  assert.equal(sewingDirectRealisasiCost([sewing()], 'Bukan Dia', '2026-10', design, prices), 0);
  assert.equal(sewingDirectRealisasiCost([sewing({ qtySelesai: 2 })], 'Arief Budiman', '2026-10', design, prices), 12_000);
});

test('Target Ngebut tetap dari sisa target pcs / sisa hari (tidak berubah)', () => {
  const salaries = buildSalaryLookup([
    { staffName: 'Arief Budiman', entryDate: '2026-10-05', amount: 2_800_000 },
  ]);
  const [row] = enrichTargetRows(
    [targetRow()],
    [sewing({ qtySelesai: 100 })],
    design, prices, [], [], TODAY, salaries,
  );
  assert.ok(row.sisaHari > 0);
  assert.equal(row.targetNgebutHari, Math.ceil(Math.max(0, 1000 - 100) / row.sisaHari));
});
