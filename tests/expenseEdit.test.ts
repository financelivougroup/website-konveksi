import assert from 'node:assert/strict';
import test from 'node:test';
import { applyExpenseEdit, categoryTrail, editFormOf, savedPayee, type ExpenseEditForm } from '../src/lib/expenseEdit.ts';
import type { ExpenseCategory } from '../src/lib/expenseCategories.ts';
import type { ExpenseEntry } from '../src/lib/expenseEntries.ts';

const category = (id: number, level: ExpenseCategory['level'], name: string, parentId: number | null) =>
  ({ id, level, name, parentId, sortOrder: id }) as ExpenseCategory;
const categories = [
  category(1, 'type', 'PURCHASE', null), category(2, 'main', 'PRODUCTION', 1),
  category(3, 'sub', 'SEWING', 2), category(4, 'item', 'Benang', 3),
];

/** Baris impor Excel: tanpa id kategori/vendor, total dibayar beda dari jumlah x harga. */
const imported = {
  id: 261, entryDate: '2026-03-02', categoryId: null, itemId: null, vendorId: null, staffId: null,
  vendorName: 'TC TOP STORE', quantity: 8, unitPrice: 22500, total: 172470, shippingAdmin: 1778, discountCashback: 0,
  totalPayment: 172470, flowTransaction: 'SALDO SHOPEE', invoiceNumber: '', namaBarang: 'Kabel', pic: 'Ana',
  proofPaymentPath: null, proofPaymentUrl: null, typeName: 'PURCHASE', mainCategoryName: 'PRODUCTION', subCategoryName: 'SEWING',
  itemName: 'Kabel', categoryPath: '', note: 'Kabel', proofPath: null, proofUrl: null, inputBy: 'import', createdAt: '2026-03-02T00:00:00Z',
  approvalId: null, benefitPaymentId: null,
} as unknown as ExpenseEntry;

const edit = (patch: Partial<ExpenseEditForm>, entry = imported) =>
  applyExpenseEdit(categories, entry, { ...editFormOf(entry), ...patch });

test('menyimpan tanpa mengubah apa pun mempertahankan baris persis seperti tersimpan', () => {
  const { input, errors } = edit({});
  const saved: Partial<ExpenseEntry> = { ...imported };
  delete saved.id;
  delete saved.createdAt;
  assert.deepEqual(errors, {});
  assert.deepEqual(input, saved);
});

test('total impor tidak bergeser saat yang diubah bukan angkanya', () => {
  for (const patch of [{ namaBarang: 'Kabel USB' }, { pic: 'Budi' }, { date: '2026-03-03' }, { shippingAdmin: '1778' }, { discountCashback: '0' }]) {
    const { input, errors } = edit(patch);
    assert.deepEqual(errors, {});
    assert.equal(input.total, 172470, JSON.stringify(patch));
    assert.equal(input.totalPayment, 172470, JSON.stringify(patch));
  }
});

test('total mengikuti jumlah, harga, ongkir, dan diskon yang diubah', () => {
  assert.deepEqual([edit({ unitPrice: '30000' }).input.total, edit({ unitPrice: '30000' }).input.totalPayment], [240000, 241778]);
  assert.equal(edit({ quantity: '10' }).input.totalPayment, 226778);
  assert.equal(edit({ shippingAdmin: '' }).input.totalPayment, 180000, 'ongkir dikosongkan berarti nol');
  assert.equal(edit({ discountCashback: '1778' }).input.totalPayment, 180000);
});

test('isian yang salah dilaporkan di isiannya masing-masing', () => {
  const { errors } = edit({ date: '', quantity: '', unitPrice: '0', flowTransaction: ' ', namaBarang: '', pic: '' });
  assert.deepEqual(Object.keys(errors).sort(), ['date', 'flowTransaction', 'namaBarang', 'pic', 'quantity', 'unitPrice']);
  assert.equal(edit({ discountCashback: '999999999' }).errors.discountCashback, 'Potongan melebihi total.');
});

test('kategori baru disalin dari master; yang belum sampai Sub Category ditolak', () => {
  const picked = edit({ category: { typeId: 1, mainId: 2, subId: 3, itemId: 4 } });
  assert.deepEqual(picked.errors, {});
  assert.equal(picked.input.categoryId, 3);
  assert.equal(picked.input.itemId, 4);
  assert.equal(picked.input.categoryPath, 'PURCHASE › PRODUCTION › SEWING › Benang');
  assert.equal(edit({ category: { typeId: 1, mainId: 2, subId: null, itemId: null } }).errors.category, 'Pilih kategori sampai Sub Category.');
});

test('penerima baru selalu tepat satu pihak: vendor atau karyawan', () => {
  const vendor = edit({ payee: { kind: 'vendor', id: 9, nama: 'Toko Baru' } }).input;
  assert.deepEqual([vendor.vendorId, vendor.staffId, vendor.vendorName], [9, null, 'Toko Baru']);
  const staff = edit({ payee: { kind: 'staff', id: 7, nama: 'Staf Contoh' } }).input;
  assert.deepEqual([staff.vendorId, staff.staffId, staff.vendorName], [null, 7, 'Staf Contoh']);
});

test('yang tersimpan tetap terbaca di form walau baris impor tidak punya id', () => {
  assert.equal(savedPayee(imported), null);
  assert.deepEqual(savedPayee({ ...imported, staffId: 7, vendorName: 'Staf Contoh' }), { kind: 'staff', id: 7, nama: 'Staf Contoh' });
  assert.equal(categoryTrail(imported), 'PURCHASE › PRODUCTION › SEWING › Kabel');
  assert.equal(categoryTrail({ ...imported, categoryPath: 'A › B' }), 'A › B');
});
