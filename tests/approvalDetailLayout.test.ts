import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Detail approval Expense/Procurement: kelompok bernomor yang sama dengan
// formulirnya, nilai ditulis sebagai teks biasa, tanpa teks penjelas.
// Perilaku yang dirender diuji di expenseApprovalReceive.test.ts.
const source = readFileSync(new URL('../src/components/Expense/ApprovalDetail.tsx', import.meta.url), 'utf8');
const rows = readFileSync(new URL('../src/components/Expense/ExpenseRows.tsx', import.meta.url), 'utf8');

test('detail dikelompokkan sama seperti formulir, penerimaan barang paling akhir', () => {
  const sections = [...source.matchAll(/<ExpenseSection number="(\d+)" title="([^"]+)">/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(sections, [
    ['01', 'Pengajuan & penerima'], ['02', 'Kategori & rincian barang'],
    ['03', 'Pembayaran & invoice'], ['04', 'Penerimaan Barang'],
  ]);
});

test('nilai baca-saja berupa teks, bukan kotak yang terlihat bisa diketik', () => {
  const detailRow = rows.slice(rows.indexOf('export function DetailRow'), rows.indexOf('export function AttachmentButton'));
  assert.doesNotMatch(detailRow, /<Input|\bborder\b|bg-white|min-h-/, 'tanpa bingkai isian');
  assert.match(detailRow, /empty \? '—' : children/, 'nilai kosong tetap terbaca');
  assert.doesNotMatch(source, /hint=|text-\[11px\]/, 'tidak ada teks penjelas di bawah label');
});

test('Tanggal PO hanya tampil bila berbeda dari tanggal pengajuan', () => {
  assert.match(source, /function dateKey\(value: string\)/, 'tanggal dinormalisasi sebelum dibandingkan');
  assert.match(source, /const sameDate = Boolean\(poDateKey\) && poDateKey === dateKey\(p\.entry_date\)/);
  assert.match(source, /\{!sameDate && <DetailRow label="Tanggal PO">\{displayDate\(row\.createdAt\)\}<\/DetailRow>\}/);
  assert.match(source, /<DetailRow label="Tanggal">\{displayDate\(p\.entry_date\)\}<\/DetailRow>/, 'tanggal pengajuan selalu ada');
});

test('semua field Expense/Procurement tetap tersedia', () => {
  for (const label of [
    'No. PO', 'Type', 'Requester / PIC', 'Division', 'Main Category', 'Sub Category', 'Item', 'Nama Barang', 'Quantity',
    'Harga per Item', 'Subtotal', 'Payment Type', 'Ongkir + Admin', 'Discount/Cashback', 'Grand Total', 'Flow Transaction',
    'No. Invoice', 'Invoice', 'Bukti pembayaran', 'Jenis barang', 'Satuan', 'Konversi', 'Qty Hasil Konversi',
  ]) assert.ok(source.includes(`label="${label}"`), `label ${label} ada`);
  assert.match(source, /label=\{p\.staff_id \? 'Karyawan' : 'Vendor'\}/, 'penerima mengikuti karyawan/vendor');
  assert.match(source, /p\.invoice_number && <DetailRow label="No\. Invoice"/, 'No. Invoice tetap kondisional');
  assert.match(source, /row\.paymentName && <DetailRow label="Bukti pembayaran"/, 'bukti pembayaran tetap kondisional');
  assert.match(source, /p\.material_type && <DetailRow label="Jenis barang"/, 'Jenis hanya muncul saat tersimpan');
});

test('judul, penanda langkah, unduhan, dan aksi berizin tetap utuh', () => {
  assert.match(source, /<DialogTitle className="min-w-0 break-words">\{title\}<\/DialogTitle>/, 'judul panjang tidak meluber');
  assert.match(source, /<StepTrail\s+aria-label="Tahap approval"/, 'penanda langkah bersama');
  assert.match(source, /act\('invoice'\)/, 'unduh invoice');
  assert.match(source, /act\('payment'\)/, 'unduh bukti pembayaran');
  assert.match(source, /act\('receive'\)/, 'unduh bukti barang');
  assert.match(source, /downloadEvidence\(row, kind\)/, 'unduhan lewat layanan bukti');
  for (const guard of ['const revise = canEdit && profile.role !== \'inventory\' && canReviseRequest(row, profile)', 'const sendBack = canEdit && stage === \'REVIEW\' && profile.role === \'owner\'', 'const advance = canEdit && canAdvance(stage, profile.role, profile.id === row.creatorId)', 'const reject = canEdit && canReject(stage, profile.role)']) {
    assert.ok(source.includes(guard), `guard izin: ${guard}`);
  }
  assert.match(source, /\(reject \|\| advance \|\| revise \|\| sendBack\) && <DialogFooter/, 'footer aksi tetap kondisional');
  assert.match(source, /disabled=\{pending \|\| \(!!upload && !file\) \|\| receiveBlocked\} onClick=\{\(\) => void act\(\)\}>\{actions\[stage\]\}/, 'aksi tahap tetap memakai label dan syarat unggah');
  assert.doesNotMatch(source, /Riwayat|row\.history/, 'tidak ada blok riwayat');
});

test('Penerimaan Barang memakai tanggal bersama dan unggah foto 3 MB', () => {
  assert.match(source, /<AppDatePicker id="receive-date" value=\{receiveDate\} onChange=\{setReceiveDate\} disabled=\{pending\} \/>/);
  assert.match(source, /<FileField id="receive-proof"[^>]*accept=\{receivePhotoFiles\.join\(','\)\}/, 'Bukti Barang hanya menerima foto JPG/PNG/WebP');
  assert.match(source, /validateReceivePhoto\(next\)/, 'tipe/ukuran foto divalidasi validateReceivePhoto');
  assert.match(source, /URL\.revokeObjectURL\(receivePreview\)/, 'object URL dilepas saat ganti/unmount');
  assert.match(source, /<img src=\{receivePreview\} alt="Pratinjau Bukti Barang"/, 'thumbnail pratinjau dirender');
  assert.match(source, /const showReceive = stage === 'RECEIVE' \|\| Boolean\(row\.receiveDate \|\| row\.receiveName\)/, 'tampil di RECEIVE atau saat data tersimpan');
  assert.match(source, /const receiveBlocked = stage === 'RECEIVE' && \(!receiveDate \|\| !receiveFile\)/, 'tombol menunggu tanggal dan bukti');
});

test('hanya inventory dan owner yang mengisi penerimaan', () => {
  assert.match(source, /const receiveEditable = canEdit && stage === 'RECEIVE' && \(profile\.role === 'inventory' \|\| profile\.role === 'owner'\)/);
});
