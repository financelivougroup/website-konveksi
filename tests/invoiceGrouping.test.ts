import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkGroupInvoiceReadiness,
  deriveBillingTypeForGroup,
  invoiceBlockedReason,
  type ProductionCodeVariation,
} from '../src/lib/invoiceGrouping.ts';

// ===== Pabrik data uji =====
let nextId = 0;
/** Satu variasi. Tanpa angka jahit berarti cuttingnya sudah dijahit semua. */
function v(cutting: number, sewing = cutting, finishing = 0): ProductionCodeVariation {
  nextId += 1;
  return { variationId: `v${nextId}`, workOrderId: `wo${nextId}`, cutting, sewing, finishing };
}
const generate = (variations: ProductionCodeVariation[]) =>
  checkGroupInvoiceReadiness(variations, { allowRemaining: true });
const reason = (variations: ProductionCodeVariation[]) => invoiceBlockedReason(generate(variations));

/** Batch 351 pcs dalam 4 variasi; sisa jahitnya diletakkan di variasi terakhir. */
const batch351 = (remaining: number) => [v(100), v(100), v(100), v(51, 51 - remaining)];

// ===== Aturan inti: sisa jahit terhadap total cutting =====

test('3 variasi masih dijahit + 1 selesai → BELUM siap', () => {
  // Invoice pernah terbit 100 pcs begitu satu variasi selesai, padahal 3
  // variasi lain masih dikerjakan.
  const r = generate([v(100, 60), v(100, 70), v(100, 80), v(100)]);
  assert.equal(r.ready, false);
  assert.equal(r.remainingPcs, 90);
});

test('semua selesai dijahit → siap, dan totalPcs = cutting SEMUA variasi', () => {
  const r = checkGroupInvoiceReadiness([v(100), v(100), v(100), v(100)]);
  assert.equal(r.ready, true);
  assert.equal(r.totalPcs, 400);
  assert.equal(r.variationCount, 4);
  assert.equal(r.remainingPcs, 0);
});

test('sisa 30 dari 351 pcs boleh ditagih penuh, sisa 31 dan 51 belum', () => {
  const r = generate(batch351(30));
  assert.equal(r.ready, true);
  assert.equal(r.totalPcs, 351, 'yang ditagih batch penuh, bukan 321 pcs yang sudah dijahit');
  assert.equal(generate(batch351(31)).ready, false);
  assert.equal(generate(batch351(51)).ready, false);
});

test('sisa dijumlah dari semua variasi, bukan diperiksa satu per satu', () => {
  assert.equal(generate([v(100, 85), v(100, 85)]).ready, true);
  assert.equal(generate([v(100, 85), v(100, 84)]).ready, false);
});

test('tanpa allowRemaining, satu pcs yang belum dijahit menahan invoice', () => {
  assert.equal(checkGroupInvoiceReadiness(batch351(1)).ready, false);
  assert.equal(checkGroupInvoiceReadiness(batch351(0)).ready, true);
});

test('batch 60 pcs harus selesai dijahit semua, 61 pcs sudah boleh bersisa 30', () => {
  assert.equal(generate([v(60, 30)]).ready, false);
  assert.equal(generate([v(60, 59)]).ready, false);
  assert.equal(generate([v(60)]).ready, true);
  assert.equal(generate([v(61, 31)]).ready, true);
});

test('satu variasi saja sudah cukup bila hanya ada satu variasi', () => {
  const r = checkGroupInvoiceReadiness([v(50)]);
  assert.equal(r.ready, true);
  assert.equal(r.totalPcs, 50);
});

// ===== Urutan tahap per variasi =====

test('finishing yang belum jalan tidak menahan invoice', () => {
  assert.equal(checkGroupInvoiceReadiness([v(100, 100, 0), v(100, 100, 40)]).ready, true);
});

test('kelebihan jahit satu variasi tidak menutupi kekurangan variasi lain', () => {
  const r = generate([v(100, 130), v(100, 70)]);
  assert.equal(r.remainingPcs, 0, 'jumlahnya tampak lunas');
  assert.equal(r.ready, false);
});

test('finishing melebihi selesai jahit menahan invoice', () => {
  assert.equal(generate([v(100, 90, 91), v(100)]).ready, false);
});

// ===== Variasi tanpa cutting atau tanpa Work Order =====

test('semua variasi tanpa cutting → BELUM siap', () => {
  const r = generate([v(0), v(0)]);
  assert.equal(r.ready, false);
  assert.equal(r.totalPcs, 0);
});

test('satu variasi tanpa cutting menahan seluruh grup — bukan invoice sebagian', () => {
  // Memeriksa `totalPcs > 0` saja akan meloloskan grup ini sebagai 100 pcs.
  const r = generate([v(100), v(0)]);
  assert.equal(r.ready, false);
  assert.equal(r.totalPcs, 100);
});

test('cutting negatif tidak dianggap siap', () => {
  assert.equal(generate([v(-5)]).ready, false);
});

test('tanpa variasi TIDAK siap — bukan "siap dengan 0 pcs"', () => {
  const r = generate([]);
  assert.equal(r.ready, false);
  assert.equal(r.totalPcs, 0);
});

test('setiap variasi harus punya tepat satu Work Order', () => {
  const first = v(100);
  const second = v(100);
  assert.equal(generate([first, { ...second, workOrderId: null, cutting: 0, sewing: 0 }]).ready, false);
  assert.equal(generate([first, { ...second, variationId: null }]).ready, false);
  assert.equal(generate([first, { ...second, variationId: first.variationId }]).ready, false);
  assert.equal(generate([first, second]).ready, true);
});

// ===== totalPcs =====
test('totalPcs menjumlah cutting seluruh variasi, termasuk yang belum selesai', () => {
  assert.equal(generate([v(100), v(25, 0), v(75, 10)]).totalPcs, 200);
});

test('catatan tidak valid dihitung 0, tidak membuat totalPcs NaN', () => {
  const r = generate([v(100), v(Number.NaN)]);
  assert.equal(r.totalPcs, 100);
  assert.equal(r.remainingPcs, 0);
  assert.equal(r.ready, false);
});

// ===== Alasan blokir =====
test('alasan blokir singkat dan menyebut syarat yang belum terpenuhi', () => {
  assert.equal(reason(batch351(51)), 'sisa jahit 51 pcs, maksimal 30.');
  assert.equal(reason([v(60, 30)]), 'batch 60 pcs ke bawah harus selesai dijahit semua.');
  assert.equal(reason([v(100), v(0)]), 'belum semua variasi dicutting.');
  assert.equal(reason([]), 'belum semua variasi dicutting.');
  assert.equal(reason([v(100, 130), v(100, 70)]), 'jumlah jahit atau finishing melebihi tahap sebelumnya.');
  assert.equal(reason([v(100), { ...v(100), variationId: null }]), 'Work Order tidak cocok dengan variasi order.');
});

test('batch kecil dengan sisa di atas 30 dijelaskan lewat aturan batch kecil', () => {
  // "maksimal 30" menyesatkan di sini: turun ke 30 pun tetap ditahan.
  assert.equal(reason([v(50, 10)]), 'batch 60 pcs ke bawah harus selesai dijahit semua.');
});

test('tidak ada alasan blokir saat sudah siap', () => {
  assert.equal(reason([v(100)]), null);
  assert.equal(reason(batch351(30)), null);
});

// ===== Jenis tagihan dari TOTAL grup =====
// Dulu dihitung dari qty satu work order, sehingga kode produksi besar bisa
// salah diklasifikasi sebagai Sample Production.

test('jenis tagihan dihitung dari TOTAL grup, bukan per variasi', () => {
  // 4 variasi × 100 pcs = 400 pcs → Mass Production. Kalau dihitung per
  // variasi (100), hasilnya sama; yang membuktikan bedanya ada di tes berikut.
  assert.equal(deriveBillingTypeForGroup(400, 10), 'mass_production');
});

test('kode produksi banyak variasi kecil tetap Mass Production', () => {
  // 10 variasi × 2 pcs = 20 pcs total → Mass Production, padahal TIAP variasi
  // (2 pcs) di bawah ambang 10 dan dulu akan diklasifikasi Sample Production.
  assert.equal(deriveBillingTypeForGroup(20, 10), 'mass_production');
});

test('total tepat di ambang dihitung Sample Production', () => {
  assert.equal(deriveBillingTypeForGroup(10, 10), 'sample_production');
});

test('total di atas ambang dihitung Mass Production', () => {
  assert.equal(deriveBillingTypeForGroup(11, 10), 'mass_production');
});

test('total 0 dihitung Sample Production, bukan crash', () => {
  assert.equal(deriveBillingTypeForGroup(0, 10), 'sample_production');
});

// ===== Tidak memutasi input =====
test('input tidak dimutasi', () => {
  const input = [v(100, 80, 60)];
  const before = structuredClone(input);
  generate(input);
  assert.deepEqual(input, before);
});
