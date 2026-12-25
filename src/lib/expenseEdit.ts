import { pathOf, type ExpenseCategory } from './expenseCategories.ts';
import { selectionNames, type CategorySelection } from './expenseCategorySelection.ts';
import { parseAmount, type ExpenseEntry } from './expenseEntries.ts';
import { computeTotal, computeTotalPayment, parseOptionalAmount, validateAmounts } from './expenseTotals.ts';

/** Isian form edit; angkanya masih teks mentah. */
export interface ExpenseEditForm {
  date: string;
  quantity: string;
  unitPrice: string;
  shippingAdmin: string;
  discountCashback: string;
  flowTransaction: string;
  namaBarang: string;
  pic: string;
  /** `null` = kategori tidak diganti. */
  category: CategorySelection | null;
  /** `null` = penerima tidak diganti. */
  payee: { kind: 'vendor' | 'staff'; id: number; nama?: string } | null;
}

export type ExpenseEditErrors = Partial<Record<Exclude<keyof ExpenseEditForm, 'payee'>, string>>;

/** Jalur kategori untuk dibaca; baris impor kadang hanya punya nama per tingkat. */
export function categoryTrail(entry: ExpenseEntry): string {
  return entry.categoryPath
    || [entry.typeName, entry.mainCategoryName, entry.subCategoryName, entry.itemName].filter(Boolean).join(' › ');
}

/** Penerima tersimpan. Baris gaji memakai karyawan; baris impor hanya punya nama. */
export function savedPayee(entry: ExpenseEntry): NonNullable<ExpenseEditForm['payee']> | null {
  if (entry.staffId !== null) return { kind: 'staff', id: entry.staffId, nama: entry.vendorName };
  if (entry.vendorId !== null) return { kind: 'vendor', id: entry.vendorId, nama: entry.vendorName };
  return null;
}

export function editFormOf(entry: ExpenseEntry): ExpenseEditForm {
  return {
    date: entry.entryDate,
    quantity: String(entry.quantity),
    unitPrice: String(entry.unitPrice),
    shippingAdmin: entry.shippingAdmin ? String(entry.shippingAdmin) : '',
    discountCashback: entry.discountCashback ? String(entry.discountCashback) : '',
    flowTransaction: entry.flowTransaction,
    namaBarang: entry.namaBarang,
    pic: entry.pic,
    category: null,
    payee: null,
  };
}

/**
 * Susun baris hasil edit.
 *
 * Bagian yang tidak disentuh dipertahankan persis seperti tersimpan. Baris
 * impor Excel tidak punya id kategori maupun vendor, dan sebagian harganya
 * berdesimal; semuanya harus tetap bisa dibetulkan tanpa memilih ulang.
 */
export function applyExpenseEdit(
  rows: readonly ExpenseCategory[],
  entry: ExpenseEntry,
  form: ExpenseEditForm,
): { input: Omit<ExpenseEntry, 'id' | 'createdAt'>; errors: ExpenseEditErrors } {
  const errors: ExpenseEditErrors = {};
  const input: Omit<ExpenseEntry, 'id' | 'createdAt'> & Partial<Pick<ExpenseEntry, 'id' | 'createdAt'>> = { ...entry };
  delete input.id;
  delete input.createdAt;
  const saved = editFormOf(entry);

  input.entryDate = form.date;
  if (!form.date) errors.date = 'Isi tanggal.';

  if (form.quantity !== saved.quantity) {
    const quantity = parseAmount(form.quantity);
    if (quantity === null) errors.quantity = 'Isi jumlah lebih dari 0.';
    else input.quantity = quantity;
  }
  if (form.unitPrice !== saved.unitPrice) {
    const unitPrice = parseAmount(form.unitPrice);
    if (unitPrice === null) errors.unitPrice = 'Isi harga lebih dari 0.';
    else input.unitPrice = unitPrice;
  }
  if (form.shippingAdmin !== saved.shippingAdmin) {
    const shippingAdmin = parseOptionalAmount(form.shippingAdmin);
    if (shippingAdmin === null) errors.shippingAdmin = 'Periksa nominalnya.';
    else input.shippingAdmin = shippingAdmin;
  }
  if (form.discountCashback !== saved.discountCashback) {
    const discountCashback = parseOptionalAmount(form.discountCashback);
    if (discountCashback === null) errors.discountCashback = 'Periksa nominalnya.';
    else input.discountCashback = discountCashback;
  }
  // Total baru dihitung kalau salah satu angkanya diubah, sama seperti trigger
  // `expense_entry_totals`. Total impor adalah nilai yang benar-benar dibayar dan
  // bisa beda dari jumlah x harga, jadi tidak boleh berubah tanpa diminta.
  const amountsTouched = (['quantity', 'unitPrice', 'shippingAdmin', 'discountCashback'] as const)
    .some(key => (input[key] || 0) !== (entry[key] || 0));
  if (amountsTouched) {
    input.total = computeTotal(input.quantity, input.unitPrice);
    input.totalPayment = computeTotalPayment(input);
    if (!errors.quantity && !errors.unitPrice && !errors.discountCashback && !errors.shippingAdmin && validateAmounts(input)) {
      errors.discountCashback = 'Potongan melebihi total.';
    }
  }

  input.flowTransaction = form.flowTransaction.trim();
  if (!input.flowTransaction) errors.flowTransaction = 'Pilih sumber dana.';
  input.namaBarang = form.namaBarang.trim();
  if (!input.namaBarang) errors.namaBarang = 'Isi nama barang.';
  input.pic = form.pic.trim();
  if (!input.pic) errors.pic = 'Pilih PIC.';

  if (form.category) {
    // Nama disalin dari master, bukan dari label dropdown: catatan biaya adalah
    // dokumen historis dan jalurnya harus sama dengan halaman Kategori Biaya.
    const names = selectionNames(rows, form.category);
    const deepest = form.category.itemId ?? form.category.subId;
    if (deepest === null || !names.typeName || !names.mainCategoryName || !names.subCategoryName) {
      errors.category = 'Pilih kategori sampai Sub Category.';
    } else {
      Object.assign(input, names, {
        categoryId: form.category.subId, itemId: form.category.itemId, categoryPath: pathOf(rows, deepest),
      });
    }
  }

  const payeeName = form.payee?.nama?.trim();
  if (form.payee && payeeName) {
    // Tepat satu pihak: vendor untuk pembelian, karyawan untuk gaji.
    input.vendorId = form.payee.kind === 'vendor' ? form.payee.id : null;
    input.staffId = form.payee.kind === 'staff' ? form.payee.id : null;
    input.vendorName = payeeName;
  }

  return { input, errors };
}
