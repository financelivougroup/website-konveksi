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

function byId(rows: readonly ExpenseCategory[], id: number | null): ExpenseCategory | undefined {
  return id === null ? undefined : rows.find((row) => row.id === id);
}

function sameName(left: string | undefined, right: string | undefined): boolean {
  return (left ?? '').trim().toLowerCase() === (right ?? '').trim().toLowerCase();
}

/**
 * Susun pilihan dari satu baris kategori dengan menelusuri induknya sampai
 * Type. Inilah "trail lengkap": id tiap tingkat diturunkan dari rantai induk,
 * bukan ditebak dari nama yang bisa kembar.
 */
function selectionFromRow(
  rows: readonly ExpenseCategory[],
  row: ExpenseCategory,
): CategorySelection {
  const chain: ExpenseCategory[] = [];
  const seen = new Set<number>();
  let current: ExpenseCategory | undefined = row;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parentId === null
      ? undefined
      : rows.find((candidate) => candidate.id === current!.parentId);
  }
  const idAt = (level: ExpenseCategory['level']) => chain.find((item) => item.level === level)?.id ?? null;
  return {
    typeId: idAt('type'),
    mainId: idAt('main'),
    subId: idAt('sub'),
    itemId: idAt('item'),
  };
}

/**
 * Type dari sebuah pilihan. Bila `typeId` belum terisi (mis. pilihan disusun
 * dari Main/Sub/Item saja), induk terdalam dicari sampai tingkat Type.
 */
export function inferTypeId(
  rows: readonly ExpenseCategory[],
  selection: CategorySelection,
): number | null {
  if (selection.typeId !== null) return selection.typeId;
  const deepest = byId(rows, selection.itemId)
    ?? byId(rows, selection.subId)
    ?? byId(rows, selection.mainId);
  if (!deepest) return null;
  const seen = new Set<number>();
  let current: ExpenseCategory | undefined = deepest;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.level === 'type') return current.id;
    current = current.parentId === null
      ? undefined
      : rows.find((candidate) => candidate.id === current!.parentId);
  }
  return null;
}

/** Nama-nama dari pilihan bertingkat; kosong bila tingkatnya belum dipilih. */
export function selectionNames(
  rows: readonly ExpenseCategory[],
  selection: CategorySelection,
): CategoryNameFields {
  const typeId = inferTypeId(rows, selection);
  const idAt = (level: ExpenseCategory['level']) => {
    if (level === 'type') return typeId;
    if (level === 'main') return selection.mainId;
    if (level === 'sub') return selection.subId;
    return selection.itemId;
  };
  return {
    typeName: byId(rows, idAt('type'))?.name ?? '',
    mainCategoryName: byId(rows, idAt('main'))?.name ?? '',
    subCategoryName: byId(rows, idAt('sub'))?.name ?? '',
    itemName: byId(rows, idAt('item'))?.name ?? '',
  };
}

/** Cocokkan nama tiap tingkat di bawah satu Type yang sudah pasti. */
function matchUnderType(
  rows: readonly ExpenseCategory[],
  typeId: number,
  mainName: string,
  subName: string,
  itemName: string,
): CategorySelection | null {
  const match = (parentId: number, name: string) => {
    if (!name) return null;
    return childrenOf(rows, parentId).find((row) => sameName(row.name, name)) ?? null;
  };
  const main = match(typeId, mainName);
  const sub = main ? match(main.id, subName) : null;
  const item = sub ? match(sub.id, itemName) : null;
  if (!main) return null;
  return {
    typeId,
    mainId: main.id,
    subId: sub?.id ?? null,
    itemId: item?.id ?? null,
  };
}

/**
 * Cari pilihan berdasarkan nama tiap tingkat (data lama yang hanya menyimpan
 * nama). Bila nama Type masih dikenal, pencarian dibatasi ke bawah Type itu.
 *
 * Data lama bisa menyimpan Type `NO DIVISION` (atau kosong). Dalam kasus itu
 * Type TIDAK ditebak dari nama Main yang mungkin kembar: seluruh trail
 * Main → Sub → Item dicocokkan sekaligus, dan hasilnya hanya dipakai bila
 * tepat SATU cabang yang cocok. Dua cabang dengan nama sama dianggap ambigu
 * dan dibiarkan kosong — lebih baik user memilih ulang daripada ID salah.
 */
export function selectionFromNames(
  rows: readonly ExpenseCategory[],
  names: readonly string[],
): CategorySelection {
  const typeName = (names[0] ?? '').trim();
  const mainName = (names[1] ?? '').trim();
  const subName = (names[2] ?? '').trim();
  const itemName = (names[3] ?? '').trim();

  const knownType = typeName
    ? childrenOf(rows, null).find((row) => sameName(row.name, typeName))
    : undefined;
  if (knownType) {
    return matchUnderType(rows, knownType.id, mainName, subName, itemName) ?? EMPTY_SELECTION;
  }

  // Tanpa Type yang dikenal: cocokkan trail lengkap dan wajib unik.
  if (!mainName && !subName && !itemName) return EMPTY_SELECTION;
  const deepestLevel: ExpenseCategory['level'] = itemName ? 'item' : subName ? 'sub' : 'main';
  const deepestName = itemName || subName || mainName;
  const candidates = rows.filter((row) => row.level === deepestLevel && sameName(row.name, deepestName));
  const matches = candidates.filter((candidate) => {
    const selection = selectionFromRow(rows, candidate);
    const chain = {
      type: byId(rows, selection.typeId),
      main: byId(rows, selection.mainId),
      sub: byId(rows, selection.subId),
      item: byId(rows, selection.itemId),
    };
    if (mainName && !sameName(chain.main?.name, mainName)) return false;
    if (subName && !sameName(chain.sub?.name, subName)) return false;
    if (itemName && !sameName(chain.item?.name, itemName)) return false;
    return true;
  });
  return matches.length === 1 ? selectionFromRow(rows, matches[0]) : EMPTY_SELECTION;
}

/**
 * Pilihan awal untuk baris/approval yang sudah tersimpan: pakai ID bila ada,
 * lalu jatuh ke pencarian nama untuk data lama tanpa ID.
 *
 * Bila `categoryId` kosong tetapi `itemId` ada, rantai Item → Sub → Main →
 * Type ditelusuri supaya pilihan tetap lengkap tanpa menebak nama.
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
  const category = entry.categoryId == null ? undefined : rows.find((row) => row.id === entry.categoryId);
  if (category) {
    const selection = selectionFromRow(rows, category);
    const item = entry.itemId == null ? undefined : rows.find((row) => row.id === entry.itemId);
    if (item && selection.subId !== null && item.parentId === selection.subId) {
      selection.itemId = item.id;
    }
    return selection;
  }

  const item = entry.itemId == null ? undefined : rows.find((row) => row.id === entry.itemId);
  if (item) return selectionFromRow(rows, item);

  return selectionFromNames(rows, [
    entry.typeName ?? '',
    entry.mainCategoryName ?? '',
    entry.subCategoryName ?? '',
    entry.itemName ?? '',
  ]);
}
