import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Detail approval Expense/Procurement: tiga kelompok bernomor, baris read-only
// 49:51 dengan helper pendek, tanpa kartu luar, tanggal PO/Date digabung saat sama.
const source = readFileSync(new URL('../src/components/Expense/ApprovalDetail.tsx', import.meta.url), 'utf8');

test('detail dikelompokkan Pengajuan & penerima, Kategori & rincian barang, Pembayaran & invoice', () => {
  const titles = ['Pengajuan & penerima', 'Kategori & rincian barang', 'Pembayaran & invoice'];
  const positions = titles.map(title => source.indexOf(`title="${title}"`));
  assert.ok(positions.every(position => position >= 0), 'ketiga judul kelompok ada');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'urutan kelompok sesuai formulir');
  for (const [index, title] of titles.entries()) {
    assert.match(source, new RegExp(`<DetailSection number="0${index + 1}" title="${title}">`));
  }
});

test('baris memakai kolom 49:51, helper abu-abu singkat, nilai putih 36–38px', () => {
  assert.match(source, /grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-\[49fr_51fr\] sm:items-center/, 'rasio 49:51 sejajar di desktop');
  assert.match(source, /text-\[11px\] leading-tight text-neutral-500/, 'helper kecil dan abu-abu');
  assert.match(source, /min-h-\[36px\] w-full min-w-0 items-center text-\[13px\][\s\S]*?sm:min-h-\[38px\]/, 'tinggi nilai 36–38px');
  assert.match(source, /rounded-\[10px\] border border-neutral-200 bg-white px-3 py-1\.5/, 'nilai read-only putih dan membulat');
  assert.match(source, /gap-y-2 sm:gap-y-2\.5/, 'jarak baris 8–10px');
  assert.match(source, /space-y-\[18px\] px-5 pb-5 sm:space-y-5/, 'jarak antarkelompok 18–20px');
  assert.doesNotMatch(source, /rounded-2xl border border-neutral-200 bg-white p-4/, 'tidak ada kartu luar untuk daftar field');
});

test('Tgl PO dan Date digabung bila sama, tetap terpisah bila berbeda', () => {
  assert.match(source, /function dateKey\(value: string\)/, 'tanggal dinormalisasi sebelum dibandingkan');
  assert.match(source, /const sameDate = Boolean\(poDateKey\) && poDateKey === dateKey\(p\.entry_date\)/);
  assert.match(source, /\{sameDate\s*\n\s*\? field\('Tgl PO \/ Date', tglPo \|\| p\.entry_date, 'Tanggal PO & pengajuan'\)/, 'satu baris gabungan saat tanggal sama');
  assert.match(source, /: <>\{field\('Tgl PO', tglPo, 'Tanggal PO dibuat'\)\}\{field\('Date', p\.entry_date, 'Tanggal pengajuan'\)\}<\/>/, 'dua nilai dipertahankan saat berbeda');
});

test('semua field Expense/Procurement tetap tersedia dengan helper pendek', () => {
  const fields: [string, string][] = [
    ['No. PO', 'Nomor pengajuan'], ['Type', 'Jenis pengajuan'], ['Requester / PIC', 'Pembuat & PIC'],
    ['Division', 'Divisi'], ['Main Category', 'Kategori utama'], ['Sub Category', 'Sub kategori'],
    ['Item', 'Item kategori'], ['Nama Barang', 'Nama barang atau jasa'], ['Quantity', 'Jumlah'],
    ['Harga per Item', 'Harga satuan'], ['Subtotal', 'Jumlah harga'], ['Payment Type', 'Metode pembayaran'],
    ['Ongkir + Admin', 'Biaya pengiriman'], ['Discount/Cashback', 'Potongan'], ['Grand Total', 'Total akhir'],
    ['Flow Transaction', 'Sumber dana'], ['No. Invoice', 'Nomor faktur'], ['Attachment Invoice', 'Lampiran invoice'],
    ['Bukti Pembayaran', 'Bukti transfer'],
  ];
  for (const [label, hint] of fields) {
    assert.ok(source.includes(`'${label}'`), `label ${label} ada`);
    assert.ok(source.includes(`'${hint}'`), `helper ${hint} ada`);
  }
  assert.match(source, /field\(p\.staff_id \? 'Karyawan' : 'Vendor', p\.vendor_name, p\.staff_id \? 'Karyawan penerima' : 'Vendor penerima'\)/, 'penerima mengikuti karyawan/vendor');
  assert.match(source, /p\.invoice_number \? field\('No\. Invoice'/, 'No. Invoice tetap kondisional');
  assert.match(source, /row\.paymentName && field\('Bukti Pembayaran'/, 'bukti pembayaran tetap kondisional');
});

test('judul, stepper, unduhan, dan aksi berizin tetap utuh', () => {
  assert.match(source, /<DialogTitle className="break-words pr-4 text-\[19px\]/, 'judul dipertahankan');
  assert.match(source, /steps\.map/, 'stepper dipertahankan');
  assert.match(source, /act\('invoice'\)/, 'unduh invoice');
  assert.match(source, /act\('payment'\)/, 'unduh bukti pembayaran');
  assert.match(source, /downloadEvidence\(row, kind\)/, 'unduhan lewat layanan bukti');
  for (const guard of ['const revise = canEdit && profile.role !== \'inventory\' && canReviseRequest(row, profile)', 'const sendBack = canEdit && stage === \'REVIEW\' && profile.role === \'owner\'', 'const advance = canEdit && canAdvance(stage, profile.role, profile.id === row.creatorId)', 'const reject = canEdit && canReject(stage, profile.role)']) {
    assert.ok(source.includes(guard), `guard izin: ${guard}`);
  }
  assert.match(source, /\(reject \|\| advance \|\| revise \|\| sendBack\) && <DialogFooter/, 'footer aksi tetap kondisional');
  assert.match(source, /<Button disabled=\{pending \|\| \(!!upload && !file\) \|\| receiveBlocked\} onClick=\{\(\) => void act\(\)\}>\{actions\[stage\]\}<\/Button>/, 'aksi tahap tetap memakai label dan syarat unggah');
});

test('blok Riwayat dihapus dan Jenis material ditampilkan read-only saat tersimpan', () => {
  assert.doesNotMatch(source, /Riwayat/, 'tidak ada blok riwayat');
  assert.doesNotMatch(source, /row\.history/, 'riwayat tidak dirender');
  assert.match(source, /p\.material_type \? field\('Jenis', materialLabel, 'Material atau non-material'\) : null/, 'Jenis hanya muncul saat payload.material_type ada');
  assert.match(source, /const materialLabel = p\.material_type === 'MATERIAL' \? 'Material' : p\.material_type === 'NON_MATERIAL' \? 'Non-Material' : ''/, 'nilai material diterjemahkan');
});

test('section 04 Penerimaan Barang memakai tanggal bersama dan unggah foto 3 MB', () => {
  assert.match(source, /<DetailSection number="04" title="Penerimaan Barang">/);
  assert.match(source, /import \{ AppDatePicker \} from '@\/components\/AppDatePicker'/, 'memakai AppDatePicker bersama');
  assert.match(source, /field\('Tanggal Diterima', \([\s\S]*?<AppDatePicker id="receive-date" value=\{receiveDate\} onChange=\{setReceiveDate\} disabled=\{pending\} \/>/, 'Tanggal Diterima memakai AppDatePicker');
  assert.match(source, /field\('Bukti Barang', \([\s\S]*?<Input id="receive-proof" type="file" accept=\{receivePhotoFiles\.join\(','\)\}/, 'Bukti Barang hanya menerima foto JPG/PNG/WebP');
  assert.match(source, /accept=\{receivePhotoFiles\.join\(','\)\}/, 'accept Bukti Barang memakai daftar foto');
  assert.match(source, /validateReceivePhoto\(next\)/, 'tipe/ukuran foto divalidasi validateReceivePhoto');
  assert.match(source, /URL\.createObjectURL\(next\)/, 'pratinjau memakai object URL');
  assert.match(source, /URL\.revokeObjectURL\(receivePreview\)/, 'object URL dilepas saat ganti/unmount');
  assert.match(source, /<img src=\{receivePreview\} alt="Pratinjau Bukti Barang"/, 'thumbnail pratinjau dirender');
  assert.match(source, /displayDate\(row\.receiveDate\)/, 'tanggal read-only tampil dd/mm/yyyy');
  assert.match(source, /downloadEvidence\(row, kind\)|act\('receive'\)/, 'bukti tersimpan dapat diunduh');
  assert.match(source, /const showReceive = stage === 'RECEIVE' \|\| Boolean\(row\.receiveDate \|\| row\.receiveName\)/, 'tampil di RECEIVE atau saat data tersimpan');
  assert.match(source, /const receiveBlocked = stage === 'RECEIVE' && \(!receiveDate \|\| !receiveFile\)/, 'tombol menunggu tanggal dan bukti');
});

test('inventory dan owner dapat mengisi penerimaan; role lain tidak', () => {
  assert.match(source, /const revise = canEdit && profile\.role !== 'inventory' && canReviseRequest\(row, profile\)/);
  assert.match(source, /const receiveEditable = canEdit && stage === 'RECEIVE' && \(profile\.role === 'inventory' \|\| profile\.role === 'owner'\)/);
});

test('SALDO SHOPEE menyembunyikan langkah PAYMENT dari stepper', () => {
  assert.match(source, /const shopee = isShopeeFlow\(p\.flow_transaction\)/);
  assert.match(source, /const steps = shopee && stage !== 'PAYMENT' \? FLOW_STEPS\.filter\(\(step\) => step\.stage !== 'PAYMENT'\) : FLOW_STEPS/);
  assert.match(source, /\{steps\.map\(\(step, index\) =>/, 'stepper memakai langkah yang tampil');
  assert.match(source, /const flowIndex = stage === 'POSTED' \? steps\.length : steps\.findIndex\(\(step\) => step\.stage === stage\)/, 'flowIndex dari langkah yang tampil');
});

test('section 02 menampilkan konversi hanya saat payload punya field konversi', () => {
  assert.match(source, /field\('Satuan', conversion\.unit/);
  assert.match(source, /field\('Konversi', `1 pcs = \$\{formatQty\(factor\)\} \$\{conversion\.conversion_unit\}`/);
  assert.match(source, /field\('Qty Hasil Konversi', conversionResult/);
});
