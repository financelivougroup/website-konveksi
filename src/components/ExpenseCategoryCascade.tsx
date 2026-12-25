import { useMemo } from 'react';
import { AppSelect } from '@/components/AppSelect';
import type { SelectOption } from '@/components/selectOptions';
import {
  childrenOf,
  levelLabel,
  type CategoryLevel,
  type ExpenseCategory,
} from '@/lib/expenseCategories';
import type { CategorySelection } from '@/lib/expenseCategorySelection';

interface ExpenseCategoryCascadeProps {
  /** Seluruh baris kategori; komponen ini hanya menyaring, tidak memuat data. */
  rows: readonly ExpenseCategory[];
  value: CategorySelection;
  onChange: (next: CategorySelection) => void;
  /** Nonaktifkan seluruh dropdown (mis. saat menyimpan). */
  disabled?: boolean;
  /** Awalan id elemen, supaya beberapa cascade di satu halaman tidak bentrok. */
  idPrefix?: string;
  /**
   * Sembunyikan dropdown Item.
   *
   * Dipakai halaman pengelola saat menambah kategori baru: user memilih LETAK
   * kategori baru, jadi tingkat yang sedang dibuat tidak boleh ikut dipilih.
   */
  hiddenLevels?: CategoryLevel[];
  /** Label per tingkat; default mengikuti `levelLabel` (mis. `type` → Division). */
  labels?: Partial<Record<CategoryLevel, string>>;
  className?: string;
}

/**
 * Dropdown bertingkat Type → Main Category → Sub Category → Item.
 *
 * Ketentuan user "jangan tampilkan pilihan yang tidak memiliki hubungan dengan
 * kategori sebelumnya" dipenuhi SECARA STRUKTURAL: opsi setiap tingkat selalu
 * diambil dari `childrenOf(rows, indukTerpilih)`, jadi pilihan tak berhubungan
 * tidak pernah bisa muncul — bukan disaring setelah tampil, melainkan memang
 * tidak pernah dibangun.
 *
 * Mengubah tingkat atas MENGOSONGKAN seluruh tingkat di bawahnya (cascade
 * reset), mengikuti pola yang sudah dipakai ComplainPenaltiPage. Tanpa ini,
 * pilihan lama bisa tertinggal dan menunjuk kategori yang tidak lagi berada di
 * bawah induk yang baru.
 *
 * Komponen ini memakai `AppSelect` yang sudah ada, bukan dropdown baru.
 */
export function ExpenseCategoryCascade({
  rows,
  value,
  onChange,
  disabled = false,
  idPrefix = 'kategori',
  hiddenLevels = [],
  labels,
  className,
}: ExpenseCategoryCascadeProps) {
  const hide = (level: CategoryLevel) => hiddenLevels.includes(level);
  const labelFor = (level: CategoryLevel) => labels?.[level] ?? levelLabel(level);
  const hideType = hide('type');

  // Opsi tiap tingkat diturunkan dari induk yang sedang terpilih. Semuanya
  // lewat `childrenOf`, jadi aturan ketergantungan hanya ditulis SEKALI — di
  // modul murni yang sudah diuji — bukan diulang empat kali di sini.
  const typeOptions = useMemo(() => toSelectOptions(childrenOf(rows, null)), [rows]);

  // Saat Type (Division) disembunyikan, Main Category dipilih langsung dari
  // seluruh Main yang aktif di bawah Type aktif. Type-nya kemudian diturunkan
  // dari induk Main itu — bukan ditebak dari nama. Bila dua Type punya Main
  // bernama sama, label diberi konteks Type supaya pilihannya tidak ambigu.
  const flatMainOptions = useMemo(() => {
    const types = childrenOf(rows, null);
    const entries = types.flatMap((type) => childrenOf(rows, type.id).map((main) => ({ main, typeName: type.name })));
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const key = entry.main.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return entries.map(({ main, typeName }) => ({
      value: String(main.id),
      label: (counts.get(main.name.trim().toLowerCase()) ?? 0) > 1 ? `${main.name} · ${typeName}` : main.name,
    }));
  }, [rows]);

  const mainOptions = useMemo(() => {
    if (hideType) return flatMainOptions;
    return value.typeId === null ? [] : toSelectOptions(childrenOf(rows, value.typeId));
  }, [flatMainOptions, hideType, rows, value.typeId]);
  const subOptions = useMemo(
    () => (value.mainId === null ? [] : toSelectOptions(childrenOf(rows, value.mainId))),
    [rows, value.mainId],
  );
  const itemOptions = useMemo(
    () => (value.subId === null ? [] : toSelectOptions(childrenOf(rows, value.subId))),
    [rows, value.subId],
  );

  // Tingkat yang induknya belum dipilih dinonaktifkan, bukan disembunyikan:
  // tata letaknya tetap sehingga tidak melompat-lompat saat user memilih.
  // Saat Type disembunyikan, Main Category selalu bisa dipilih langsung.
  const mainDisabled = disabled || (!hideType && value.typeId === null);
  const subDisabled = disabled || value.mainId === null;
  const itemDisabled = disabled || value.subId === null;

  const handleType = (raw: string) => {
    const typeId = toId(raw);
    if (typeId === value.typeId) return;
    onChange({ typeId, mainId: null, subId: null, itemId: null });
  };

  const handleMain = (raw: string) => {
    const mainId = toId(raw);
    if (mainId === value.mainId) return;
    if (hideType) {
      // Type diturunkan dari rantai induk Main yang dipilih (trail lengkap),
      // sehingga tidak perlu dropdown Division dan tidak ada pemetaan nama.
      const main = mainId === null ? undefined : rows.find((row) => row.id === mainId && row.level === 'main');
      onChange({ typeId: main?.parentId ?? null, mainId, subId: null, itemId: null });
      return;
    }
    onChange({ ...value, mainId, subId: null, itemId: null });
  };

  const handleSub = (raw: string) => {
    const subId = toId(raw);
    if (subId === value.subId) return;
    onChange({ ...value, subId, itemId: null });
  };

  const handleItem = (raw: string) => {
    onChange({ ...value, itemId: toId(raw) });
  };

  return (
    <div className={className ?? 'grid gap-3 sm:grid-cols-2'}>
      {!hide('type') && (
        <AppSelect
          id={`${idPrefix}-type`}
          label={labelFor('type')}
          value={value.typeId === null ? '' : String(value.typeId)}
          onValueChange={handleType}
          options={typeOptions}
          placeholder={`Pilih ${labelFor('type')}…`}
          disabled={disabled}
          required
        />
      )}

      {!hide('main') && (
        <AppSelect
          id={`${idPrefix}-main`}
          label={labelFor('main')}
          value={value.mainId === null ? '' : String(value.mainId)}
          onValueChange={handleMain}
          options={mainOptions}
          placeholder={mainDisabled ? `Pilih ${labelFor('type')} dulu` : 'Pilih Main Category…'}
          disabled={mainDisabled}
          emptyMessage={`${labelFor('type')} ini belum punya Main Category.`}
          required
        />
      )}

      {!hide('sub') && (
        <AppSelect
          id={`${idPrefix}-sub`}
          label={labelFor('sub')}
          value={value.subId === null ? '' : String(value.subId)}
          onValueChange={handleSub}
          options={subOptions}
          placeholder={subDisabled ? 'Pilih Main Category dulu' : 'Pilih Sub Category…'}
          disabled={subDisabled}
          emptyMessage="Main Category ini belum punya Sub Category."
          required
        />
      )}

      {!hide('item') && (
        <AppSelect
          id={`${idPrefix}-item`}
          label={labelFor('item')}
          value={value.itemId === null ? '' : String(value.itemId)}
          onValueChange={handleItem}
          options={itemOptions}
          // Item opsional: Sub Category seperti SALARY memang tidak punya item.
          placeholder={itemDisabled ? 'Pilih Sub Category dulu' : 'Pilih Item (opsional)…'}
          disabled={itemDisabled}
          emptyMessage="Sub Category ini tidak punya Item."
        />
      )}
    </div>
  );
}

function toSelectOptions(rows: readonly ExpenseCategory[]): SelectOption[] {
  return rows.map((row) => ({ value: String(row.id), label: row.name }));
}

/** `''` (placeholder dikosongkan) dipetakan kembali ke `null`. */
function toId(raw: string): number | null {
  if (raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}