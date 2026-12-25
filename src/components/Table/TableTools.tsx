import { ArrowUpDown, Download, Filter, Plus, X } from 'lucide-react';
import { FILTER_OPERATORS, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import { T_TOOLBAR_BTN, T_TOOLBAR_BTN_IDLE } from '@/lib/tableStyles';
import { AppSelect } from '@/components/AppSelect';
import { ToolPopover } from '@/components/Table/ToolPopover';

// ===== Shared Filter & Sort controls for design-system tables =====
// Each page owns its filter/sort state and applies the helpers from
// '@/lib/tableQuery' (applyFilters / applySorts) to its rows.
// Filter rules combine with AND; sort rules apply in list order (first wins).

const SELECT_CLS = 'h-8 text-[12px]';
const VALUE_OPERATORS = ['contains', 'not_contains', 'equals', 'not_equals', 'gt', 'lt'];

function RuleList({ count, addLabel, onAdd, children }: { count: number; addLabel: string; onAdd: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-col gap-2 px-3 pb-3">
      {count > 0 && <div className="min-h-0 max-h-[260px] space-y-1.5 overflow-y-auto overscroll-contain p-px">{children}</div>}
      <button type="button" onClick={onAdd} className="inline-flex h-8 w-full shrink-0 items-center justify-center gap-1.5 rounded-md border border-dashed border-input text-[12px] font-medium text-foreground transition-colors hover:bg-accent">
        <Plus className="size-3.5" aria-hidden="true" /> {addLabel}
      </button>
    </div>
  );
}

function RemoveRule({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-red-50 hover:text-red-600">
      <X className="size-3.5" aria-hidden="true" />
    </button>
  );
}

/**
 * Tombol Export.
 *
 * `count` opsional: bila diisi (dan > 0), tombol menampilkan jumlah baris yang
 * akan diekspor — dipakai tabel ber-checkbox supaya jelas bahwa yang diekspor
 * hanya baris terpilih. Tabel tanpa seleksi cukup memanggil tanpa `count`.
 */
export function ExportButton({ onClick, count }: { onClick: () => void; count?: number }) {
  return (
    <button type="button" onClick={onClick} className={`${T_TOOLBAR_BTN} ${T_TOOLBAR_BTN_IDLE}`}>
      <Download className="size-3.5" aria-hidden="true" /> Export{count ? ` (${count})` : ''}
    </button>
  );
}

export function FilterButton({ fields, value, onChange }: { fields: FieldOption[]; value: FilterRule[]; onChange: (v: FilterRule[]) => void }) {
  const active = value.length;
  const set = (i: number, patch: Partial<FilterRule>) => onChange(value.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  return (
    <ToolPopover icon={Filter} label={active > 0 ? `Filter (${active})` : 'Filter'} title="Filter" active={active > 0} action={active > 0 ? { label: 'Reset', onClick: () => onChange([]) } : null}>
      <RuleList count={active} addLabel="Tambah filter" onAdd={() => onChange([...value, { field: fields[0].key, op: 'contains', value: '' }])}>
        {value.map((r, i) => (
          <div key={i} className="flex items-center gap-1">
            <AppSelect
              bare
              value={r.field}
              onValueChange={(next) => set(i, { field: next })}
              triggerClassName={`${SELECT_CLS} w-[104px] shrink-0`}
              options={fields.map((f) => ({ value: f.key, label: f.label }))}
            />
            <AppSelect
              bare
              value={r.op}
              onValueChange={(next) => set(i, { op: next })}
              triggerClassName={`${SELECT_CLS} w-[112px] shrink-0`}
              options={FILTER_OPERATORS.map((o) => ({ value: o.key, label: o.label }))}
            />
            {VALUE_OPERATORS.includes(r.op)
              ? <input type="text" aria-label={`Nilai filter ${i + 1}`} value={r.value} onChange={(e) => set(i, { value: e.target.value })} placeholder="Nilai" className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[12px] outline-none transition-[border-color,box-shadow] focus:border-ring focus:ring-1 focus:ring-ring" />
              : <span className="flex-1" />}
            <RemoveRule label={`Hapus filter ${i + 1}`} onClick={() => onChange(value.filter((_, idx) => idx !== i))} />
          </div>
        ))}
      </RuleList>
    </ToolPopover>
  );
}

export function SortButton({ fields, value, onChange }: { fields: FieldOption[]; value: SortRule[]; onChange: (v: SortRule[]) => void }) {
  const active = value.length;
  const set = (i: number, patch: Partial<SortRule>) => onChange(value.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  return (
    <ToolPopover icon={ArrowUpDown} label={active > 0 ? `Urutkan (${active})` : 'Urutkan'} title="Urutkan" active={active > 0} action={active > 0 ? { label: 'Reset', onClick: () => onChange([]) } : null}>
      <RuleList count={active} addLabel="Tambah urutan" onAdd={() => onChange([...value, { field: fields[0].key, dir: 'asc' }])}>
        {value.map((r, i) => (
          <div key={i} className="flex items-center gap-1">
            <span className="w-4 shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">{i + 1}</span>
            <AppSelect
              bare
              value={r.field}
              onValueChange={(next) => set(i, { field: next })}
              triggerClassName={`${SELECT_CLS} min-w-0 flex-1`}
              options={fields.map((f) => ({ value: f.key, label: f.label }))}
            />
            <AppSelect
              bare
              value={r.dir}
              onValueChange={(next) => set(i, { dir: next as 'asc' | 'desc' })}
              triggerClassName={`${SELECT_CLS} w-[124px] shrink-0`}
              options={[
                { value: 'asc', label: 'Naik (A→Z, 0→9)' },
                { value: 'desc', label: 'Turun (Z→A, 9→0)' },
              ]}
            />
            <RemoveRule label={`Hapus urutan ${i + 1}`} onClick={() => onChange(value.filter((_, idx) => idx !== i))} />
          </div>
        ))}
      </RuleList>
    </ToolPopover>
  );
}
