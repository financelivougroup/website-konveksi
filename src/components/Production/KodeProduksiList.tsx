import { useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import { T_CODE } from '@/lib/tableStyles';
import { productionBatchNumber } from '@/lib/productionBatch';
import { AppSelect } from '@/components/AppSelect';
import { productionStatusLabel, type ProductionStatus } from '@/types/pipeline';
import { StatusBadge } from './StatusBadge';
import type { KodeListEntry } from '@/lib/logDashboard';

// Panel kiri: satu baris per Kode Produksi Konveksi.
//
// Baris pertama adalah "Semua" — jalan pulang untuk melepas pilihan, supaya
// tidak ada keadaan tanpa cara kembali ke dashboard keseluruhan.
//
// Judul baris = Kode Produksi Konveksi (product note); Kode Produksi Client
// ditampilkan sebagai baris kedua di dalam kartu (mono, dipotong dengan `…`)
// karena kode client jauh lebih panjang daripada lebar panel.
//
// SENGAJA TANPA JUDUL PANEL. Dulu ada bilah "KODE PRODUKSI" di atas daftar;
// user memintanya dihapus (2026-09-28) bersama label lingkup di panel kanan,
// karena ketiganya hanya mengulang apa yang sudah jelas dari kartunya sendiri
// (tiap kartu sudah menampilkan kode produksi + kode client). Tinggi bilah itu
// ikut kembali ke daftar. Jangan menambahkannya kembali tanpa diminta.
//
// Daftar dipaginasi 10/20/50 dan diurutkan terbaru lebih dahulu (lihat
// `buildKodeList`); teks hitungan "N baris · N pcs" dihapus atas permintaan user.

const PAGE_SIZES = [10, 20, 50] as const;
const DEFAULT_PAGE_SIZE = 10;
const STATUS_OPTIONS = [
  { value: 'NEW', label: productionStatusLabel.NEW },
  { value: 'PROGRESS', label: productionStatusLabel.PROGRESS },
  { value: 'FINISHED', label: productionStatusLabel.FINISHED },
];

interface Props {
  entries: KodeListEntry[];
  /** null = tidak ada yang dipilih → dashboard keseluruhan. */
  selected: string | null;
  onSelect: (productNote: string | null) => void;
  /** Tidak lagi ditampilkan di UI; dipertahankan untuk kompatibilitas pemanggil. */
  totalRows?: number;
  totalQty?: number;
  loading?: boolean;
}

export function KodeProduksiList({
  entries,
  selected,
  onSelect,
  loading,
}: Props) {
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ProductionStatus | ''>('');
  const filtered = status ? entries.filter((e) => e.group.status === status) : entries;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const pageEntries = filtered.slice(start, start + pageSize);
  const from = filtered.length === 0 ? 0 : start + 1;
  const to = Math.min(start + pageSize, filtered.length);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Filter: [Semua] [Status ▾] berdampingan, tidak full-width. */}
      <div className="flex shrink-0 items-center gap-1.5 px-2 pt-2">
        <button
          type="button"
          onClick={() => onSelect(null)}
          aria-pressed={selected === null}
          className={cn(
            'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors',
            selected === null
              ? 'border-primary/40 bg-primary/5 text-slate-900'
              : 'border-border bg-card text-slate-600 hover:bg-slate-50',
          )}
        >
          <Layers className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          Semua
        </button>
        <AppSelect
          bare
          id="kode-status"
          value={status}
          onValueChange={(v) => {
            setStatus(v === 'NEW' || v === 'PROGRESS' || v === 'FINISHED' ? v : '');
            setPage(1);
          }}
          options={STATUS_OPTIONS}
          placeholder="Semua status"
          className="min-w-0 flex-1"
          triggerClassName="h-7 text-[11px]"
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2">
        {loading ? (
          <p className="px-2 py-6 text-center text-[12px] text-slate-400">Memuat…</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {filtered.length === 0 ? (
              <p className="px-2 py-6 text-center text-[12px] text-slate-400">
                {status ? 'Tidak ada kode dengan status ini.' : 'Belum ada kode produksi dengan catatan di log ini.'}
              </p>
            ) : (
              pageEntries.map(({ group }) => {
                const isActive = selected === group.productNote;
                const batch = productionBatchNumber(group.clientProductionCode);
                return (
                  <button
                    key={group.productNote}
                    type="button"
                    onClick={() => onSelect(group.productNote)}
                    aria-pressed={isActive}
                    aria-current={isActive ? 'true' : undefined}
                    className={cn(
                      'w-full text-left rounded-lg border px-2.5 py-2 transition-colors',
                      isActive
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-border bg-card hover:bg-slate-50',
                    )}
                  >
                    <span className="flex items-start gap-2">
                      {/* Foto variasi — thumbnail kecil; kalau tidak ada foto,
                          kotak abu-abu berisi ikon agar tinggi baris tetap
                          seragam dan daftar tidak terlihat berlubang. */}
                      {group.photoUrl ? (
                        <img
                          src={group.photoUrl}
                          alt={group.product}
                          loading="lazy"
                          className="h-10 w-10 shrink-0 rounded-md border border-border object-cover"
                        />
                      ) : (
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-slate-50"
                          title="Belum ada foto"
                        >
                          <ImageOff className="w-4 h-4 text-slate-300" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span
                            className={`min-w-0 flex-1 truncate text-[11px] font-bold leading-tight text-slate-900 ${T_CODE}`}
                            title={group.productNote}
                          >
                            {group.productNote}
                          </span>
                          <StatusBadge status={group.status} />
                        </span>
                        {/* Kode Produksi Client — informasi yang dicari user. */}
                        <span
                          className={`mt-0.5 block truncate text-[10px] text-slate-500 ${T_CODE}`}
                          title={group.clientProductionCode ?? undefined}
                        >
                          {group.clientProductionCode || '—'}
                        </span>
                        <span className="mt-1 block truncate text-xs font-medium text-slate-900" title={group.product}>
                          {group.product || '—'}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-slate-500" title={group.brand}>
                          Client: {group.brand || '—'}
                        </span>
                        <span className="mt-0.5 block text-xs tabular-nums text-slate-500">
                          Batch Produksi: {batch ?? '—'}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {filtered.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t px-2 py-1.5 text-[11px] text-slate-500">
          <span className="whitespace-nowrap tabular-nums">{from}–{to} dari {filtered.length}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Halaman sebelumnya"
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-border bg-card text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-1 tabular-nums">{safePage}/{totalPages}</span>
            <button
              type="button"
              aria-label="Halaman berikutnya"
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-border bg-card text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <select
              aria-label="Baris per halaman"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="h-6 rounded-md border border-border bg-card px-1 text-[11px] text-slate-600"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>{size} / page</option>
              ))}
            </select>
          </div>
        </div>
      )}

    </div>
  );
}