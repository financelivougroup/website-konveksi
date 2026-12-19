import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Lebar kolom Invoicing dipin dari metrik font Inter 12px nyata (bukan
// tebakan): PIL `ImageFont.getlength` Inter-Regular, dikalibrasi persis
// terhadap metrik Canvas harness yang sama dengan PO_LIST_COLUMN_WIDTHS
// (28 char "PDFF_DUMMY-QR-TEST_B-00_PRDN" = 212px; "Dummy QR Test Product"
// = 139px). Angka diukur pada lebar tabular (`tabular-nums` = T_CODE,
// lebar '0' = 7.58px) karena sel kode memakai T_CODE. Rumus kolom =
// teks terpanjang yang tampil (nilai ATAU label header plain — keduanya
// bisa yang menentukan) + padding sel 24px (`px-3`) + aman 4–10px,
// dibulatkan ke grid 5.
//
// - monthYear: "September 2026" (14 char, formatMonthYear) = 96px tabular
//   → 130px. 100px lama menyisakan 76px ruang teks < 96px.
// - clientName: nilai nyata "Livou" 31px / "Cassca" 42px; header "Client"
//   33px. 120px → ruang teks 96px, cukup untuk nama client sampai ~15 char
//   ("PT Maju Bersama" 89px). 150px lama menganggur 108px sehingga jarak
//   Client → Kode Produksi Konveksi terlihat terlalu jauh. Nama client
//   lebih panjang terpotong rapi oleh `truncateCells` (fillTemplate).
// - workCode: nilai nyata terpanjang di DB lokal `invoices` (35 baris):
//   `PO/02-CSC/2507/P012/B01/G0001` (29 char) = 196px reguler / 207px
//   tabular @Inter 12px (`tabular-nums` T_CODE = lebar '0' 7.58px — digit
//   '1' natural hanya 4.88px, jadi tabular adalah kasus terburuk yang
//   benar); header plain "Kode Produksi Konveksi" (22 char, font-medium)
//   = 138px → 255px (207 + 24 padding + 16 aman, dibulatkan ke grid 5).
//   190px lama menyisakan 166px ruang teks < 196px reguler, jadi ekor kode
//   mengecat di atas "Kode Produksi Client" — inilah overlap yang terlihat
//   di screenshot. Nilai legacy gabungan `kode | produk | warna | size`
//   (285px) outlier: terpotong rapi oleh `truncateCells`, teks penuh di
//   `title` span.
// - clientProductionCode: nilai nyata terpanjang `PDFF_CSC-TOP-08_B-00_PRDN`
//   (25 char) = 182px reguler / 185px tabular @Inter 12px; header
//   "Kode Produksi Client" (20 char) = 119px → 225px (185 + 24 + 16 aman,
//   dibulatkan). 160px lama menyisakan 136px ruang teks << 182px, jadi
//   kode nyata terpotong/berimpit dengan Total Qty di kanannya. Kode
//   client polos sampai ~25 char muat penuh; kode lebih panjang tipe
//   List ALL (34 char = 242px tabular) outlier: terpotong rapi +
//   `title`, bukan meluber menimpa kolom berikutnya.
// - invoiceCode: `buildInvoiceCode` = `INV/{MP|SP}/{kodeClient}/{DDMMYY}/{seq}`.
//   Bentuk nyata terpanjang `INV/MP/02-CSC/2608/034` (22 char) = 155px
//   tabular; bentuk kode-client 3-segmen `INV/MP/001-LVU/161026/007`
//   (25 char) = 177px → 205px. 140px lama menyisakan 116px < 155px, jadi
//   kode menabrak Total. Margin aman atas rumus umum tipis (DOM bisa ~4%
//   lebih lebar dari Canvas untuk kode T_CODE) — `truncateCells` adalah
//   pengaman outlier yang disengaja, sama seperti productNote List ALL.
// - totalAmount: "Rp 9.999.999.999" (16 char) = 102px → 130px. 120px lama
//   hanya pas sampai "Rp 1.234.567.890" (98px).

const src = readFileSync(new URL('../src/pages/InvoicingPage.tsx', import.meta.url), 'utf8');

// Blok invoiceColumns: dari penanda deklarasinya sampai penutup useMemo.
const start = src.indexOf('const invoiceColumns = useMemo');
assert.ok(start > -1, 'definisi invoiceColumns ditemukan');
const block = src.slice(start, src.indexOf('], [])', start));

const widthOf = (key: string): number => {
  const m = block.match(new RegExp(`key:\\s*'${key}'[^}]*?width:\\s*'(\\d+)px'`));
  assert.ok(m, `kolom ${key} punya width literal px`);
  return Number(m[1]);
};

const PAD = 24; // padding sel px-3 (12px kiri + 12px kanan)

test('lebar kolom Invoicing dipin ke nilai terukur dari teks nyata', () => {
  assert.equal(widthOf('monthYear'), 130, 'monthYear = 130px (96 tabular + 24 + aman 10)');
  assert.equal(widthOf('clientName'), 120, 'clientName = 120px (nama nyata 31–42px; ruang teks 96px)');
  assert.equal(widthOf('workCode'), 255, 'workCode = 255px (207 tabular kode DB terpanjang 29 char + 24 + aman 16; header 138px)');
  assert.equal(widthOf('clientProductionCode'), 225, 'clientProductionCode = 225px (185 tabular kode DB terpanjang 25 char + 24 + aman 16; header 119px)');
  assert.equal(widthOf('invoiceCode'), 205, 'invoiceCode = 205px (177 tabular bentuk 25 char + 24 + sisa aman)');
  assert.equal(widthOf('totalAmount'), 130, 'totalAmount = 130px (102 "Rp 9.999.999.999" + 24 + sisa aman)');
});

test('kolom lama yang sempit tidak kembali (akar overlap screenshot)', () => {
  assert.notEqual(widthOf('workCode'), 190, 'workCode 190px lama: ruang teks 166px < 196px reguler kode DB terpanjang');
  assert.notEqual(widthOf('workCode'), 170, 'workCode 170px lama: ruang teks 146px < 155px nilai');
  assert.notEqual(widthOf('invoiceCode'), 140, 'invoiceCode 140px lama: ruang teks 116px < 155px nilai');
  assert.notEqual(widthOf('clientName'), 150, 'clientName 150px lama: menganggur 108px dari nilai nyata');
  assert.notEqual(widthOf('clientProductionCode'), 160, 'clientProductionCode 160px lama: ruang teks 136px << 182px reguler kode DB terpanjang');
  assert.notEqual(widthOf('monthYear'), 100, 'monthYear 100px lama: ruang teks 76px < 96px "September 2026"');
  assert.ok(widthOf('workCode') - PAD >= 207, 'ruang dalam workCode >= lebar tabular 207px kode DB terpanjang 29 char');
  assert.ok(widthOf('workCode') - PAD >= 196, 'ruang dalam workCode >= lebar reguler 196px kode DB terpanjang 29 char');
  assert.ok(widthOf('invoiceCode') - PAD >= 155, 'ruang dalam invoiceCode >= lebar tabular 155px bentuk nyata terpanjang');
  assert.ok(widthOf('clientProductionCode') - PAD >= 185, 'ruang dalam clientProductionCode >= lebar tabular 185px kode DB terpanjang 25 char');
  assert.ok(widthOf('clientProductionCode') - PAD >= 119, 'ruang dalam clientProductionCode >= lebar header 119px');
  assert.ok(widthOf('monthYear') - PAD >= 96, 'ruang dalam monthYear >= lebar tabular 96px nama bulan terpanjang');
  // Client & Kode Invoice SENGAJA tidak diubah (permintaan eksplisit).
  assert.equal(widthOf('clientName'), 120, 'clientName tetap 120px (tidak diubah)');
  assert.equal(widthOf('invoiceCode'), 205, 'invoiceCode tetap 205px (tidak diubah)');
});

test('span kode selalu membawa title agar nilai penuh bisa dibaca', () => {
  assert.ok(block.includes('title={String(row.workCode)}'), 'title workCode');
  assert.ok(block.includes('title={String(row.invoiceCode)}'), 'title invoiceCode');
  assert.ok(
    block.includes('title={row.clientProductionCode ? String(row.clientProductionCode) : undefined}'),
    'title clientProductionCode (kosong saat nilai null)',
  );
  assert.ok(block.includes('title={String(row.clientName ?? \'\')}'), 'title clientName trim');
});

test('tidak ada resize handle dan jumlah kolom tidak berubah', () => {
  assert.equal(block.includes('columnsResizable'), false, 'resize handle tidak ditambahkan');
  assert.equal((block.match(/key:\s*'/g) ?? []).length, 12, 'tetap 12 kolom');
});

test('kolom Bulan memakai formatMonthYearFromYm atas nilai mentah, dengan fallback mentah', () => {
  // Data DB lama menyimpan teks bulan Inggris ('November 2026'); label tampil
  // harus dinormalisasi ke nama bulan Indonesia, tetapi nilai yang tak terbaca
  // tetap terlihat sebagai fallback — bukan hilang jadi kosong.
  assert.match(block, /key:\s*'monthYear'[^}]*render\s*:/, 'kolom Bulan punya render khusus');
  assert.ok(
    block.includes('formatMonthYearFromYm(String(row.monthYear ?? \'\'))'),
    'render Bulan memakai formatMonthYearFromYm(String(row.monthYear ?? \'\'))',
  );
  assert.ok(block.includes("|| String(row.monthYear ?? '')"), 'hasil kosong jatuh ke nilai mentah');
  assert.ok(
    src.includes("import { formatMonthYearFromYm } from '@/lib/monthYear'"),
    'helper diimpor dari @/lib/monthYear',
  );
});
