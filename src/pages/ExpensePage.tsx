import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import {
  Columns3,
  List,
  Copy,
  ExternalLink,
  Eye,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { canReviseRequest, expenseList, visibleExpenses } from '@/lib/expenseList';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { canAdvance, canReject } from '@/lib/expenseApproval';
import { listApprovals, type ExpenseApproval } from '@/services/expenseApprovals';
import { ExpenseApprovals } from '@/components/Expense/ExpenseApprovals';
import { ExpenseRequestDialog } from '@/components/Expense/ExpenseRequestDialog';
import { ExpenseDialog } from '@/components/Modals/ExpenseDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AttachReceiptDialog } from '@/components/Modals/AttachReceiptDialog';
import { FilterButton, SortButton, ExportButton } from '@/components/Table/TableTools';
import { ColumnSettingsButton } from '@/components/Table/ColumnSettings';
import { DataTable } from '@/components/Table/DataTable';
import { useColumnSettings } from '@/lib/columnSettings';
import { useAuth } from '@/contexts/AuthContext';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import { T_ROW_BTN, T_SOFT_BADGE, TABLE_TEMPLATE_WRAPPER, TABLE_TEMPLATE_EDGE_PAD } from '@/lib/tableStyles';
import { canEditSalary, canPermanentlyDelete, SALARY_EDIT_HINT } from '@/lib/permissions';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { Button } from '@/components/ui/button';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';
import { formatDate } from '@/lib/dateFormat';
import { formatCurrency } from '@/lib/utils';
import { clampPage, paginate } from '@/lib/pagination';
import {
  expensesToCsv,
  filterExpenses,
  monthFilterOptions,
  valueOptions,
  type ExpenseEntry,
} from '@/lib/expenseEntries';
import type { ExpenseCategory } from '@/lib/expenseCategories';
import { fetchAll as fetchCategories } from '@/services/expenseCategories';
import { fetchActive as fetchActiveVendors, type VendorRow } from '@/services/vendors';
import { fetchAll as fetchStaff, type RegisterPenjahitRow } from '@/services/registerPenjahit';
import * as expenseSvc from '@/services/expenseEntries';
import { formatDateForFilename } from '@/lib/dateFormat';

// Urutan kolom mengikuti daftar yang ditulis user, apa adanya:
// Date Invoice → Main Category → Sub Category → Item → Nama Barang → Vendor →
// Jumlah → Harga/Item → Total → Ongkir + Admin → Discount/Cashback →
// Total Payment → Flow Transaction → Invoice → Proof Payment → PIC.
//
// `Type` dan `Keterangan` SENGAJA tidak dirender (permintaan user) — datanya
// tetap disimpan dan tetap bisa diisi lewat form, hanya tidak ditampilkan.
// Daftar kolomnya kini ada di `expenseColumns` (useMemo di dalam komponen),
// karena sel-selnya butuh badge dan format milik halaman ini.

const EMPTY_CELL = <span className="text-gray-300">—</span>;

/**
 * Warna badge untuk beberapa kolom Expense.
 *
 * **Satu warna tetap per jenis**, bukan per nama: Main selalu biru, Sub dan
 * Vendor sama-sama ungu, Item hijau, Flow Transaction jingga. Tujuannya supaya
 * posisi warnanya bisa dihafal — setelah beberapa kali memakai halaman ini,
 * jenis sebuah nilai langsung terbaca dari warnanya tanpa membaca header
 * kolomnya. Kalau warnanya ditentukan per nama kategori, jumlah warnanya jadi
 * tak terbatas dan tidak ada yang bisa dihafal.
 *
 * **Gaya SOFT, bukan solid** (permintaan user, mengikuti referensi): latar
 * sangat muda + teks sewarna yang lebih tua + garis tepi tipis. Ini juga pola
 * badge soft yang sudah dipakai proyek ini — lihat `OrderEntry.tsx:68`
 * (`border-blue-200 bg-blue-50 text-blue-700`) dan
 * `ConditionalColorModal.tsx:105` (`bg-violet-50 text-violet-600 border-violet-100`).
 *
 * Warnanya memakai kelas Tailwind mentah, BUKAN token tema `--primary`/`--info`:
 * `--primary` di tema ini bernilai `240 5.9% 10%` — hampir hitam, bukan biru —
 * dan proyek ini tidak punya token biru sama sekali, sehingga badge akan tampak
 * kelabu.
 */
const SOFT_BADGE: Record<'main' | 'sub' | 'item' | 'vendor' | 'flow', string> = {
  main: 'border-blue-200 bg-blue-50 text-blue-700',
  sub: 'border-violet-200 bg-violet-50 text-violet-700',
  // Vendor sengaja memakai warna yang SAMA dengan Sub Category (permintaan user).
  vendor: 'border-violet-200 bg-violet-50 text-violet-700',
  item: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  flow: 'border-amber-200 bg-amber-50 text-amber-700',
};

/**
 * Satu sel badge.
 *
 * `uppercase` hanya dipakai kolom Item (permintaan user) — kolom lain
 * menampilkan nilainya apa adanya.
 *
 * Nilai kosong TIDAK dijadikan badge netral: yang kosong tetap "—" abu-abu
 * biasa seperti sel lain, karena badge berwarna untuk nilai yang tidak ada
 * justru menarik mata ke tempat yang tidak ada isinya.
 */
function SoftBadge({
  value,
  tone,
  uppercase = false,
  truncate = false,
}: {
  value: string;
  tone: keyof typeof SOFT_BADGE;
  uppercase?: boolean;
  /**
   * Potong teks di batas selnya sendiri (`max-w-full truncate` + `title`
   * penuh). `T_SOFT_BADGE` memakai `whitespace-nowrap` — sel yang tidak
   * dibatasi akan meluber menimpa kolom tetangga. Hanya kolom Item dan
   * Vendor/Karyawan yang memakainya, karena label kategorinya memang bisa
   * lebih panjang dari kolomnya (`FULL TIME | FINISHING PRODUKSI`).
   */
  truncate?: boolean;
}) {
  if (!value) return <span className="text-gray-300">—</span>;
  return (
    <span
      title={truncate ? value : undefined}
      className={cn(
        // Paddingnya dari `T_SOFT_BADGE` bersama (`py-0.5 leading-none`), bukan
        // `py-1` seperti sebelumnya. Baris tabel setinggi isi sel tertinggi, jadi
        // badge `py-1` setinggi 26.5px mendorong barisnya ke 38.5px — sedangkan
        // tabel acuan (Register Harga) 31.5px. Warna tetap milik halaman ini
        // karena tone-nya semantik (main/sub/item/vendor/flow) dan Vendor
        // sengaja memakai warna yang sama dengan Sub Category.
        T_SOFT_BADGE,
        uppercase && 'uppercase',
        // `max-w-full` mengikuti lebar sel (bukan angka hardcode), jadi badge
        // selalu terpotong di batas kolomnya sendiri berapa pun lebar kolom
        // ditarik pengguna — tidak pernah meluber ke kolom tetangga.
        truncate && 'max-w-full truncate',
        SOFT_BADGE[tone],
      )}
    >
      {value}
    </span>
  );
}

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
  const [view, setView] = useState('kanban');
  const [mine, setMine] = useState(false);
  const [selected, setSelected] = useState<string | null>(initialApproval ?? null);
  const [requests, setRequests] = useState<ExpenseApproval[]>([]);
  const [revision, setRevision] = useState(0);
  const canManage = profile.role === 'owner' || profile.role === 'finance';

  const [ledger, setEntries] = useState<ExpenseEntry[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [vendors, setVendors] = useState<VendorRow[]>([]);
  /**
   * Nama karyawan AKTIF untuk dropdown PIC.
   *
   * Diambil dari Contact → tab Karyawan, bukan daftar hardcoded seperti di form
   * Sewing/Finishing — supaya PIC selalu mencerminkan karyawan yang
   * benar-benar terdaftar. Difilter `status === 'Aktif'` di klien, mengikuti
   * pola PlanningProduksiPage.
   */
  const [staffNames, setStaffNames] = useState<string[]>([]);
  /** Karyawan aktif + id-nya, untuk pilihan penerima gaji. */
  const [staffs, setStaffs] = useState<Array<{ id: number; nama: string }>>([]);
  const scope = `${profile.id}:${profile.role}:${profile.orangId}:${revision}`;
  const [loaded, setLoaded] = useState('');
  const loading = loaded !== scope;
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
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ExpenseEntry | null>(null);
  /** Mode baca — dibuka oleh aksi "View" pada menu baris. */
  const [viewTarget, setViewTarget] = useState<ExpenseEntry | null>(null);
  /** Baris yang notanya sedang diunggah/diganti lewat aksi "Attach Receipt". */
  const [receiptTarget, setReceiptTarget] = useState<ExpenseEntry | null>(null);
  const canDelete = access === 'full' && canPermanentlyDelete(profile.role);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);
  /** Baris terpilih untuk aksi massal. id-nya number, mengikuti pola
   *  RegisterClientPage/TargetJahitPage. */
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());

  // Kedua handler ini sama persis dengan tiga halaman lain yang sudah memakai
  // checkbox (RegisterClientPage, TargetJahitPage, ComplainPenaltiPage) — tidak
  // ada alasan membuat varian sendiri.
  const handleToggleRow = useCallback((id: number) => {
    if (typeof id !== 'number' || !entries.some(row => row.id === id && !row.approvalId)) return;
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [entries]);


  // Pemuatan awal memakai `.then()`, bukan `await`, mengikuti pola
  // RegisterClientPage — `await` akan memanggil setState sinkron di dalam badan
  // effect, yang ditolak `react-hooks/set-state-in-effect`.
  useEffect(() => {
    let cancelled = false;

    void Promise.all([
      expenseSvc.fetchAll(), fetchCategories(), fetchActiveVendors(), fetchStaff(),
      listApprovals().then(rows => ({ rows, error: '' }), err => ({ rows: [], error: err.message || 'Gagal memuat pengajuan.' })),
    ]).then(([expenses, categories, vendors, staff, approvals]) => {
      if (cancelled) return;
      setEntries(expenses.data ?? []);
      setRequests(approvals.rows);
      setErrorMessage([expenses.error?.message, approvals.error].filter(Boolean).join(' · ') || null);
      setCategories(categories.data ?? []);
      setVendors(vendors.data ?? []);
      setStaffNames(activeStaffNames(staff.data ?? []));
      setStaffs(activeStaffs(staff.data ?? []));
      setLoaded(scope);
    }).catch(() => {
      if (cancelled) return;
      setEntries([]);
      setRequests([]);
      setErrorMessage('Gagal memuat Expense.');
      setLoaded(scope);
    });
    return () => { cancelled = true; };
  }, [scope]);

  const refresh = useCallback(() => {
    setSelectedRows(new Set());
    setRevision(value => value + 1);
  }, []);
  const openRow = useCallback((row: Record<string, unknown>) => {
    if (row.approval) setSelected((row.approval as ExpenseApproval).id);
    else if (typeof row.id === 'number') setViewTarget(row as unknown as ExpenseEntry);
  }, []);
  const visibleRows = useMemo(() => {
    const scoped = filterExpenses(list, { month, type, mainCategory, query: search });
    return applySorts(applyFilters([...scoped], filters), sorts);
  }, [list, month, type, mainCategory, search, filters, sorts]);

  /** Halaman yang sudah dijepit — tanpa ini, filter yang mempersempit hasil di
   *  bawah halaman yang sedang dibuka membuat tabel tampak kosong. */
  const safePage = clampPage(page, visibleRows.length, pageSize);
  const pagedRows = useMemo(
    () => paginate(visibleRows, safePage, pageSize),
    [visibleRows, safePage, pageSize],
  );

  // "Pilih semua" kini dimiliki grid: ia menyalakan seluruh baris yang terlihat
  // dan memutar selisihnya lewat `handleToggleRow`. Handler lama dihapus supaya
  // tidak ada dua sumber kebenaran untuk pilihan.
  const clearSelection = useCallback(() => setSelectedRows(new Set()), []);

  // Bentuk kolom untuk DataGrid (variant "plain"). Hanya kolom yang butuh badge,
  // format mata uang, tautan bukti, atau pemotongan teks yang memakai `render`;
  // sisanya teks polos.
  const expenseColumns = useMemo(() => [
    {
      key: 'entryDate', label: 'Date Invoice', width: '110px',
      render: (row: Record<string, unknown>) => (
        <span className="text-gray-700 whitespace-nowrap">
          {(row.entryDate as string) ? formatDate(row.entryDate as string) : EMPTY_CELL}
        </span>
      ),
    },
    {
      key: 'mainCategoryName', label: 'Main Category', width: '140px',
      render: (row: Record<string, unknown>) => <SoftBadge value={row.mainCategoryName as string} tone="main" />,
    },
    {
      key: 'subCategoryName', label: 'Sub Category', width: '140px',
      render: (row: Record<string, unknown>) => <SoftBadge value={row.subCategoryName as string} tone="sub" />,
    },
    {
      // Lebar diukur dari label nyata terpanjang (bukan tebakan): `FULL TIME |
      // FINISHING PRODUKSI` 30 karakter pada font badge 11px ≈ 210–225px teks
      // + padding badge 22px + padding sel 24px (px-3) ≈ 256–271px. Kolom
      // 260px menampung label-label itu satu baris; yang lebih panjang lagi
      // terpotong di batas selnya sendiri lewat `truncate` pada SoftBadge
      // (dengan `title` penuh), bukan meluber menimpa Nama Barang.
      key: 'itemName', label: 'Item', width: '260px',
      // Item ditampilkan KAPITAL SEMUA (permintaan user) — seragam walau
      // sumbernya ditulis dengan huruf campur.
      render: (row: Record<string, unknown>) => <SoftBadge value={row.itemName as string} tone="item" uppercase truncate />,
    },
    {
      // 320px (sebelumnya 200px): teks bebas bisa sangat panjang (`Full Time |
      // Tailor | 1 November ...`, `TALI KARET BULAT 1MM ...`); 320px memberi
      // ≈296px isi (≈45 karakter) napas sebelum terpotong. `max-w` sel
      // mengikuti lebar kolom ini secara harfiah — JANGAN hardcode angka lain:
      // `max-w-[200px]` lama menipu karena kolomnya 200px tapi isi selnya
      // hanya 176px, dan angka itu tidak ikut membesar saat kolom dilebarkan.
      key: 'namaBarang', label: 'Nama Barang', width: '320px',
      render: (row: Record<string, unknown>) => {
        const namaBarang = row.namaBarang as string | null;
        if (!namaBarang) return EMPTY_CELL;
        return <span className="block max-w-[320px] truncate text-gray-700" title={namaBarang}>{namaBarang}</span>;
      },
    },
    {
      // Satu kolom, dua kemungkinan pihak: nama vendor untuk pembelian biasa,
      // nama karyawan untuk baris gaji (lihat `vendorName` di ExpenseEntry).
      // 180px (sebelumnya 160px) agar nama orang panjang seperti `Asmeriani
      // Buulolo` muat badge utuh; yang lebih panjang lagi terpotong di batas
      // selnya sendiri (`truncate`), tidak menabrak Jumlah.
      key: 'vendorName', label: 'Vendor / Karyawan', width: '180px',
      render: (row: Record<string, unknown>) => <SoftBadge value={row.vendorName as string} tone="vendor" truncate />,
    },
    {
      key: 'quantity', label: 'Jumlah', align: 'right' as const, width: '80px',
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-700">{String(row.quantity)}</span>
      ),
    },
    {
      key: 'unitPrice', label: 'Harga/Item', align: 'right' as const, width: '110px',
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-700">{formatCurrency(row.unitPrice as number)}</span>
      ),
    },
    {
      key: 'total', label: 'Total', align: 'right' as const, width: '120px',
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-700">{formatCurrency(row.total as number)}</span>
      ),
    },
    {
      key: 'shippingAdmin', label: 'Ongkir + Admin', align: 'right' as const, width: '120px',
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-700">
          {formatCurrency(Number(row.shippingAdmin) || 0)}
        </span>
      ),
    },
    {
      key: 'discountCashback', label: 'Discount/Cashback', align: 'right' as const, width: '130px',
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-700">
          {formatCurrency(Number(row.discountCashback) || 0)}
        </span>
      ),
    },
    {
      key: 'totalPayment', label: 'Total Payment', align: 'right' as const, width: '130px',
      // Nominal TIDAK bold — permintaan user.
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-900">{formatCurrency(row.totalPayment as number)}</span>
      ),
    },
    {
      key: 'stageLabel', label: 'Tahap', width: '235px',
      render: (row: Record<string, unknown>) => {
        const request = row.approval as ExpenseApproval | undefined;
        const actionable = canEdit && request && (canAdvance(request.stage, profile.role, request.creatorId === profile.id)
          || canReject(request.stage, profile.role) || canReviseRequest(request, profile));
        return (
          <Button variant="ghost" size="sm" className="h-5 gap-2 px-0 text-xs" onClick={() => openRow(row)}>
            <Badge variant={row.stageLabel === 'Rejected' ? 'destructive' : row.stageLabel === 'Posted' ? 'secondary' : 'outline'}>
              {String(row.stageLabel)}
            </Badge>
            {actionable ? 'Proses' : 'View'}
          </Button>
        );
      },
    },
    {
      key: 'flowTransaction', label: 'Flow Transaction', width: '150px',
      render: (row: Record<string, unknown>) => <SoftBadge value={row.flowTransaction as string} tone="flow" />,
    },
    {
      key: 'proofPayment', label: 'Proof Payment from PIC', align: 'center' as const, width: '150px',
      render: (row: Record<string, unknown>) => {
        if (row.approval) return (row.approval as ExpenseApproval).paymentName
          ? <Button variant="link" size="sm" onClick={() => openRow(row)}>Bukti bayar</Button> : EMPTY_CELL;
        const url = row.proofPaymentUrl as string | null;
        if (!url) return EMPTY_CELL;
        return (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn(T_ROW_BTN, 'inline-flex text-slate-400 hover:bg-slate-50 hover:text-blue-700')}
            title="Lihat bukti pembayaran"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        );
      },
    },
    {
      key: 'pic', label: 'PIC', width: '140px',
      render: (row: Record<string, unknown>) => {
        const pic = row.pic as string | null;
        if (!pic) return EMPTY_CELL;
        return <span className="block max-w-[140px] truncate text-gray-700" title={pic}>{pic}</span>;
      },
    },
  ], [canEdit, openRow, profile]);

  // Hide/show kolom + freeze (persist per tabel). Dipanggil setelah
  // `expenseColumns` ada: urutan kolom itu yang dipakai hook untuk merapikan
  // daftar beku menjadi awalan yang rapat — mesin pinning mengangkat kolom yang
  // di-pin ke depan mengikuti urutan tersebut, jadi daftar yang berlubang akan
  // mengubah urutan kolom di layar. Tidak ada `return` lebih awal di antara
  // keduanya, jadi urutan hook-nya tetap sama di setiap render.
  const expenseColumnKeys = useMemo(() => expenseColumns.map((c) => c.key), [expenseColumns]);
  const { hidden: hiddenCols, toggle: toggleCol, frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols, headerFrozen, setHeaderFrozen } = useColumnSettings('expense', expenseColumnKeys);

  const openPermanentDelete = (ids: readonly string[]) => {
    if (!canDelete || ids.length === 0) return;
    setDeleteIds([...ids]);
    setDeleteDialogOpen(true);
  };
  const handleBulkDelete = () => openPermanentDelete(
    entries.filter((entry) => !entry.approvalId && selectedRows.has(entry.id)).map((entry) => String(entry.id)),
  );
  const handleDeleted = async (result: PermanentDeleteResult) => {
    const deleted = new Set(result.deletedIds);
    if (editTarget && deleted.has(String(editTarget.id))) { setEditTarget(null); setDialogOpen(false); }
    if (viewTarget && deleted.has(String(viewTarget.id))) setViewTarget(null);
    if (receiptTarget && deleted.has(String(receiptTarget.id))) setReceiptTarget(null);
    setSelectedRows(new Set());
    setDeleteDialogOpen(false);
    setErrorMessage(null);
    refresh();
    setMessage(`${result.deletedIds.length} catatan biaya dihapus permanen.${result.cleanupPending > 0 || result.cleanupError ? ' Pembersihan media masih tertunda; periksa status pembersihan.' : ''}`);
  };

  const filterFields: FieldOption[] = [
    { key: 'entryDate', label: 'Tanggal' },
    { key: 'vendorName', label: 'Vendor' },
    { key: 'categoryPath', label: 'Kategori' },
    { key: 'typeName', label: 'Type' },
    { key: 'note', label: 'Keterangan' },
    { key: 'totalPayment', label: 'Nominal' },
    { key: 'stageLabel', label: 'Tahap' },
    { key: 'inputBy', label: 'Input By' },
  ];

  const monthOptions = useMemo(() => monthFilterOptions(list), [list]);
  const typeOptions = useMemo(() => valueOptions(list, 'type'), [list]);
  const mainOptions = useMemo(() => valueOptions(list, 'mainCategory'), [list]);

  // Setiap penyaring mengembalikan ke halaman 1 lewat pembungkus ini, BUKAN
  // lewat `useEffect`. Menyetel state di dalam effect memicu render berantai
  // dan ditolak `react-hooks/set-state-in-effect`; mengubahnya di tempat
  // penyaring berubah juga lebih jelas maksudnya.
  //
  // Tanpa reset, user yang berada di halaman 5 lalu mempersempit hasil akan
  // melihat halaman melompat tanpa sebab — `clampPage` menahan tabel tetap
  // terisi, tetapi halaman yang ditampilkan berubah sendiri.
  const applyFilter = useCallback((change: () => void) => {
    change();
    setPage(1);
  }, []);

  const handleSearch = useCallback((value: string) => applyFilter(() => setSearch(value)), [applyFilter]);
  const handleFilters = useCallback((value: FilterRule[]) => applyFilter(() => setFilters(value)), [applyFilter]);
  const handleSorts = useCallback((value: SortRule[]) => applyFilter(() => setSorts(value)), [applyFilter]);
  const handleMonth = useCallback((value: string) => applyFilter(() => setMonth(value)), [applyFilter]);
  const handleType = useCallback((value: string) => applyFilter(() => setType(value)), [applyFilter]);
  const handleMainCategory = useCallback((value: string) => applyFilter(() => setMainCategory(value)), [applyFilter]);

  /**
   * Duplicate: menyalin baris jadi catatan BARU bertanggal hari ini, lalu
   * membuka form terisi — TIDAK langsung menulis ke database.
   *
   * Menyalin catatan biaya tanpa pemeriksaan berisiko mencatat pengeluaran yang
   * tidak pernah terjadi; membuka form dulu membuat user melihat nominal dan
   * tanggalnya sebelum menerbitkan. `id: 0` menandai "belum tersimpan" sehingga
   * dialog tahu ini pembuatan baru, bukan pengubahan baris sumbernya.
   */
  const handleDuplicate = useCallback((row: ExpenseEntry) => {
    setMessage(null);
    setErrorMessage(null);
    setEditTarget({
      ...row,
      approvalId: null,
      id: 0,
      entryDate: new Date().toISOString().slice(0, 10),
      // Nota tidak ikut disalin: berkasnya milik catatan asal, dan menunjuk
      // berkas yang sama dari dua baris akan membuat penghapusan salah satu
      // menghapus lampiran yang masih dipakai baris lain.
      proofPath: null,
      proofUrl: null,
    });
    setDialogOpen(true);
  }, []);

  return (
    <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
      <div className="px-6 pt-3 pb-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-[17px] font-semibold tracking-tight"><MobilePageTitle>Expense</MobilePageTitle></h1>
          {returned.length > 0 && <Button variant="outline" size="sm" onClick={() => {
            setView('kanban'); setMine(canManage); setPage(1); clearSelection();
            if (returned.length === 1) setSelected(returned[0].id);
          }}>Perlu Revisi ({returned.length})</Button>}
          {canManage && <Button variant={mine ? 'secondary' : 'ghost'} aria-pressed={mine}
            onClick={() => { setMine(!mine); setPage(1); clearSelection(); }} size="sm">Expense Saya</Button>}
          <Button variant="ghost" size="icon" aria-label="Refresh Expense" onClick={refresh}><RefreshCw /></Button>
          <Tabs value={view} onValueChange={setView}><TabsList aria-label="Tampilan Expense">
            <TabsTrigger value="kanban" className="gap-1 text-xs"><Columns3 className="size-4" />Kanban</TabsTrigger>
            <TabsTrigger value="table" className="gap-1 text-xs"><List className="size-4" />Table List</TabsTrigger>
          </TabsList></Tabs>
          {canEdit && <Button size="sm" disabled={loading} onClick={() => { setEditTarget(null); setDialogOpen(true); }}><Plus />Create</Button>}
          <ActivityLogButton />
        </div>
        {loading ? <p role="status" className="text-sm">Memuat Expense…</p>
          : errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
      </div>
      {!loading && <ExpenseApprovals key={`${profile.id}-${mine}`} profile={profile} canEdit={canEdit} kanban={view === 'kanban'}
        rows={ownId ? approvals.filter(row => row.creatorId === ownId) : approvals}
        form={{ history: entries, categories, vendors, staffNames, staffs: canManage ? staffs : [], actor: profile.displayName || profile.username }}
        selected={selected} onSelect={setSelected} onChanged={refresh}
        onPosted={() => { setPage(1); refresh(); }} />}
      {view === 'table' && !loading && (
      <div className={cn('flex flex-col flex-1 min-h-0 pt-4 pb-5 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD)}>
        {/* Bilah aksi massal — muncul hanya saat ada baris terpilih, memakai
            bentuk yang sudah dipakai tiga halaman lain. */}
        {canDelete && selectedRows.size > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
            <span className="text-[12px] font-medium text-red-800">
              {selectedRows.size} catatan dipilih
            </span>
            <Button type="button" onClick={handleBulkDelete} variant="destructive" size="sm">
              <Trash2 className="w-3 h-3" /> Delete ({selectedRows.size})
            </Button>
            <button
              type="button"
              onClick={clearSelection}
              className="h-8 px-2.5 text-[11px] rounded-lg font-medium text-red-700 hover:bg-red-100 transition-colors"
            >
              Bersihkan pilihan
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              type="text"
              placeholder="Cari keterangan..."
              value={search}
              onChange={(event) => handleSearch(event.target.value)}
              className="w-full h-8 pl-8 pr-3 text-[12px] border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
            />
          </div>
          <Select value={month} onChange={handleMonth} options={monthOptions} placeholder="Semua bulan" />
          <Select value={type} onChange={handleType} options={typeOptions.map((v) => ({ value: v, label: v }))} placeholder="Semua Type" />
          <Select value={mainCategory} onChange={handleMainCategory} options={mainOptions.map((v) => ({ value: v, label: v }))} placeholder="Semua Main" />
          <FilterButton fields={filterFields} value={filters} onChange={handleFilters} />
          <SortButton fields={filterFields} value={sorts} onChange={handleSorts} />
          <ColumnSettingsButton fields={filterFields} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
          <ExportButton
            onClick={() => {
              const csv = expensesToCsv(visibleRows.filter(row => !row.approval?.receiptOnly), true);
              const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
              const link = document.createElement('a');
              link.href = url;
              link.download = `expense-${formatDateForFilename()}.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          />
          <span className="text-[11px] text-slate-400 ml-auto">
            {visibleRows.length} dari {list.length} catatan
          </span>
        </div>

        {message && (
          <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-blue-700">
            {message}
          </div>
        )}
        <div className={TABLE_TEMPLATE_WRAPPER}>
          <DataTable
            variant="plain"
            fillHeight
            fillTemplate
            columns={expenseColumns}
            data={pagedRows}
            selectedRows={selectedRows}
            onToggleRow={handleToggleRow}
            onRowClick={openRow}
            rowActions={(row) => {
              const approvalRow = Boolean(row.approvalId);
              // Baris pengajuan yang belum diposting punya id string dan tetap
              // hanya bisa dilihat. Baris hasil approval boleh diubah owner.
              if (typeof row.id !== 'number' || !canEdit || !canManage || (approvalRow && profile.role !== 'owner')) {
                return <Button variant="ghost" size="sm" onClick={() => openRow(row)}><Eye /> View</Button>;
              }
              const entry = row as unknown as ExpenseEntry;
              const canWrite = !entry.benefitPaymentId && (entry.staffId === null || canEditSalary(profile.role));
              return (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className={cn(T_ROW_BTN, 'text-slate-400 hover:bg-slate-100 hover:text-slate-700')}
                      title="Aksi"
                      aria-label={`Aksi untuk catatan ${entry.categoryPath}`}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem onClick={() => setViewTarget(entry)} className="text-[12px] gap-2">
                      <Eye className="w-3.5 h-3.5" /> View
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => { setEditTarget(entry); setDialogOpen(true); }}
                      disabled={!canWrite}
                      title={canWrite ? undefined : SALARY_EDIT_HINT}
                      className="text-[12px] gap-2"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => setReceiptTarget(entry)}
                      disabled={!canWrite}
                      title={canWrite ? undefined : SALARY_EDIT_HINT}
                      className="text-[12px] gap-2"
                    >
                      <Paperclip className="w-3.5 h-3.5" /> Attach Receipt
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleDuplicate(entry)}
                      disabled={!canWrite}
                      title={canWrite ? undefined : SALARY_EDIT_HINT}
                      className="text-[12px] gap-2"
                    >
                      <Copy className="w-3.5 h-3.5" /> Duplicate
                    </DropdownMenuItem>
                    {canDelete && !approvalRow && <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => openPermanentDelete([String(entry.id)])}
                        className="text-[12px] gap-2 text-rose-600 focus:text-rose-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </DropdownMenuItem>
                    </>}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            }}
            actionsLabel="Actions"
            hiddenColumns={hiddenCols}
            frozenColumns={frozenCols}
            headerFrozen={headerFrozen}
            totalCount={visibleRows.length}
            page={safePage}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            emptyMessage={
              <div className="py-10 text-center text-[13px] text-gray-400">
                {list.length === 0 ? 'Belum ada catatan biaya' : 'Tidak ada hasil yang cocok dengan filter'}
              </div>
            }
          />
        </div>
      </div>

      )}

      {canEdit && dialogOpen && (!editTarget || !editTarget.id) && (
        <ExpenseRequestDialog history={entries} categories={categories} vendors={vendors} initial={editTarget}
          staffNames={staffNames} staffs={canManage ? staffs : []} actor={profile.displayName || profile.username}
          onClose={() => { setDialogOpen(false); setEditTarget(null); }}
          onSubmitted={() => {
            setDialogOpen(false);
            setEditTarget(null);
            setPage(1);
            refresh();
          }} />
      )}
      {canEdit && dialogOpen && editTarget && editTarget.id > 0 && (
        <ExpenseDialog open categories={categories} vendors={vendors} staffNames={staffNames} staffs={staffs}
          initial={editTarget} actor={profile.displayName ?? null}
          onOpenChange={(open) => { if (!open) { setDialogOpen(false); setEditTarget(null); } }}
          onSaved={(savedMessage) => {
            setDialogOpen(false);
            setEditTarget(null);
            setErrorMessage(null);
            setMessage(savedMessage);
            void refresh();
          }} />
      )}

      {canDelete && (
        <PermanentDeleteDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}
          module="expense_entries" ids={deleteIds} onDeleted={handleDeleted} />
      )}

      <ExpenseDialog
        key={`view-${viewTarget?.id ?? 'none'}`}
        open={viewTarget !== null}
        categories={categories}
        vendors={vendors}
        staffNames={staffNames}
        staffs={staffs}
        initial={viewTarget}
        readOnly
        actor={profile.displayName ?? null}
        onOpenChange={(open) => { if (!open) setViewTarget(null); }}
        onSaved={() => setViewTarget(null)}
      />

      <AttachReceiptDialog
        key={`receipt-${receiptTarget?.id ?? 'none'}`}
        open={canEdit && receiptTarget !== null}
        entry={receiptTarget}
        onOpenChange={(open) => { if (!open) setReceiptTarget(null); }}
        onDone={(receiptMessage) => {
          setReceiptTarget(null);
          setErrorMessage(null);
          setMessage(receiptMessage);
          void refresh();
        }}
        onError={(receiptError) => {
          setReceiptTarget(null);
          setErrorMessage(receiptError);
        }}
      />
    </main>
  );
}

/** Dropdown kecil untuk slicer, memakai `<select>` native seperti Toolbar lain. */
function Select({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder: string;
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-8 px-2 text-[11px] border border-gray-200 rounded-lg bg-white text-slate-600 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  );
}

export default ExpensePage;