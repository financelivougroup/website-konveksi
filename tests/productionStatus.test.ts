import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STATUS_ORDER,
  deriveStatus,
  monitoringProductionStatus,
  deriveVariasiStatuses,
  needsUpPos,
  posUpdateLabel,
  NEED_UP_POS_LABEL,
  DONE_UP_POS_LABEL,
  variasiStatusText,
  validateStatusTransition,
} from '../src/lib/productionStatus.ts';
import {
  productionStatusColor,
  productionStatusLabel,
  variasiStatusLabel,
} from '../src/types/pipeline.ts';
import type { VariasiStatus } from '../src/types/pipeline.ts';

test('monitoring preserves INVOICED after invoice creation instead of deriving FINISHED', () => {
  assert.equal(monitoringProductionStatus({productionStatus:'INVOICED',invoiceStatus:'PAID'},100,100,100,100),'INVOICED');
  for (const invoiceStatus of ['INVOICED','PARTIAL_PAID','PAID'] as const) {
    assert.equal(monitoringProductionStatus({productionStatus:'FINISHED',invoiceStatus},100,100,100,100),'INVOICED');
  }
});

test('waiting for invoice is not invoice issued; uninvoiced production remains derived', () => {
  assert.equal(monitoringProductionStatus({productionStatus:'FINISHED',invoiceStatus:'WAITING_INVOICE'},100,100,100,100),'FINISHED');
  assert.equal(monitoringProductionStatus({productionStatus:'FINISHED',invoiceStatus:'NONE'},100,20,100,0),'PROGRESS');
});

// ===== deriveStatus =====
// Revisi user: TIDAK ada status CUTTING. Begitu cutting terisi, WO langsung
// masuk PROGRESS — bukan lagi "cutting selesai, belum jahit" sebagai tahap
// tersendiri. Tahap Kancing juga sudah dihapus: Sewing langsung ke Finishing.

test('cutting belum diisi sama sekali → NEW', () => {
  assert.equal(deriveStatus(0, 0, 100), 'NEW');
});

test('cutting terisi, jahit belum mulai → PROGRESS (bukan CUTTING lagi)', () => {
  // Ini inti revisinya: dulu mengembalikan 'CUTTING'.
  assert.equal(deriveStatus(100, 0, 100), 'PROGRESS');
});

test('cutting terisi sebagian dan belum ada jahit → tetap PROGRESS', () => {
  assert.equal(deriveStatus(30, 0, 100), 'PROGRESS');
});

test('jahit sebagian, belum penuh → PROGRESS', () => {
  assert.equal(deriveStatus(100, 40, 100), 'PROGRESS');
});

for (const [cuttingTotal, sewingTotal, finishingTotal] of [
  [99, 100, 100],
  [100, 101, 100],
  [100, 100, 101],
  [Infinity, 100, 100],
]) {
  test(`inconsistent stage totals ${cuttingTotal}/${sewingTotal}/${finishingTotal} cannot complete`, () => {
    assert.equal(deriveStatus(cuttingTotal, sewingTotal, 100, finishingTotal), 'PROGRESS');
    assert.ok(!deriveVariasiStatuses({ cuttingTotal, sewingTotal, finishingTotal, orderQty: 100 }).includes('COMPLETED'));
    assert.ok(validateStatusTransition('PROGRESS', 'FINISHED', sewingTotal, cuttingTotal, 100, finishingTotal));
  });
}

test('consistent excess production can finish without matching every stage exactly', () => {
  assert.equal(deriveStatus(110, 105, 100, 100), 'FINISHED');
});

test('Qty 0 (belum diterima dari POS) → PROGRESS, bukan FINISHED', () => {
  // Penjaga `orderQty > 0`. Tanpa ini `sewingTotal >= 0` selalu benar,
  // sehingga WO yang baru dijahit 1 pcs langsung FINISHED — padahal targetnya
  // belum diketahui, dan FINISHED membuka jalan ke invoice 0 pcs.
  assert.equal(deriveStatus(100, 1, 0, 0), 'PROGRESS');
  assert.equal(deriveStatus(100, 500, 0, 0), 'PROGRESS');
});

test('cutting melebihi qty order tidak mengubah hasil PROGRESS', () => {
  assert.equal(deriveStatus(150, 10, 100, 0), 'PROGRESS');
});

test('jahit penuh tanpa cutting tetap NEW — cutting adalah gerbangnya', () => {
  // cuttingTotal 0 → NEW walau sewingTotal >= qty; menjaga agar WO yang
  // cuttingnya dihapus tidak diam-diam tampil FINISHED.
  assert.equal(deriveStatus(0, 100, 100, 100), 'NEW');
});

test('deriveStatus tidak pernah mengembalikan CUTTING', () => {
  const combos = [
    [0, 0, 100, 0],
    [1, 0, 100, 0],
    [50, 0, 100, 0],
    [50, 25, 100, 0],
    [100, 100, 100, 100],
    [100, 0, 0, 0],
  ] as const;
  for (const [cutting, sewing, qty, finishing] of combos) {
    assert.notEqual(deriveStatus(cutting, sewing, qty, finishing), 'CUTTING');
  }
});

// ===== deriveStatus: FINISHED menunggu finishing =====
//
// Permintaan user: "kalau cutting dan jahit sudah sama angkanya, tapi finishing
// masih 0 ya artinya masih progress". FINISHED baru saat KETIGA tahap mencapai
// qty. Tahap Kancing sudah dihapus: Sewing langsung ke Finishing.
//
// Ini perubahan yang menyangkut uang: FINISHED-lah yang memicu auto-invoice
// (`ensureInvoiceForProductionOrder`), jadi auto-invoice kini sengaja tertunda
// sampai finishing penuh.

test('cutting & jahit penuh tapi finishing 0 → PROGRESS, bukan FINISHED', () => {
  assert.equal(deriveStatus(100, 100, 100, 0), 'PROGRESS');
});

test('finishing kurang → PROGRESS', () => {
  assert.equal(deriveStatus(100, 100, 100, 60), 'PROGRESS');
});

test('ketiga tahap mencapai qty → FINISHED', () => {
  assert.equal(deriveStatus(100, 100, 100, 100), 'FINISHED');
});

test('ketiga tahap melebihi qty → tetap FINISHED (syarat >=)', () => {
  assert.equal(deriveStatus(120, 120, 100, 120), 'FINISHED');
});

test('finishing penuh tapi jahit kurang → PROGRESS', () => {
  // Tahap akhir tidak boleh mendahului tahap sebelumnya.
  assert.equal(deriveStatus(100, 40, 100, 100), 'PROGRESS');
});

test('tanpa angka finishing, status tetap PROGRESS', () => {
  assert.equal(deriveStatus(100, 100, 100), 'PROGRESS');
  assert.equal(deriveStatus(100, 100, 100, undefined), 'PROGRESS');
});

test('qty belum diterima dari POS tetap menahan FINISHED walau tahap akhir penuh', () => {
  // Penjaga `orderQty > 0` diperiksa lebih dulu, sebelum tahap akhir.
  assert.equal(deriveStatus(100, 100, 0, 100), 'PROGRESS');
});

// ===== STATUS_ORDER =====

test('STATUS_ORDER berisi empat status tanpa CUTTING dan urut maju', () => {
  assert.deepEqual(STATUS_ORDER, ['NEW', 'PROGRESS', 'FINISHED', 'INVOICED']);
  assert.ok(!STATUS_ORDER.includes('CUTTING' as never));
});

// ===== Label & warna =====
// ProductionMonitoring memetakan label/warna lewat Record<ProductionStatus, _>,
// jadi kunci yang hilang menghasilkan badge kosong — bukan error tipe saat
// runtime. Tes ini mengunci kelengkapannya.

test('setiap status di STATUS_ORDER punya label dan warna', () => {
  for (const status of STATUS_ORDER) {
    assert.equal(typeof productionStatusLabel[status], 'string');
    assert.equal(typeof productionStatusColor[status], 'string');
    assert.ok(productionStatusLabel[status].length > 0, `label kosong untuk ${status}`);
  }
});

test('peta label & warna tidak lagi memuat CUTTING', () => {
  assert.ok(!('CUTTING' in productionStatusLabel));
  assert.ok(!('CUTTING' in productionStatusColor));
});

// ===== validateStatusTransition =====
// Maju satu langkah per transisi; tiap langkah punya syarat datanya sendiri.

test('NEW → PROGRESS boleh bila cutting sudah terisi', () => {
  assert.equal(validateStatusTransition('NEW', 'PROGRESS', 0, 100, 100), null);
});

test('NEW → PROGRESS ditolak bila cutting masih kosong', () => {
  assert.equal(
    validateStatusTransition('NEW', 'PROGRESS', 0, 0, 100),
    'Cutting harus sudah terisi untuk lanjut Progress',
  );
});

test('PROGRESS → FINISHED ditolak bila jahit belum penuh', () => {
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 40, 100, 100),
    'Cutting dan jahit harus sampai qty order untuk finish',
  );
});

test('PROGRESS → FINISHED ditolak bila cutting kosong', () => {
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 100, 0, 100),
    'Cutting dan jahit harus sampai qty order untuk finish',
  );
});

test('PROGRESS → FINISHED ditolak bila qty belum diterima dari POS', () => {
  // `sewingTotal < quantity` selalu salah saat quantity 0 — tanpa cabang
  // khusus ini transisi lolos tanpa target yang jelas.
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 0),
    'Qty dari POS client belum diterima, status belum bisa Finish',
  );
});

test('PROGRESS → FINISHED ditolak bila finishing belum mencapai qty', () => {
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 100, 40),
    'Finishing harus sampai qty order untuk finish',
  );
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 100, 0),
    'Finishing harus sampai qty order untuk finish',
  );
});

test('PROGRESS → FINISHED boleh bila ketiga tahap sudah mencapai qty', () => {
  assert.equal(validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 100, 100), null);
});

test('tanpa angka finishing, transisi ke FINISHED ditolak', () => {
  assert.ok(validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 100));
});

test('penjaga qty POS diperiksa lebih dulu daripada tahap akhir', () => {
  // Qty 0 = belum diterima dari POS; pesannya harus soal POS, bukan soal
  // finishing — supaya user tahu apa yang harus dibereskan.
  assert.equal(
    validateStatusTransition('PROGRESS', 'FINISHED', 100, 100, 0, 0),
    'Qty dari POS client belum diterima, status belum bisa Finish',
  );
});

test('status yang sama tidak dianggap transisi', () => {
  assert.equal(validateStatusTransition('NEW', 'NEW', 0, 0, 100), null);
});

test('mundur status ditolak', () => {
  assert.equal(validateStatusTransition('PROGRESS', 'NEW', 0, 100, 100), 'Gak bisa mundur status');
});

test('lompat status ditolak — harus maju satu per satu', () => {
  assert.equal(
    validateStatusTransition('NEW', 'FINISHED', 100, 100, 100),
    'Gak bisa lompat status — maju satu per satu',
  );
  assert.equal(
    validateStatusTransition('NEW', 'INVOICED', 100, 100, 100),
    'Gak bisa lompat status — maju satu per satu',
  );
});

test('NEW → PROGRESS adalah tepat satu langkah di urutan baru', () => {
  // Kalau CUTTING masih ada di STATUS_ORDER, ini akan jadi lompatan dan
  // ditolak — tes ini menjaga penghapusannya tidak diam-diam kembali.
  assert.equal(STATUS_ORDER.indexOf('PROGRESS'), STATUS_ORDER.indexOf('NEW') + 1);
});

// ===== Status level-1 (per variasi) =====
//
// Permintaan user (verbatim): "saya mau status di Production order itu ada 2
// level. level pertama untuk status variasinya. kalau belum isi cutting /
// cutting udah keisi tapi belum ada laporan jahit berarti statusnya Cutting,
// kalau udah ada laporan jahitnya berarti Sewing, kalau udah ada laporan
// finishingnya Finishing."
//
// Tahap Kancing sudah dihapus: Sewing langsung ke Finishing.

/** Singkatan agar tiap kasus terbaca sebagai satu baris. */
function vs(cutting: number, sewing: number, finishing: number) {
  return deriveVariasiStatuses({
    cuttingTotal: cutting,
    sewingTotal: sewing,
    finishingTotal: finishing,
  });
}

/** Sama seperti `vs`, tetapi dengan Qty — untuk kasus Completed. */
function vsQty(
  cutting: number,
  sewing: number,
  finishing: number,
  qty: number,
) {
  return deriveVariasiStatuses({
    cuttingTotal: cutting,
    sewingTotal: sewing,
    finishingTotal: finishing,
    orderQty: qty,
  });
}

test('belum isi cutting sama sekali → Cutting', () => {
  // Kalimat user: "kalau belum isi cutting … berarti statusnya Cutting".
  assert.deepEqual(vs(0, 0, 0), ['CUTTING']);
});

test('cutting sudah keisi tapi belum ada laporan jahit → Cutting', () => {
  // Kalimat user: "cutting udah keisi tapi belum ada laporan jahit berarti
  // statusnya Cutting".
  assert.deepEqual(vs(100, 0, 0), ['CUTTING']);
});

test('cutting sebagian, belum ada jahit → tetap Cutting', () => {
  assert.deepEqual(vs(30, 0, 0), ['CUTTING']);
});

test('sudah ada laporan jahit → Sewing, dan Cutting hilang', () => {
  assert.deepEqual(vs(100, 40, 0), ['SEWING']);
});

test('jahit sudah sama dengan cutting → Finishing (Sewing langsung ke Finishing)', () => {
  // Tanpa tahap Kancing, jahit yang mencapai cutting berarti pekerjaan jahit
  // tuntas dan Finishing yang berjalan — walau finishing masih 0.
  assert.deepEqual(vs(100, 100, 0), ['FINISHING']);
});

test('jahit belum sama dengan cutting → Sewing, walau finishing sudah jalan', () => {
  assert.deepEqual(vs(100, 50, 50), ['SEWING', 'FINISHING']);
});

test('jahit sudah sama dengan cutting dan finishing mulai → cukup Finishing', () => {
  assert.deepEqual(vs(100, 100, 40), ['FINISHING']);
});

test('finishing sudah ada padahal jahit masih 0 → tetap ikut tampil', () => {
  // Kasus ANOMALI (finishing dilaporkan sebelum jahit — mustahil secara alur,
  // tapi mungkin salah input). Badge-nya sengaja dibiarkan tampil semua:
  // inilah satu-satunya tanda bahwa urutan di lantai produksi salah.
  assert.deepEqual(vs(100, 0, 100), ['CUTTING', 'FINISHING']);
});

test('finishing saja tanpa jahit → Sewing + Finishing', () => {
  assert.deepEqual(vs(100, 50, 50), ['SEWING', 'FINISHING']);
});

test('finishing sudah melebihi cutting → tinggal Finishing', () => {
  assert.deepEqual(vs(100, 100, 150), ['FINISHING']);
});

test('cutting 0 tapi sudah ada jahit → Sewing, bukan Cutting', () => {
  // Cutting adalah gerbang JAHIT, bukan angka cuttingnya sendiri. WO yang
  // laporan jahitnya ada tapi baris cuttingnya terhapus tetap Sewing.
  assert.deepEqual(vs(0, 10, 0), ['SEWING']);
});

test('urutan hasil selalu mengikuti alur produksi, bukan urutan input', () => {
  // Badge dirender mengikuti urutan array, jadi urutannya harus stabil.
  assert.deepEqual(vs(100, 10, 10), ['SEWING', 'FINISHING']);
  assert.deepEqual(vs(0, 0, 10), ['CUTTING', 'FINISHING']);
});

test('hasilnya tidak pernah kosong — setiap WO punya minimal satu status', () => {
  const combos = [
    [0, 0, 0],
    [100, 0, 0],
    [0, 100, 0],
    [0, 0, 100],
    [100, 100, 100],
  ] as const;
  for (const [cutting, sewing, finishing] of combos) {
    assert.ok(
      vs(cutting, sewing, finishing).length > 0,
      `kosong untuk cutting=${cutting} jahit=${sewing} finishing=${finishing}`,
    );
  }
});

test('angka tidak valid diperlakukan 0, tidak menghasilkan status palsu', () => {
  // Bentuk data yang mungkin datang dari service: string kosong / null / NaN.
  const hasil = deriveVariasiStatuses({
    cuttingTotal: Number.NaN,
    sewingTotal: Number.NaN,
    finishingTotal: Number.NaN,
  });
  assert.deepEqual(hasil, ['CUTTING']);
});

test('Status Variasi TIDAK menggantikan status level-2 — dua-duanya hidup', () => {
  // Level-2 tetap New/Progress/Finished, dan level-1 punya istilahnya sendiri.
  const cutting = 100, sewing = 0, qty = 100;
  assert.equal(deriveStatus(cutting, sewing, qty), 'PROGRESS');
  assert.deepEqual(vs(cutting, sewing, 0), ['CUTTING']);
});

// ===== variasiStatusText (nilai kolom untuk Filter/Sort & CSV) =====

test('satu status menjadi teks tunggal', () => {
  assert.equal(variasiStatusText(['SEWING']), 'Sewing');
});

test('beberapa status digabung dengan titik tengah', () => {
  assert.equal(
    variasiStatusText(['CUTTING', 'SEWING', 'FINISHING']),
    'Cutting · Sewing · Finishing',
  );
});

test('daftar kosong menjadi teks kosong', () => {
  assert.equal(variasiStatusText([]), '');
});

// ===== Completed (status terminal) =====
//
// Permintaan user (verbatim): "kalau kolom cutting, sewing, finishing dan QTY
// nya udah sama, status variasnya berarti Completed".
//
// Dua keputusan yang diambil di sini dan perlu diketahui:
// 1. Completed MENGGANTIKAN badge lain, bukan ditambahkan di ujungnya — kalau
//    ditambahkan, barisnya jadi "Sewing · Finishing · Completed".
// 2. Syaratnya `>=` Qty, bukan `=` — mengikuti konvensi halaman ini yang sudah
//    memakai `>=` untuk "sudah tercapai".

test('cutting, jahit, finishing semuanya = Qty → Completed', () => {
  assert.deepEqual(vsQty(100, 100, 100, 100), ['COMPLETED']);
});

test('Completed MENGGANTIKAN badge lain — hasilnya satu badge, bukan tiga', () => {
  // Ini inti keputusannya: tanpa cabang terminal, hasilnya akan berbunyi
  // ['FINISHING'].
  const hasil = vsQty(100, 100, 100, 100);
  assert.equal(hasil.length, 1);
  assert.ok(!hasil.includes('SEWING' as never));
  assert.ok(!hasil.includes('FINISHING' as never));
  assert.ok(!hasil.includes('CUTTING' as never));
});

test('melebihi Qty tetap Completed (syarat >=, bukan =)', () => {
  assert.deepEqual(vsQty(120, 120, 120, 100), ['COMPLETED']);
});

test('SATU kolom saja kurang dari Qty → bukan Completed', () => {
  // Tiga kasus, masing-masing menggagalkan satu kolom. Isi badge-nya kini
  // berbeda-beda karena aturan barunya "status mengikuti tahap yang berjalan",
  // tetapi yang diuji di sini hanya satu hal: TIDAK ADA yang jadi Completed.
  //
  // Perhatikan kasus cutting: cutting 80 < Qty 100, tapi jahit 100 sudah
  // MELEBIHI cutting. Karena aturan user membandingkan jahit terhadap CUTTING
  // ("kalau si sewing ini angkanya blum sama kaya cutting"), baris ini terbaca
  // sebagai tahap Finishing — bukan sebagai "cutting kurang".
  const kasus = [
    ['cutting kurang', vsQty(80, 100, 100, 100), ['FINISHING']],
    ['jahit kurang', vsQty(100, 80, 100, 100), ['SEWING', 'FINISHING']],
    ['finishing kurang', vsQty(100, 100, 80, 100), ['FINISHING']],
  ] as const;
  for (const [nama, hasil, harapan] of kasus) {
    assert.deepEqual(hasil, harapan, `badge salah untuk ${nama}`);
    assert.ok(!hasil.includes('COMPLETED' as never), `${nama} tidak boleh Completed`);
  }
});

test('finishing sudah penuh tapi jahit belum → BUKAN Completed', () => {
  // Bentuk anomali (finishing sebelum jahit).
  assert.deepEqual(vsQty(100, 0, 100, 100), ['CUTTING', 'FINISHING']);
});

test('ketiganya 0 dan Qty 0 → BUKAN Completed (penjaga qty > 0)', () => {
  // Tanpa penjaga `qty > 0`, baris kosong akan "Completed" hanya karena 0 = 0.
  assert.deepEqual(vsQty(0, 0, 0, 0), ['CUTTING']);
});

test('ketiganya 0 tapi Qty 100 → Cutting, bukan Completed', () => {
  assert.deepEqual(vsQty(0, 0, 0, 100), ['CUTTING']);
});

test('tanpa orderQty, Completed tidak pernah muncul', () => {
  // `orderQty` opsional; pemanggil lama yang belum mengisinya tidak boleh
  // tiba-tiba menghasilkan Completed. Ketiga tahap sudah penuh, jadi badge-nya
  // jatuh ke tahap terakhir yang berjalan: Finishing.
  assert.deepEqual(vs(100, 100, 100), ['FINISHING']);
});

test('Qty tidak valid diperlakukan 0 → Completed mustahil', () => {
  assert.deepEqual(vsQty(100, 100, 100, Number.NaN), ['FINISHING']);
});

test('status variasi Completed tidak mengubah status level-2', () => {
  // Level-2 tetap dihitung oleh deriveStatus dan tidak tahu soal Completed.
  assert.equal(deriveStatus(100, 100, 100, 100), 'FINISHED');
  assert.deepEqual(vsQty(100, 100, 100, 100), ['COMPLETED']);
});

test('setiap status variasi punya label tampilan', () => {
  const semua: VariasiStatus[] = ['CUTTING', 'SEWING', 'FINISHING', 'COMPLETED'];
  for (const s of semua) {
    assert.equal(typeof variasiStatusLabel[s], 'string');
    assert.ok(variasiStatusLabel[s].length > 0, `label kosong untuk ${s}`);
  }
});

test('POS label is Done Up POS only when positive client quantity matches finishing', () => {
  assert.equal(posUpdateLabel(100,100),DONE_UP_POS_LABEL);
  assert.equal(DONE_UP_POS_LABEL,'Done Up POS');
  assert.equal(NEED_UP_POS_LABEL,'Need Up POS');
  assert.equal(posUpdateLabel(100,80),NEED_UP_POS_LABEL);
  assert.equal(posUpdateLabel(16,0),NEED_UP_POS_LABEL);
});

test('POS label is empty before finishing catches up, for zero equality and invalid values', () => {
  for (const [finishing,qty] of [[0,0],[0,100],[80,100],[NaN,100],[100,NaN],[Infinity,Infinity]]) {
    assert.equal(posUpdateLabel(finishing,qty),'');
  }
});

// ===== needsUpPos (kolom alert "Need Up POS") =====
//
// Permintaan user (verbatim, revisi 2026-09-28):
//   "NEED UP POS harus muncul ketika kolom Qty Diterima Client angkana lebih
//    kecil dibanding finishing"
//
// Ini MENGGANTIKAN aturan lama. Dulu syaratnya `sewing === finishing` (dari
// permintaan awal user: "kalau sewing dan finishing udah sama tapi Qty
// berbeda"). Syarat itu sekarang dibuang — yang menentukan hanya finishing
// terhadap Qty.
//
// Arah tetap: **hanya bila finishing LEBIH BANYAK** dari Qty (arah "produksi
// kurang" diabaikan — itu wajar, sisa pekerjaan).

test('finishing melebihi Qty Diterima Client → Need Up POS', () => {
  assert.equal(needsUpPos(100, 80), true);
});

test('finishing sama dengan Qty → tidak ada alert', () => {
  assert.equal(needsUpPos(100, 100), false);
});

test('finishing KURANG dari Qty → TIDAK ditandai (keputusan user)', () => {
  // Sisa pekerjaan itu normal; yang ditandai hanya POS yang ketinggalan.
  assert.equal(needsUpPos(80, 100), false);
});

test('jahit tidak lagi ikut menentukan — dulu menahannya, sekarang tidak', () => {
  // Inilah perubahan intinya. Dulu `sewing === finishing` wajib, sehingga
  // finishing 100 dengan jahit 90 TIDAK menyala. Sekarang menyala, karena
  // yang dibandingkan hanya finishing vs Qty.
  assert.equal(needsUpPos(100, 80), true);
});

test('belum dikerjakan sama sekali (finishing 0) → tidak ditandai', () => {
  // Penjaga `finishing > 0`. Tanpa ini setiap WO yang belum difinishing akan
  // bertanda hanya karena Qty-nya kebetulan 0 atau lebih kecil.
  assert.equal(needsUpPos(0, 0), false);
  assert.equal(needsUpPos(0, 50), false);
  assert.equal(needsUpPos(0, 100), false);
});

test('Qty belum dari POS (0) → MENYALA bila finishing sudah ada', () => {
  // Keputusan user saat ditanya eksplisit: **"Nyala juga saat qty belum dari
  // POS"** — WO yang sudah difinishing sementara POS belum menunjukkan qty
  // sama sekali memang pasti perlu di-up.
  //
  // Konsekuensinya dicatat: order yang baru mulai produksi akan langsung
  // bertanda, dan kolom ini tidak lagi bisa membedakan "POS ketinggalan" dari
  // "qty belum pernah masuk". Ini pilihan user, bukan kelalaian.
  assert.equal(needsUpPos(16, 0), true);
  assert.equal(needsUpPos(1, 0), true);
});

test('Qty negatif tidak valid → diperlakukan seperti belum ada Qty', () => {
  // Angka negatif tidak mungkin datang dari POS, tapi bila ada, `finishing > 0`
  // tetap yang menentukan — bukan perbandingan yang menyesatkan.
  assert.equal(needsUpPos(50, -10), true);
});

test('angka tidak valid diperlakukan 0', () => {
  assert.equal(needsUpPos(Number.NaN, Number.NaN), false);
  assert.equal(needsUpPos(Number.NaN, 100), false);
});