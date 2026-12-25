import { Columns3, Pin } from 'lucide-react';
import { ToolPopover } from '@/components/Table/ToolPopover';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

// ===== Pengaturan kolom: hide/show + freeze, berlaku untuk semua tabel =====
// Hook `useColumnSettings` ada di '@/lib/columnSettings'; file ini hanya
// berisi komponen supaya fast-refresh tetap bekerja.

export interface ColumnOption { key: string; label: string }

// Menyembunyikan kolom pada tabel tangan lewat <colgroup> — pasang sebagai
// anak pertama <table>, urutannya harus sama persis dengan kolom tabel
// (termasuk kolom checkbox). Kolom dengan key di `hidden` jadi display:none.
export function HiddenColgroup({ hidden, cols }: { hidden: Set<string>; cols: string[] }) {
  return (
    <colgroup>
      {cols.map((c, i) => (
        <col key={c + i} style={hidden.has(c) ? { display: 'none' } : undefined} />
      ))}
    </colgroup>
  );
}

export function ColumnSettingsButton({
  fields, hidden, onToggle,
  frozen, onToggleFreeze, onToggleFreezeAll, headerFrozen, onToggleHeaderFrozen,
}: {
  fields: ColumnOption[];
  hidden: Set<string>;
  onToggle: (key: string) => void;
  /**
   * Kolom yang dibekukan (menempel di kiri saat digeser horizontal).
   *
   * Seluruh props freeze bersifat OPSIONAL supaya tombol ini tetap bisa dipakai
   * tabel yang belum punya fitur freeze: tanpa handler-nya, baris pin tidak
   * dirender sama sekali — lebih baik tidak ada tombol daripada tombol mati.
   */
  frozen?: Set<string>;
  onToggleFreeze?: (key: string) => void;
  onToggleFreezeAll?: () => void;
  /** Header menempel saat scroll vertikal. Default grid: aktif. */
  headerFrozen?: boolean;
  onToggleHeaderFrozen?: (value: boolean) => void;
}) {
  const hiddenCount = fields.filter((f) => hidden.has(f.key)).length;
  const freezeOn = frozen !== undefined && onToggleFreeze !== undefined;
  const frozenCount = freezeOn ? fields.filter((f) => frozen.has(f.key)).length : 0;
  const visibleCount = fields.length - hiddenCount;
  const allFrozen = freezeOn && visibleCount > 0 && frozenCount === visibleCount;

  const label = `Kolom${hiddenCount > 0 ? ` (${visibleCount}/${fields.length})` : ''}${frozenCount > 0 ? ` · ${frozenCount} beku` : ''}`;

  return (
    <ToolPopover
      icon={Columns3}
      label={label}
      title="Kolom"
      align="end"
      className="w-[min(272px,calc(100vw-24px))]"
      // Kolom beku terlihat sendiri di tabel; yang perlu ditandai hanya kolom yang hilang.
      active={hiddenCount > 0}
      action={hiddenCount > 0 ? { label: 'Tampilkan semua', onClick: () => { for (const f of fields) if (hidden.has(f.key)) onToggle(f.key); } } : null}
    >
      {onToggleHeaderFrozen && (
        <label className="mx-1.5 flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-[13px] hover:bg-accent">
          <Checkbox checked={headerFrozen ?? true} onCheckedChange={(next) => onToggleHeaderFrozen(next === true)} />
          Bekukan header
        </label>
      )}
      <div className="min-h-0 max-h-[300px] flex-1 overflow-y-auto overscroll-contain border-t px-1.5 py-1">
        {fields.map((f) => {
          const isHidden = hidden.has(f.key);
          const isFrozen = freezeOn && frozen.has(f.key);
          return (
            <div key={f.key} className="flex h-9 items-center gap-1 rounded-md pl-1.5 pr-0.5 hover:bg-accent">
              <label className="flex h-full min-w-0 grow cursor-pointer items-center gap-2">
                <Checkbox checked={!isHidden} onCheckedChange={() => onToggle(f.key)} />
                <span className={cn('truncate text-[13px]', isHidden && 'text-muted-foreground')}>{f.label}</span>
              </label>
              {freezeOn && (
                <button
                  type="button"
                  onClick={() => onToggleFreeze(f.key)}
                  aria-pressed={isFrozen}
                  // Kolom tersembunyi tidak dirender, jadi membekukannya tidak
                  // ada artinya — dan kalau dibiarkan, kolom di sebelahnya
                  // memakai offset yang terlalu kecil lalu saling menutupi.
                  disabled={isHidden}
                  className={cn(
                    'inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-30',
                    isFrozen ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                  // Kolom beku selalu berurutan dari kiri supaya urutan kolom
                  // di layar tidak berubah (lihat src/lib/columnFreeze.ts).
                  title={isFrozen ? `Lepas beku ${f.label}` : `Bekukan ${f.label} (kolom di kirinya ikut beku)`}
                >
                  {isFrozen ? <Pin className="size-3.5 fill-current" aria-hidden="true" /> : <Pin className="size-3.5" aria-hidden="true" />}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {freezeOn && (
        <div className="shrink-0 border-t p-1.5">
          <button type="button" onClick={onToggleFreezeAll} disabled={visibleCount === 0} className="h-8 w-full rounded-md text-[12px] font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">
            {allFrozen ? 'Lepas semua beku' : 'Bekukan semua kolom'}
          </button>
        </div>
      )}
    </ToolPopover>
  );
}
