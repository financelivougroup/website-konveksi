import { lazy, Suspense, useState, useMemo, type ReactNode } from 'react';
import { Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { useAuth } from '@/contexts/AuthContext';
import { canPermanentlyDelete } from '@/lib/permissions';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { softBadgeClass, TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { LoadError } from '@/components/LoadError';
import { useLoadedList } from '@/hooks/useLoadedList';
import { notify, notifyDeleted } from '@/lib/notify';
import { useClientPagination } from '@/hooks/useClientPagination';
import { FilterButton, SortButton, ExportButton } from '@/components/Table/TableTools';
import { ColumnSettingsButton } from '@/components/Table/ColumnSettings';
import { DatePickerField } from '@/components/DatePickerField';
import { formatDate } from '@/lib/dateFormat';
import { useColumnSettings } from '@/lib/columnSettings';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import {
  fetchAll as fetchAllKaryawan,
  create as createKaryawan,
  update as updateKaryawan,
  POSISI_OPTIONS,
  STATUS_OPTIONS,
  type RegisterPenjahitRow,
} from '@/services/registerPenjahit';
import { formatDateForFilename } from '@/lib/dateFormat';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { isQrLabelAdmin, showQrLabelAdmin } from '@/services/qrLabelAdmin';
import '@/components/Production/qrAdminLight.css';

const QrTailorAdmin = lazy(() => import('./QrTailorAdmin'));
const eligibleForQr = (employee: { posisi: string | null; status: string }) =>
  employee.posisi?.toLowerCase() === 'penjahit' && employee.status.toLowerCase() === 'aktif';

// Badge status soft (lihat `softBadgeClass` di '@/lib/tableStyles'). Nilai
// disimpan sebagai nama warna, bukan kelas penuh, supaya tidak ada kelas
// setengah jadi yang tertinggal saat polanya berubah.
const STATUS_BADGE: Record<string, string> = {
  'Aktif': 'emerald',
  'Non-Aktif': 'slate',
};

const POSISI_BADGE: Record<string, string> = {
  'Leader': 'blue',
  'Penjahit': 'amber',
  'Finishing': 'violet',
};

interface KaryawanForm {
  picPenjahit: string;
  posisi: string;
  status: string;
  tanggalMulaiBekerja: string;
}

const EMPTY_FORM: KaryawanForm = { picPenjahit: '', posisi: '', status: 'Aktif', tanggalMulaiBekerja: '' };

/** Sel kosong untuk nilai tanggal yang belum diisi (pola `ExpensePage.tsx`). */
const EMPTY_CELL = <span className="text-muted-foreground">—</span>;

/**
 * Tab Karyawan di halaman Contact.
 *
 * Isinya dipindah apa adanya dari halaman `RegisterKaryawanPage` — hanya
 * `<main>` dan `<h1>` yang naik ke shell `ContactPage`, karena dua-duanya milik
 * halaman, bukan milik satu tab.
 *
 * State, pemuatan data, dan dialognya **tetap di sini** (bukan diangkat ke
 * shell) supaya tombol Refresh dan Tambah tiap tab mengurus datanya sendiri,
 * dan berpindah tab tidak memuat ulang data tab lain.
 *
 * Kunci `useColumnSettings` sengaja TIDAK diubah: menggantinya akan membuat
 * pengaturan kolom yang sudah dibuat user kembali ke awal.
 */
export function KaryawanTab({ tabs, access = 'full' }: { tabs?: ReactNode; access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  const qrAdmin = isQrLabelAdmin(profile.role);
  const qrVisible = showQrLabelAdmin(profile.role);
  const canManage = access !== 'view' && access !== 'none';
  const canDelete = canPermanentlyDelete(profile.role) && access === 'full';
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);
  const { items, setItems, loading, error: loadError, retry, refresh } = useLoadedList<RegisterPenjahitRow>(fetchAllKaryawan);
  const [search, setSearch] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sorts, setSorts] = useState<SortRule[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<RegisterPenjahitRow | null>(null);
  const [form, setForm] = useState<KaryawanForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  function openCreate() {
    if (!canManage) return;
    setEditTarget(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEdit(item: RegisterPenjahitRow) {
    if (!canManage) return;
    setEditTarget(item);
    setForm({
      picPenjahit: item.picPenjahit,
      posisi: item.posisi ?? '',
      status: item.status ?? 'Aktif',
      // Karyawan lama belum punya tanggal: form terbuka dengan picker kosong,
      // dan tombol Simpan tetap nonaktif sampai tanggalnya dipilih.
      tanggalMulaiBekerja: item.tanggalMulaiBekerja ?? '',
    });
    setModalOpen(true);
  }

  const isValid = form.picPenjahit.trim() && form.posisi && form.tanggalMulaiBekerja;

  async function handleSave() {
    if (!canManage || saving || !isValid) return;
    setSaving(true);
    const payload = {
      picPenjahit: form.picPenjahit.trim(),
      posisi: form.posisi,
      status: form.status,
      tanggalMulaiBekerja: form.tanggalMulaiBekerja,
    };
    if (editTarget) {
      const { error } = await updateKaryawan(editTarget.id, payload);
      if (error) {
        notify.error(error, 'Karyawan gagal disimpan.');
      } else {
        notify.success(`${payload.picPenjahit} disimpan.`);
        setModalOpen(false);
        void refresh();
      }
    } else {
      const { data, error } = await createKaryawan(payload);
      if (error || !data) {
        notify.error(error, 'Karyawan belum terverifikasi. Muat ulang sebelum mencoba lagi.');
      } else {
        notify.success(`${payload.picPenjahit} ditambahkan.`);
        if (qrAdmin && eligibleForQr(data)) {
          setEditTarget(data);
          // Keep the new employee open for QR setup. Do not repeat the employee insert
          // if the separate avatar RPC fails.
          setItems(previous => [...previous.filter(item => item.id !== data.id), data]);
        } else {
          setModalOpen(false);
          void refresh();
        }
      }
    }
    setSaving(false);
  }

  const filtered = useMemo(() => {
    return items.filter((d) => {
      if (!search) return true;
      const q = search.toLowerCase();
      return [d.picPenjahit, d.posisi ?? '', d.status].some((v) => String(v).toLowerCase().includes(q));
    });
  }, [items, search]);

  const KARYAWAN_FIELDS: FieldOption[] = [
    { key: 'picPenjahit', label: 'Nama Karyawan' },
    { key: 'posisi', label: 'Posisi' },
    { key: 'tanggalMulaiBekerja', label: 'Tanggal Mulai Bekerja' },
    { key: 'status', label: 'Status' },
  ];
  const rows = useMemo(() => applySorts(applyFilters(filtered.map((r) => ({ ...r } as unknown as Record<string, unknown>)), filters), sorts) as unknown as RegisterPenjahitRow[], [filtered, filters, sorts]);
  const pagination = useClientPagination(rows);

  // Bentuk kolom untuk DataGrid (variant "plain"). Sel yang butuh badge
  // memakai `render` supaya tabel bersama tidak perlu tahu soal tone status.
  const karyawanColumns = useMemo(() => [
    {
      key: 'picPenjahit', label: 'Nama Karyawan', width: '215px',
      render: (row: Record<string, unknown>) => <span className="block truncate" title={row.picPenjahit as string}>{row.picPenjahit as string}</span>,
    },
    {
      key: 'posisi', label: 'Posisi', width: '130px',
      render: (row: Record<string, unknown>) => {
        const posisi = row.posisi as string | null;
        return posisi ? <span className={softBadgeClass(POSISI_BADGE[posisi])}>{posisi}</span> : EMPTY_CELL;
      },
    },
    {
      key: 'tanggalMulaiBekerja', label: 'Tanggal Mulai Bekerja', width: '180px',
      render: (row: Record<string, unknown>) => {
        const tanggal = row.tanggalMulaiBekerja as string | null;
        return tanggal ? formatDate(tanggal) : EMPTY_CELL;
      },
    },
    {
      key: 'status', label: 'Status', width: '110px',
      render: (row: Record<string, unknown>) => (
        <span className={softBadgeClass(STATUS_BADGE[row.status as string])}>{String(row.status)}</span>
      ),
    },
  ], []);

  // Pengaturan kolom (tampil/sembunyi + freeze) dipanggil di sini, bukan di blok
  // state di atas, karena butuh urutan kolom yang baru lengkap setelah
  // `karyawanColumns` selesai disusun. Tidak ada `return` lebih awal di
  // antaranya, jadi urutan hook tetap stabil.
  const columnKeys = useMemo(() => karyawanColumns.map((c) => c.key), [karyawanColumns]);
  const {
    hidden: hiddenCols, toggle: toggleCol,
    frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols,
    headerFrozen, setHeaderFrozen,
  } = useColumnSettings('register-karyawan', columnKeys);

  // Multi-select + toolbar (same pattern as Production Monitoring RAW DATA).
  // "Select all" is owned by the grid now — it toggles every visible row and
  // replays the difference through `handleToggleRow`.
  const handleToggleRow = (id: number) => setSelectedRows(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const handleExport = () => {
    const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Nama Karyawan', 'Posisi', 'Tanggal Mulai Bekerja', 'Status'];
    const lines = rows.map((r) => [r.picPenjahit, r.posisi ?? '', r.tanggalMulaiBekerja, r.status].map(esc).join(','));
    const csv = '﻿' + [header.map(esc).join(','), ...lines].join('\r\n'); // BOM for Excel UTF-8
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `register-karyawan-${formatDateForFilename()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const handleBulkDelete = () => {
    if (!canDelete || selectedRows.size === 0) return;
    setDeleteIds(items.filter((item) => selectedRows.has(item.id)).map((item) => String(item.id)));
    setDeleteDialogOpen(true);
  };
  const handleDeleted = async (result: PermanentDeleteResult) => {
    if (editTarget && result.deletedIds.includes(String(editTarget.id))) {
      setEditTarget(null);
      setModalOpen(false);
    }
    setSelectedRows(new Set());
    setDeleteDialogOpen(false);
    await refresh();
    notifyDeleted(result, 'karyawan');
  };

  const setField = (k: keyof KaryawanForm, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2">
        {tabs}
        {canManage && <Button size="sm" onClick={openCreate}><Plus />Add</Button>}
      </div>

      <div className="flex flex-col flex-1 min-h-0 px-3 pt-2 pb-5 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="relative w-full min-w-0 md:flex-1 md:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <input type="text" placeholder="Cari nama karyawan..." value={search} onChange={e => setSearch(e.target.value)} className="w-full h-8 pl-8 pr-3 text-[12px] border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200" />
          </div>
          <FilterButton fields={KARYAWAN_FIELDS} value={filters} onChange={setFilters} />
          <SortButton fields={KARYAWAN_FIELDS} value={sorts} onChange={setSorts} />
          <ColumnSettingsButton fields={KARYAWAN_FIELDS} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
          <ExportButton onClick={handleExport} />
          {canDelete && selectedRows.size > 0 && (
            <Button onClick={handleBulkDelete} variant="destructive" size="sm">
              <Trash2 /> Hapus ({selectedRows.size})
            </Button>
          )}
        </div>

        {loading ? <TableSkeleton columns={5} /> : loadError ? <LoadError error={loadError} onRetry={retry} /> : <div className={TABLE_TEMPLATE_WRAPPER}>
          <DataTable
            variant="plain"
            fillTemplate
            fillHeight
            columns={karyawanColumns}
            data={pagination.pageRows as unknown as Record<string, unknown>[]}
            selectedRows={selectedRows}
            onToggleRow={handleToggleRow}
            onRowClick={canManage ? (row) => openEdit(row as unknown as RegisterPenjahitRow) : undefined}
            hiddenColumns={hiddenCols}
            frozenColumns={frozenCols}
            headerFrozen={headerFrozen}
            totalCount={rows.length}
            page={pagination.page}
            pageSize={pagination.pageSize}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.onPageSizeChange}
            emptyMessage={items.length === 0 ? 'Belum ada karyawan' : 'Tidak ada yang cocok'}
          />
        </div>}
      </div>

      {canDelete && (
        <PermanentDeleteDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}
          module="register_penjahit" ids={deleteIds} onDeleted={handleDeleted} />
      )}

      {/* Popup tambah/edit karyawan. `key` me-remount tiap dialog dibuka,
          jadi formnya selalu terisi dari awal (kosong atau dari baris yang
          diedit) tanpa perlu efek. */}
      <Dialog
        key={String(modalOpen)}
        open={canManage && modalOpen}
        onOpenChange={(open) => {
          if (saving) return;
          setModalOpen(open);
          if (!open) setEditTarget(null);
        }}
      >
        <DialogContent data-qr-admin-light={qrVisible || undefined} className={cn("flex max-h-[90dvh] flex-col p-4 sm:max-w-[480px] sm:p-6", qrVisible && "text-foreground")}>
          <DialogHeader>
            <DialogTitle>
              {editTarget ? 'Edit Karyawan' : 'Tambah Karyawan Baru'}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Form data karyawan.
            </DialogDescription>
          </DialogHeader>

          <div className="relative -mx-4 min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-1 sm:-mx-6 sm:px-6">
            <div className="space-y-1.5">
              <Label htmlFor="karyawan-nama">
                Nama karyawan
              </Label>
              <Input
                id="karyawan-nama"
                value={form.picPenjahit}
                onChange={(event) => setField('picPenjahit', event.target.value)}
                placeholder="Contoh: Budi Santoso"
                className="h-9 text-[13px]"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="karyawan-posisi">
                Posisi
              </Label>
              <Select value={form.posisi} onValueChange={(value) => setField('posisi', value)}>
                <SelectTrigger id="karyawan-posisi" className="h-9 text-[13px]">
                  <SelectValue placeholder="Pilih posisi" />
                </SelectTrigger>
                <SelectContent data-qr-admin-light={qrVisible || undefined}>
                  {POSISI_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option} className="text-[13px]">
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="karyawan-tanggal-mulai">
                Tanggal mulai bekerja
              </Label>
              {/* Tanpa `maxDate`: tanggal masa depan boleh dipilih, sesuai
                  keputusan pemilik produk untuk tanggal mulai kerja. */}
              <DatePickerField
                id="karyawan-tanggal-mulai"
                value={form.tanggalMulaiBekerja}
                onChange={(value) => setField('tanggalMulaiBekerja', value)}
                popoverClassName={qrVisible ? 'qr-admin-light' : undefined}
                placeholder="Pilih tanggal"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="karyawan-status">Status</Label>
              <Select value={form.status} onValueChange={(value) => setField('status', value)}>
                <SelectTrigger id="karyawan-status" className="h-9 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent data-qr-admin-light={qrVisible || undefined}>
                  {STATUS_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option} className="text-[13px]">
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {qrVisible && eligibleForQr(form) && (!qrAdmin || (editTarget && eligibleForQr(editTarget))
              ? <Suspense fallback={<Skeleton className="h-20 w-full rounded-lg" />}><QrTailorAdmin key={editTarget?.id} tailorId={qrAdmin ? editTarget?.id : undefined} /></Suspense>
              : <p className="text-xs text-muted-foreground">Simpan dulu untuk memilih avatar.</p>)}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setModalOpen(false)}
              disabled={saving}
            >
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSave()}
              disabled={!isValid || saving}
            >
              {saving && <Loader2 className="animate-spin" />}Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}