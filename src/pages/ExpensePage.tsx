import { useCallback, useEffect, useMemo, useState } from 'react';
import { Columns3, Copy, ExternalLink, Eye, Paperclip, Pencil, Plus, RefreshCw, Search, Table2, Trash2 } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { ExpenseApprovals } from '@/components/Expense/ExpenseApprovals';
import { ExpenseDetail } from '@/components/Expense/ExpenseDetail';
import { ExpenseRequestDialog } from '@/components/Expense/ExpenseRequestDialog';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { AttachReceiptDialog } from '@/components/Modals/AttachReceiptDialog';
import { ExpenseDialog } from '@/components/Modals/ExpenseDialog';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { PillTabs } from '@/components/Production/PillTabs';
import { toOptions } from '@/components/selectOptions';
import { ColumnSettingsButton } from '@/components/Table/ColumnSettings';
import { DataTable } from '@/components/Table/DataTable';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { ExportButton, FilterButton, SortButton } from '@/components/Table/TableTools';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useColumnSettings } from '@/lib/columnSettings';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { formatDate, formatDateForFilename } from '@/lib/dateFormat';
import { canAdvance, canReject, stageTones } from '@/lib/expenseApproval';
import type { ExpenseCategory } from '@/lib/expenseCategories';
import { expensesToCsv, filterExpenses, monthFilterOptions, valueOptions, type ExpenseEntry } from '@/lib/expenseEntries';
import { canReviseRequest, expenseList, visibleExpenses } from '@/lib/expenseList';
import { notify, notifyDeleted } from '@/lib/notify';
import { clampPage, paginate } from '@/lib/pagination';
import { canEditSalary, canPermanentlyDelete, SALARY_EDIT_HINT } from '@/lib/permissions';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import { softBadgeClass, T_ROW_BTN, TABLE_TEMPLATE_EDGE_PAD, TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';
import { cn, formatCurrency } from '@/lib/utils';
import { listApprovals, type ExpenseApproval } from '@/services/expenseApprovals';
import { fetchAll as fetchCategories } from '@/services/expenseCategories';
import * as expenseSvc from '@/services/expenseEntries';
import { fetchAll as fetchStaff, type RegisterPenjahitRow } from '@/services/registerPenjahit';
import { fetchActive as fetchActiveVendors, type VendorRow } from '@/services/vendors';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';

type Row = Record<string, unknown>;

const EMPTY_CELL = <span className="text-muted-foreground">—</span>;

/** Teks biasa, terpotong di batas kolomnya. Warna hanya dipakai untuk status. */
const textCell = (key: string, className?: string) => (row: Row) => {
  const value = String(row[key] ?? '');
  return value ? <span title={value} className={cn('block max-w-full truncate', className)}>{value}</span> : EMPTY_CELL;
};
const moneyCell = (key: string) => (row: Row) => formatCurrency(Number(row[key]) || 0);

const FILTER_FIELDS: FieldOption[] = [
  { key: 'entryDate', label: 'Tanggal' },
  { key: 'vendorName', label: 'Vendor' },
  { key: 'categoryPath', label: 'Kategori' },
  { key: 'typeName', label: 'Type' },
  { key: 'note', label: 'Keterangan' },
  { key: 'totalPayment', label: 'Nominal' },
  { key: 'stageLabel', label: 'Tahap' },
  { key: 'inputBy', label: 'Input By' },
];

/**
 * Nama karyawan yang layak jadi PIC: hanya yang **Aktif**, unik, urut abjad.
 *
 * Karyawan non-aktif disembunyikan supaya tidak terpilih lagi, mengikuti pola
 * yang sudah dipakai `PlanningProduksiPage`. Nama yang sudah ada tetap tampil
 * di baris lama karena PIC disalin ke baris, bukan dirujuk lewat id.
 */
function activeStaffNames(rows: readonly RegisterPenjahitRow[]): string[] {
  const names = new Set<string>();
  for (const row of rows) {
    if ((row.status ?? 'Aktif').toLowerCase() !== 'aktif') continue;
    const nama = row.picPenjahit?.trim();
    if (nama) names.add(nama);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Karyawan aktif BESERTA id-nya, untuk pilihan penerima gaji.
 *
 * `activeStaffNames` di atas membuang id karena dropdown PIC hanya menyimpan
 * nama. Memilih penerima GAJI berbeda: `expense_entries.staff_id` menyimpan id,
 * jadi daftarnya harus membawa id. Id yang lebih kecil menang bila ada nama
 * kembar, supaya pilihannya stabil antar pemuatan.
 */
function activeStaffs(rows: readonly RegisterPenjahitRow[]): Array<{ id: number; nama: string }> {
  const byName = new Map<string, number>();
  for (const row of rows) {
    if ((row.status ?? 'Aktif').toLowerCase() !== 'aktif') continue;
    const nama = row.picPenjahit?.trim();
    if (!nama) continue;
    const existing = byName.get(nama);
    if (existing === undefined || row.id < existing) byName.set(nama, row.id);
  }
  return [...byName.entries()]
    .map(([nama, id]) => ({ id, nama }))
    .sort((a, b) => a.nama.localeCompare(b.nama));
}

export function ExpensePage({ access, initialApproval }: { access: AccessLevel; initialApproval?: string }) {
  const canEdit = access === 'edit' || access === 'full';
  const { profile } = useAuth();
  const canManage = profile.role === 'owner' || profile.role === 'finance';
  const canDelete = access === 'full' && canPermanentlyDelete(profile.role);
  const [view, setView] = useState<'kanban' | 'table'>('kanban');
  const [mine, setMine] = useState(false);
  const [selected, setSelected] = useState<string | null>(initialApproval ?? null);

  const [requests, setRequests] = useState<ExpenseApproval[]>([]);
  const [ledger, setEntries] = useState<ExpenseEntry[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [vendors, setVendors] = useState<VendorRow[]>([]);
  /** Nama karyawan aktif dari Contact, untuk dropdown PIC. */
  const [staffNames, setStaffNames] = useState<string[]>([]);
  /** Karyawan aktif + id-nya, untuk pilihan penerima gaji. */
  const [staffs, setStaffs] = useState<Array<{ id: number; nama: string }>>([]);
  const [failure, setFailure] = useState<{ ledger?: string; approvals?: string }>({});

  // Data lama tetap tampil selama dimuat ulang. Kecuali akunnya berganti: hasil
  // baca milik akun lain tidak boleh sempat terlihat.
  const account = `${profile.id}:${profile.role}:${profile.orangId}`;
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState({ account: '', revision: 0 });
  const loading = loaded.account !== account;
  const refreshing = !loading && loaded.revision !== revision;

  const { entries, approvals } = useMemo(() => visibleExpenses(loading ? [] : ledger, loading ? [] : requests, profile),
    [ledger, requests, loading, profile]);
  const returned = approvals.filter(row => row.stage === 'REVISION' && row.creatorId === profile.id);
  const ownId = mine && canManage ? profile.id : undefined;
  const list = useMemo(() => expenseList(entries, approvals, ownId), [entries, approvals, ownId]);

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sorts, setSorts] = useState<SortRule[]>([]);
  const [month, setMonth] = useState('');
  const [type, setType] = useState('');
  const [mainCategory, setMainCategory] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ExpenseEntry | null>(null);
  const [viewTarget, setViewTarget] = useState<ExpenseEntry | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<ExpenseEntry | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const clearSelection = useCallback(() => setSelectedRows(new Set()), []);

  // Catatan hasil approval hanya bisa ditindak owner, jadi hanya owner yang
  // bisa mencentangnya. Pengajuan yang belum diposting ber-id teks dan dilewati.
  const handleToggleRow = useCallback((id: number) => {
    const entry = entries.find(row => row.id === id);
    if (!entry || (entry.approvalId && profile.role !== 'owner')) return;
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [entries, profile.role]);

  // `.then()`, bukan `await`: setState sinkron di badan effect ditolak
  // `react-hooks/set-state-in-effect`.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      expenseSvc.fetchAll(), fetchCategories(), fetchActiveVendors(), fetchStaff(),
      listApprovals().then(rows => ({ rows, error: '' }), err => ({ rows: [], error: err.message || 'Gagal memuat pengajuan.' })),
    ]).then(([expenses, categories, vendors, staff, approvals]) => {
      if (cancelled) return;
      setEntries(expenses.data ?? []);
      setRequests(approvals.rows);
      setFailure({ ledger: expenses.error?.message, approvals: approvals.error });
      setCategories(categories.data ?? []);
      setVendors(vendors.data ?? []);
      setStaffNames(activeStaffNames(staff.data ?? []));
      setStaffs(activeStaffs(staff.data ?? []));
      const options = categories.error ?? vendors.error ?? staff.error;
      if (options) notify.error(options, 'Pilihan kategori, vendor, atau karyawan gagal dimuat.');
      setLoaded({ account, revision });
    }).catch((error) => {
      if (cancelled) return;
      setEntries([]);
      setRequests([]);
      const message = error?.message || 'Gagal memuat Expense.';
      setFailure({ ledger: message, approvals: message });
      setLoaded({ account, revision });
    });
    return () => { cancelled = true; };
  }, [account, revision]);

  const refresh = useCallback(() => {
    clearSelection();
    setRevision(value => value + 1);
  }, [clearSelection]);
  const openRow = useCallback((row: Row) => {
    if (row.approval) setSelected((row.approval as ExpenseApproval).id);
    else if (typeof row.id === 'number') setViewTarget(row as unknown as ExpenseEntry);
  }, []);

  const visibleRows = useMemo(() => {
    const scoped = filterExpenses(list, { month, type, mainCategory, query: search });
    return applySorts(applyFilters([...scoped], filters), sorts);
  }, [list, month, type, mainCategory, search, filters, sorts]);
  // Dijepit supaya filter yang mempersempit hasil tidak menyisakan halaman kosong.
  const safePage = clampPage(page, visibleRows.length, pageSize);
  const pagedRows = useMemo(() => paginate(visibleRows, safePage, pageSize), [visibleRows, safePage, pageSize]);
  /** Setiap penyaring kembali ke halaman 1. */
  const fromFirstPage = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  // Urutan kolom mengikuti daftar yang ditulis user. Division dan Keterangan
  // sengaja tidak ditampilkan; datanya tetap tersimpan dan ikut diekspor.
  const expenseColumns = useMemo(() => [
    {
      key: 'entryDate', label: 'Date Invoice', width: '110px',
      render: (row: Row) => row.entryDate ? formatDate(row.entryDate as string) : EMPTY_CELL,
    },
    { key: 'mainCategoryName', label: 'Main Category', width: '140px', render: textCell('mainCategoryName') },
    { key: 'subCategoryName', label: 'Sub Category', width: '140px', render: textCell('subCategoryName') },
    // Kapital semua: permintaan user, supaya seragam walau sumbernya campur.
    { key: 'itemName', label: 'Item', width: '260px', render: textCell('itemName', 'uppercase') },
    { key: 'namaBarang', label: 'Nama Barang', width: '320px', render: textCell('namaBarang') },
    // Vendor untuk pembelian, nama karyawan untuk baris gaji.
    { key: 'vendorName', label: 'Vendor / Karyawan', width: '180px', render: textCell('vendorName') },
    {
      key: 'quantity', label: 'Jumlah', align: 'right' as const, width: '80px',
      render: (row: Row) => (Number(row.quantity) || 0).toLocaleString('id-ID'),
    },
    { key: 'unitPrice', label: 'Harga/Item', align: 'right' as const, width: '110px', render: moneyCell('unitPrice') },
    { key: 'total', label: 'Total', align: 'right' as const, width: '120px', render: moneyCell('total') },
    { key: 'shippingAdmin', label: 'Ongkir + Admin', align: 'right' as const, width: '120px', render: moneyCell('shippingAdmin') },
    { key: 'discountCashback', label: 'Discount/Cashback', align: 'right' as const, width: '144px', render: moneyCell('discountCashback') },
    { key: 'totalPayment', label: 'Total Payment', align: 'right' as const, width: '130px', render: moneyCell('totalPayment') },
    {
      key: 'stageLabel', label: 'Tahap', width: '210px',
      render: (row: Row) => {
        const request = row.approval as ExpenseApproval | undefined;
        const actionable = canEdit && request && (canAdvance(request.stage, profile.role, request.creatorId === profile.id)
          || canReject(request.stage, profile.role) || canReviseRequest(request, profile));
        return (
          <button type="button" title="Buka detail" onClick={(event) => { event.stopPropagation(); openRow(row); }}
            className="inline-flex items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className={softBadgeClass(stageTones[request?.stage ?? 'POSTED'])}>{String(row.stageLabel)}</span>
            {actionable && <span className="font-medium underline underline-offset-2">Proses</span>}
          </button>
        );
      },
    },
    { key: 'flowTransaction', label: 'Flow Transaction', width: '150px', render: textCell('flowTransaction') },
    {
      key: 'proofPayment', label: 'Proof Payment from PIC', align: 'center' as const, width: '170px',
      render: (row: Row) => {
        if (row.approval) return (row.approval as ExpenseApproval).paymentName
          ? <Button variant="link" className="h-auto p-0 text-[12px]" onClick={() => openRow(row)}>Bukti bayar</Button> : EMPTY_CELL;
        const url = row.proofPaymentUrl as string | null;
        if (!url) return EMPTY_CELL;
        return (
          <a href={url} target="_blank" rel="noreferrer" title="Lihat bukti pembayaran" aria-label="Lihat bukti pembayaran"
            onClick={(event) => event.stopPropagation()}
            className={cn(T_ROW_BTN, 'inline-flex text-muted-foreground hover:bg-accent hover:text-foreground')}>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        );
      },
    },
    { key: 'pic', label: 'PIC', width: '140px', render: textCell('pic') },
  ], [canEdit, openRow, profile]);

  // Urutan kolom dipakai hook untuk merapikan daftar beku menjadi awalan yang
  // rapat; daftar yang berlubang akan mengubah urutan kolom di layar.
  const expenseColumnKeys = useMemo(() => expenseColumns.map((c) => c.key), [expenseColumns]);
  const { hidden: hiddenCols, toggle: toggleCol, frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols, headerFrozen, setHeaderFrozen } = useColumnSettings('expense', expenseColumnKeys);

  const monthOptions = useMemo(() => monthFilterOptions(list), [list]);
  const typeOptions = useMemo(() => toOptions(valueOptions(list, 'type')), [list]);
  const mainOptions = useMemo(() => toOptions(valueOptions(list, 'mainCategory')), [list]);
  const deletable = entries.filter(entry => !entry.approvalId && selectedRows.has(entry.id));

  const openPermanentDelete = (ids: readonly string[]) => {
    if (!canDelete || ids.length === 0) return;
    setViewTarget(null);
    setDeleteIds([...ids]);
    setDeleteDialogOpen(true);
  };
  const handleDeleted = async (result: PermanentDeleteResult) => {
    const deleted = new Set(result.deletedIds);
    setEntries(rows => rows.filter(row => !deleted.has(String(row.id))));
    setDeleteDialogOpen(false);
    refresh();
    notifyDeleted(result, 'catatan biaya');
  };
  const openForm = (entry: ExpenseEntry | null) => {
    setViewTarget(null);
    setEditTarget(entry);
    setDialogOpen(true);
  };
  const closeForm = () => {
    setDialogOpen(false);
    setEditTarget(null);
  };
  // Duplikat membuka form pengajuan yang sudah terisi, tidak langsung menulis.
  // Lampirannya tidak ikut: berkas itu milik catatan asal.
  const duplicate = (entry: ExpenseEntry) => openForm({
    ...entry, id: 0, approvalId: null, entryDate: new Date().toLocaleDateString('sv-SE'), proofPath: null, proofUrl: null,
  });

  /** Tindakan satu catatan, dipakai bilah pilihan dan kaki detail. */
  const entryActions = (entry: ExpenseEntry, inDetail = false) => {
    if (!canEdit || !canManage || (entry.approvalId && profile.role !== 'owner')) return null;
    const locked = entry.benefitPaymentId ? 'Catatan ini diatur dari Target Jahit.'
      : entry.staffId !== null && !canEditSalary(profile.role) ? SALARY_EDIT_HINT : undefined;
    const removable = inDetail && canDelete && !entry.approvalId;
    if (inDetail && locked && !removable) return null;
    return <>
      {removable && <Button type="button" variant="outline" size="sm" className="mr-auto text-destructive" onClick={() => openPermanentDelete([String(entry.id)])}><Trash2 />Hapus</Button>}
      {!(inDetail && locked) && <>
        <Button type="button" variant="outline" size="sm" disabled={Boolean(locked)} title={locked} onClick={() => duplicate(entry)}><Copy />Duplikat</Button>
        <Button type="button" variant="outline" size="sm" disabled={Boolean(locked)} title={locked} onClick={() => { setViewTarget(null); setReceiptTarget(entry); }}><Paperclip />Invoice</Button>
        <Button type="button" variant={inDetail ? 'default' : 'outline'} size="sm" disabled={Boolean(locked)} title={locked} onClick={() => openForm(entry)}><Pencil />Edit</Button>
      </>}
    </>;
  };

  const exportCsv = () => {
    const csv = expensesToCsv(visibleRows.filter(row => !row.approval?.receiptOnly), true);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `expense-${formatDateForFilename()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const formData = { history: entries, categories, vendors, staffNames, staffs: canManage ? staffs : [], actor: profile.displayName || profile.username };
  // Tabel menggabungkan catatan dan pengajuan, jadi salah satu gagal berarti belum lengkap.
  const problem = loading ? '' : view === 'kanban' ? failure.approvals : failure.ledger || failure.approvals;

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PageHeader title="Expense" className="px-3 pt-3">
        <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang Expense" title="Muat ulang" disabled={loading || refreshing} onClick={refresh}>
          <RefreshCw className={refreshing ? 'animate-spin' : undefined} />
        </Button>
        {canEdit && <Button size="sm" disabled={loading} onClick={() => openForm(null)}><Plus />Buat Pengajuan</Button>}
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
        <PillTabs
          items={[{ id: 'kanban', label: 'Kanban', icon: Columns3 }, { id: 'table', label: 'List', icon: Table2 }]}
          active={view}
          aria-label="Tampilan Expense"
          onChange={setView}
        />
        {canManage && <Button variant={mine ? 'default' : 'outline'} size="sm" aria-pressed={mine}
          onClick={() => { setMine(!mine); setPage(1); clearSelection(); }}>Expense Saya</Button>}
        {returned.length > 0 && <Button variant="outline" size="sm" onClick={() => {
          setView('kanban'); setMine(canManage); setPage(1); clearSelection();
          if (returned.length === 1) setSelected(returned[0].id);
        }}>Perlu Revisi ({returned.length})</Button>}
      </div>

      {problem && <LoadError error={problem} onRetry={refresh} />}
      <ExpenseApprovals key={`${profile.id}-${mine}`} profile={profile} canEdit={canEdit} kanban={view === 'kanban' && !problem} loading={loading}
        rows={ownId ? approvals.filter(row => row.creatorId === ownId) : approvals} form={formData}
        selected={selected} onSelect={setSelected} onChanged={refresh}
        onPosted={() => { setPage(1); refresh(); }} />

      {view === 'table' && !problem && (
        <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden pb-5 pt-3', TABLE_TEMPLATE_EDGE_PAD)}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative w-full md:max-w-xs md:flex-1">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                aria-label="Cari catatan biaya"
                placeholder="Cari vendor, barang, atau nominal"
                value={search}
                onChange={(event) => fromFirstPage(setSearch)(event.target.value)}
                className="h-8 w-full rounded-lg border border-gray-200 pl-8 pr-3 text-[12px] outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
              />
            </div>
            <div className="flex items-center gap-2 max-sm:w-full">{([
              ['bulan', month, setMonth, monthOptions, 'Semua bulan'],
              ['division', type, setType, typeOptions, 'Semua Divisi'],
              ['main', mainCategory, setMainCategory, mainOptions, 'Semua Main'],
            ] as const).map(([id, value, set, options, placeholder]) => (
              <AppSelect key={id} bare id={`expense-${id}`} value={value} onValueChange={fromFirstPage(set)} options={options} placeholder={placeholder}
                triggerClassName="h-8 w-[140px] rounded-lg text-[12px] max-sm:flex-1" />
            ))}</div>
            <FilterButton fields={FILTER_FIELDS} value={filters} onChange={fromFirstPage(setFilters)} />
            <SortButton fields={FILTER_FIELDS} value={sorts} onChange={fromFirstPage(setSorts)} />
            <ColumnSettingsButton fields={FILTER_FIELDS} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
            <ExportButton onClick={exportCsv} />
            {!loading && <span className="ml-auto text-[11px] text-muted-foreground">
              {visibleRows.length === list.length ? '' : `${visibleRows.length} dari `}{list.length} catatan
            </span>}
          </div>

          {loading ? <TableSkeleton columns={9} /> : <div className={TABLE_TEMPLATE_WRAPPER}>
            <DataTable
              variant="plain"
              fillHeight
              fillTemplate
              columns={expenseColumns}
              data={pagedRows}
              selectedRows={selectedRows}
              onToggleRow={handleToggleRow}
              onRowClick={openRow}
              rowActions={(row) => <>
                <Button type="button" variant="outline" size="sm" onClick={() => openRow(row)}><Eye />Lihat</Button>
                {typeof row.id === 'number' && entryActions(row as unknown as ExpenseEntry)}
              </>}
              bulkActions={canDelete && deletable.length > 0 && (
                <Button type="button" variant="destructive" size="sm" onClick={() => openPermanentDelete(deletable.map(entry => String(entry.id)))}>
                  <Trash2 />Hapus ({deletable.length})
                </Button>
              )}
              hiddenColumns={hiddenCols}
              frozenColumns={frozenCols}
              headerFrozen={headerFrozen}
              totalCount={visibleRows.length}
              page={safePage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={fromFirstPage(setPageSize)}
              emptyMessage={
                <div className="py-10 text-center text-[13px] text-muted-foreground">
                  {list.length === 0 ? 'Belum ada catatan biaya' : 'Tidak ada hasil yang cocok dengan filter'}
                </div>
              }
            />
          </div>}
        </div>
      )}

      {canEdit && dialogOpen && !editTarget?.id && (
        <ExpenseRequestDialog {...formData} initial={editTarget} onClose={closeForm}
          onSubmitted={() => { closeForm(); setPage(1); refresh(); notify.success('Pengajuan terkirim.'); }} />
      )}
      {canEdit && dialogOpen && editTarget && editTarget.id > 0 && (
        <ExpenseDialog key={editTarget.id} entry={editTarget} categories={categories} vendors={vendors} staffNames={staffNames} staffs={staffs}
          onClose={closeForm} onSaved={(message) => { closeForm(); refresh(); notify.success(message); }} />
      )}
      {viewTarget && <ExpenseDetail entry={viewTarget} actions={entryActions(viewTarget, true)} onClose={() => setViewTarget(null)} />}
      {canEdit && receiptTarget && (
        <AttachReceiptDialog key={receiptTarget.id} entry={receiptTarget} onClose={() => setReceiptTarget(null)}
          onDone={(message) => { setReceiptTarget(null); refresh(); notify.success(message); }} />
      )}
      {canDelete && (
        <PermanentDeleteDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}
          module="expense_entries" ids={deleteIds} onDeleted={handleDeleted} />
      )}
    </main>
  );
}

export default ExpensePage;
