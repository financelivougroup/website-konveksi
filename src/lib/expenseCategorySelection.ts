import { childrenOf, pathOf, type ExpenseCategory } from './expenseCategories.ts';

/**
 * Pilihan satu kategori, dari Type sampai Item.
 *
 * Nilainya adalah **id**, bukan nama. Ini bukan pilihan gaya: nama item TIDAK
 * unik — 'Visit Offline Purchase' ada di TRANSPORTATION dan MEALS sekaligus,
 * 'Support Tools' dan 'Mesin' ada di SEWING dan CUTTING. Memakai nama sebagai
 * nilai akan membuat dua kategori berbeda tampak sama.
 *
 * `itemId` boleh null karena Item memang opsional: Sub Category seperti SALARY
 * tidak punya item sama sekali.
 *
 * Dipisah dari `ExpenseCategoryCascade.tsx` mengikuti pola
 * `src/components/selectOptions.ts` — berkas komponen hanya boleh mengekspor
 * komponen agar fast-refresh tetap bekerja
 * (`react-refresh/only-export-components`).
 */
export interface CategorySelection {
  typeId: number | null;
  mainId: number | null;
  subId: number | null;
  itemId: number | null;
}

export const EMPTY_SELECTION: CategorySelection = {
  typeId: null,
  mainId: null,
  subId: null,
  itemId: null,
};

/**
 * Jalur lengkap dari pilihan bertingkat — sedalam apa pun yang sudah dipilih.
 *
 * Berhenti di tingkat terdalam yang terisi, supaya pratinjau tetap berguna saat
 * user baru memilih Type dan belum sampai Sub Category.
 */
export function selectionPath(
  rows: readonly ExpenseCategory[],
  selection: CategorySelection,
): string {
  const deepest = selection.itemId ?? selection.subId ?? selection.mainId ?? selection.typeId;
  return deepest === null ? '' : pathOf(rows, deepest);
}

/** Nama tiap tingkat untuk payload/kategori yang sudah dipilih. */
export interface CategoryNameFields {
  typeName: string;
  mainCategoryName: string;
  subCategoryName: string;
  itemName: string;
}

/** Nama-nama dari pilihan bertingkat; kosong bila tingkatnya belum dipilih. */
export function selectionNames(
  rows: readonly ExpenseCategory[],
  selection: CategorySelection,
): CategoryNameFields {
  const byId = (id: number | null) => (id === null ? undefined : rows.find((row) => row.id === id));
  return {
    typeName: byId(selection.typeId)?.name ?? '',
    mainCategoryName: byId(selection.mainId)?.name ?? '',
    subCategoryName: byId(selection.subId)?.name ?? '',
    itemName: byId(selection.itemId)?.name ?? '',
  };
}

/**
 * Cari pilihan berdasarkan nama tiap tingkat (data lama yang hanya menyimpan
 * nama). Setiap tingkat hanya dicari di bawah induk yang sudah ditemukan,
 * mengikuti aturan cascade yang sama dengan dropdown.
 */
export function selectionFromNames(
  rows: readonly ExpenseCategory[],
  names: readonly string[],
): CategorySelection {
  const match = (parentId: number | null, name: string) => {
    const target = name.trim().toLowerCase();
    if (!target) return null;
    return childrenOf(rows, parentId).find((row) => row.name.trim().toLowerCase() === target) ?? null;
  };
  const type = match(null, names[0] ?? '');
  const main = type ? match(type.id, names[1] ?? '') : null;
  const sub = main ? match(main.id, names[2] ?? '') : null;
  const item = sub ? match(sub.id, names[3] ?? '') : null;
  return {
    typeId: type?.id ?? null,
    mainId: main?.id ?? null,
    subId: sub?.id ?? null,
    itemId: item?.id ?? null,
  };
}

/**
 * Pilihan awal untuk baris/approval yang sudah tersimpan: pakai ID bila ada,
 * lalu jatuh ke pencarian nama untuk data lama tanpa ID.
 */
export function selectionFromEntry(
  rows: readonly ExpenseCategory[],
  entry: {
    categoryId?: number | null;
    itemId?: number | null;
    typeName?: string;
    mainCategoryName?: string;
    subCategoryName?: string;
    itemName?: string;
  },
): CategorySelection {
  const sub = entry.categoryId == null ? undefined : rows.find((row) => row.id === entry.categoryId);
  if (sub) {
    const main = sub.parentId === null ? undefined : rows.find((row) => row.id === sub.parentId);
    const type = main && main.parentId !== null ? rows.find((row) => row.id === main.parentId) : undefined;
    const item = entry.itemId == null ? undefined : rows.find((row) => row.id === entry.itemId);
    return {
      typeId: type?.id ?? null,
      mainId: main?.id ?? null,
      subId: sub.id,
      itemId: item?.id ?? null,
    };
  }
  const byName = selectionFromNames(rows, [
    entry.typeName ?? '',
    entry.mainCategoryName ?? '',
    entry.subCategoryName ?? '',
    entry.itemName ?? '',
  ]);
  return byName;
}