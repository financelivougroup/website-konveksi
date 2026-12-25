import { useEffect } from 'react';
import { ChevronDown, Layers, Search, X } from 'lucide-react';
import { KodeProduksiList } from './KodeProduksiList';
import type { KodeListEntry } from '@/lib/logDashboard';

// Pemilih Kode Produksi versi mobile (Opsi B): bar ringkas di atas dashboard
// yang membuka bottom sheet berisi daftar kode (search + status + paginasi).
// Dipakai hanya di viewport ponsel; desktop tetap memakai panel kiri.

interface Props {
  entries: KodeListEntry[];
  selected: string | null;
  onSelect: (productNote: string | null) => void;
  loading?: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const n = (value: number) => value.toLocaleString('id-ID');

export function LogMobileKodePicker({
  entries,
  selected,
  onSelect,
  loading,
  searchQuery,
  onSearchChange,
  open,
  onOpenChange,
}: Props) {
  const selectedEntry = selected ? entries.find((entry) => entry.group.productNote === selected) ?? null : null;
  const totalQty = entries.reduce((sum, entry) => sum + entry.rowQty, 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onOpenChange]);

  return (
    <>
      <button
        type="button"
        data-log-kode-picker
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
        className="flex w-full shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left transition-colors active:bg-slate-50"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
          <Layers className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-tight text-slate-900">
            {selectedEntry ? selectedEntry.group.productNote : 'Semua Kode Produksi'}
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
            {selectedEntry
              ? `${selectedEntry.group.product || '—'} · ${selectedEntry.group.brand || '—'} · ${n(selectedEntry.rowQty)} pcs · ketuk untuk ganti`
              : `${n(entries.length)} kode · ${n(totalQty)} pcs · ketuk untuk ganti`}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>

      {open && (
        <div className="fixed inset-0 z-[70] flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-slate-900/40"
            aria-hidden="true"
            onClick={() => onOpenChange(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pilih Kode Produksi"
            data-log-kode-sheet
            className="relative flex h-[78dvh] max-h-[78dvh] flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card shadow-2xl"
          >
            <div className="shrink-0 border-b border-border px-3 pb-2.5 pt-2">
              <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300" />
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-900">Pilih Kode Produksi</span>
                <button
                  type="button"
                  aria-label="Tutup pilih kode"
                  onClick={() => onOpenChange(false)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-card text-slate-500 hover:bg-slate-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  data-search-input
                  placeholder="Cari Order"
                  value={searchQuery}
                  onChange={(event) => onSearchChange(event.target.value)}
                  className="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-[12px] text-slate-700 outline-none transition-colors placeholder:text-muted-foreground focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <KodeProduksiList
                key={searchQuery}
                entries={entries}
                selected={selected}
                onSelect={(note) => {
                  onSelect(note);
                  onOpenChange(false);
                }}
                loading={loading}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
