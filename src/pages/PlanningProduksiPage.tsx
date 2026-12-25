import { useState, useEffect, useMemo, useCallback } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { MonthField } from '@/components/MonthField';
import { Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { T_SOFT_BADGE_TONE, T_CODE, TABLE_TEMPLATE_WRAPPER, TABLE_TEMPLATE_EDGE_PAD } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { useLoadedList } from '@/hooks/useLoadedList';
import { notify, notifyDeleted } from '@/lib/notify';
import { useClientPagination } from '@/hooks/useClientPagination';
import { FilterButton, SortButton, ExportButton } from '@/components/Table/TableTools';
import { ColumnSettingsButton } from '@/components/Table/ColumnSettings';
import { useColumnSettings } from '@/lib/columnSettings';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import {
  list as listPlanning,
  create as createPlanning,
  update as updatePlanning,
  type PlanningProduksiRow,
} from '@/services/planningProduksi';
import { fetchAll as fetchAllPenjahit, activePenjahitNames, type RegisterPenjahitRow } from '@/services/registerPenjahit';
import { generateTargetsFromPlanning } from '@/services/staffDebt';
import { AppSelect } from '@/components/AppSelect';
import {
  sizeChoicesFor,
  warnaChoicesFor,
  type ClientVariant,
  type ComplainProductionOption,
} from '@/lib/complainCascade';
import { fetchProductionCodeData } from '@/lib/complainHelper';
import { Button } from '@/components/ui/button';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { useAuth } from '@/contexts/AuthContext';
import { canPermanentlyDelete } from '@/lib/permissions';
import type { AccessLevel } from '@/lib/dashboardAccess';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDateForFilename } from '@/lib/dateFormat';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { TailorDesignPanel } from '@/components/TailorDesign/TailorDesignPanel';
import { listTailorDesigns, type TailorDesignBundle } from '@/services/tailorDesign';
import {
  describeDesignError,
  eligiblePoOptions,
  isTailorEligible,
  normalizeDesignCode,
  normalizeDesignName,
  requiresDraftReset,
  unqualifiedApprovalRows,
} from '@/lib/planningDesignGate';

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7); // 'YYYY-MM'
}

// Status planning: draft (baru) → approved (boleh di-generate ke target jahit)
// atau rejected.
//
// Warna memakai `T_SOFT_BADGE_TONE` (lihat '@/lib/tableStyles') agar seragam
// dengan badge status soft di tabel lain — hijau = approved, merah = rejected,
// abu = draft. `border` ditulis terpisah karena SelectTrigger dasarnya
// `border-0`; tanpa itu badge-nya kehilangan garis tepi tipis yang jadi ciri
// gaya soft. Ukuran/padding tetap milik SelectTrigger (h-7 px-2 text-xs),
// bukan milik badge tabel, karena elemen ini harus setinggi kontrol lain.
const PLAN_STATUS_BADGE: Record<string, string> = {
  approved: `border ${T_SOFT_BADGE_TONE.emerald}`,
  rejected: `border ${T_SOFT_BADGE_TONE.rose}`,
};
const PLAN_STATUS_BADGE_FALLBACK = `border ${T_SOFT_BADGE_TONE.slate}`;

interface PlanningForm {
  namaPenjahit: string;
  /** Kode Produksi Client — dipilih user, sumber kebenarannya. */
  clientCode: string;
  /** Kode Produksi Konveksi — diturunkan dari `clientCode`, tidak diketik user. */
  productionCode: string;
  product: string;
  warna: string;
  size: string;
  qty: string;
  bulanTarget: string;
}

const EMPTY_FORM: PlanningForm = {
  namaPenjahit: '',
  clientCode: '',
  productionCode: '',
  product: '',
  warna: '',
  size: '',
  qty: '',
  bulanTarget: currentMonth(),
};

export function PlanningProduksiPage({ access = 'full' }: { access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  const canManage = access !== 'view' && access !== 'none';
  const canDelete = canPermanentlyDelete(profile.role) && access === 'full';
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);
  const { items, setItems, loading, error: loadError, retry, refresh } = useLoadedList<PlanningProduksiRow>(listPlanning);
  const [search, setSearch] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sorts, setSorts] = useState<SortRule[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<PlanningProduksiRow | null>(null);
  const [form, setForm] = useState<PlanningForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Penjahit options for the Nama Penjahit select.
  const [penjahitList, setPenjahitList] = useState<RegisterPenjahitRow[]>([]);
  const [penjahitStatus, setPenjahitStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  // Opsi Kode Produksi Client + varian warna/size-nya, dibentuk dari work order.
  // Dimuat saat dialog dibuka (pola yang sama dengan `loadPenjahit`), bukan saat
  // halaman dimuat — supaya daftarnya selalu mengikuti produksi terbaru.
  const [codeOptions, setCodeOptions] = useState<ComplainProductionOption[]>([]);
  const [codeVariants, setCodeVariants] = useState<ClientVariant[]>([]);

  // Tab halaman: Planning Jahit (tabel yang sudah ada) dan Register Design
  // (panel review tes jahit). Tanpa simulasi scan.
  const [activeTab, setActiveTab] = useState<'planning' | 'design'>('planning');

  // Snapshot desain penjahit untuk gerbang PO/approval. Gagal memuat = gate
  // tertutup (approval diblokir), bukan diam-diam meloloskan.
  const [designBundle, setDesignBundle] = useState<TailorDesignBundle | null>(null);
  const [designsLoading, setDesignsLoading] = useState(true);
  const [designError, setDesignError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Prefill dari tombol "Buat planning" di Register Design.
  const [planSeed, setPlanSeed] = useState<{ tailor: string; designKey: string } | null>(null);

  // Generate Target controls. Bulan target tidak lagi dipilih di toolbar: tiap
  // baris planning membawa `bulanTarget`-nya sendiri, jadi generate mengikuti
  // baris yang dicentang. Lihat `handleGenerate`.
  const [generating, setGenerating] = useState(false);

  const refreshDesigns = useCallback(async (): Promise<TailorDesignBundle | null> => {
    setDesignsLoading(true);
    try {
      const bundle = await listTailorDesigns();
      setDesignBundle(bundle);
      setDesignError(null);
      return bundle;
    } catch (e: unknown) {
      setDesignBundle(null);
      setDesignError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setDesignsLoading(false);
    }
  }, []);

  useEffect(() => { void refreshDesigns(); }, [refreshDesigns]);

  const loadPenjahit = useCallback(async () => {
    setPenjahitStatus('loading');
    const { data, error } = await fetchAllPenjahit();
    setPenjahitStatus(error ? 'error' : 'ready');
    // Hanya karyawan Aktif berposisi Penjahit yang boleh dipilih. Aturannya ada
    // di `activePenjahitNames` (`src/lib/karyawan.ts`) supaya Entry Jahitan tidak
    // bisa menyimpang lagi seperti dulu (di sana daftarnya masih hardcoded).
    // Baris planning lama milik karyawan yang kini Non-Aktif tetap ada di tabel.
    const names = activePenjahitNames(data ?? []);
    setPenjahitList(
      (data ?? []).filter((p) => names.includes(p.picPenjahit)),
    );
  }, []);

  /**
   * Ambil pasangan kode produksi (konveksi + client) **beserta varian warna/size**
   * dari work order — satu query untuk keduanya.
   *
   * Dipanggil saat dialog dibuka supaya daftarnya selalu mengikuti produksi
   * terbaru — pola yang sama dengan `loadPenjahit`. Yang disimpan adalah daftar
   * mentahnya, bukan hasil turunan: Kode Produksi Client dan varian Warna/Size
   * diturunkan dari daftar ini lewat `clientCodeForPo` / `warnaChoiceOptions` /
   * `sizeChoiceOptions`, sedangkan pilihan PO sendiri disusun oleh
   * `eligiblePoOptions` (PO internal sebagai kunci).
   */
  const loadCodeOptions = useCallback(async () => {
    try {
      const { options, variants } = await fetchProductionCodeData();
      setCodeOptions(options);
      setCodeVariants(variants);
    } catch {
      setFormError('Kode produksi gagal dimuat. Tutup lalu buka lagi form ini.');
    }
  }, []);

  const openCreate = useCallback(() => {
    if (!canManage) return;
    setEditTarget(null);
    setFormError(null);
    setPlanSeed(null);
    setForm(EMPTY_FORM);
    loadPenjahit();
    loadCodeOptions();
    void refreshDesigns();
    setModalOpen(true);
  }, [canManage, loadPenjahit, loadCodeOptions, refreshDesigns]);

  const openEdit = useCallback((item: PlanningProduksiRow) => {
    if (!canManage) return;
    setEditTarget(item);
    setFormError(null);
    setPlanSeed(null);
    setForm({
      namaPenjahit: item.namaPenjahit,
      clientCode: item.clientProductionCode ?? '',
      productionCode: item.productNote ?? '',
      product: item.product,
      warna: item.warna ?? '',
      size: item.size ?? '',
      qty: String(item.qty),
      bulanTarget: item.bulanTarget,
    });
    loadPenjahit();
    loadCodeOptions();
    void refreshDesigns();
    setModalOpen(true);
  }, [canManage, loadPenjahit, loadCodeOptions, refreshDesigns]);

  /**
   * Tombol "Buat planning" dari Register Design: pindah ke tab Planning Jahit,
   * buka dialog dengan penjahit + PO pertama desain itu sudah terisi. Pilihan
   * PO tetap disaring ke desain ini sampai penjahit/PO diganti manual.
   */
  const openPlanForDesign = useCallback(async (tailor: string, designKey: string) => {
    if (!canManage) return;
    setActiveTab('planning');
    setEditTarget(null);
    setFormError(null);
    setPlanSeed({ tailor, designKey });
    const loaded = await Promise.all([fetchProductionCodeData(), fetchAllPenjahit()]).catch((e: unknown) => {
      notify.error(e, 'Form planning belum bisa dibuka.');
      return null;
    });
    if (!loaded) return;
    const [codes, penjahitRows] = loaded;
    setCodeOptions(codes.options);
    setCodeVariants(codes.variants);
    setPenjahitStatus(penjahitRows.error ? 'error' : 'ready');
    const activeNames = activePenjahitNames(penjahitRows.data ?? []);
    setPenjahitList((penjahitRows.data ?? []).filter((p) => activeNames.includes(p.picPenjahit)));

    const bundle = designBundle ?? (await refreshDesigns());
    const clientCodeFor = (productNote: string) =>
      codes.options.find(
        (option) => normalizeDesignCode(option.productionCode) === normalizeDesignCode(productNote),
      )?.clientCode ?? '';
    const option = eligiblePoOptions(bundle, tailor, clientCodeFor).find(
      (candidate) => candidate.designKey === designKey,
    );
    setForm({
      ...EMPTY_FORM,
      namaPenjahit: tailor,
      productionCode: option?.value ?? '',
      clientCode: option?.clientCode ?? '',
      product: option?.product ?? '',
    });
    setModalOpen(true);
  }, [canManage, designBundle, refreshDesigns]);

  // `productionCode` ikut wajib: baris planning tanpa kode konveksi akan
  // ditagih 0 rupiah oleh `generateTargetsFromPlanning` tanpa error apa pun
  // (lihat catatan di `src/services/staffDebt.ts`). Lebih baik dicegah di sini.
  const isValid = Boolean(
    form.namaPenjahit && form.clientCode && form.productionCode.trim() && form.product && form.qty && form.bulanTarget,
  );

  async function handleSave() {
    if (!canManage || saving || !isValid) return;
    setFormError(null);
    setSaving(true);
    // 'status' is not user-editable (brief field list excludes it). Its only
    // documented value is 'draft' (DB default). Send it only on create to
    // satisfy the service input; omit it on update so it stays as stored —
    // kecuali PO, bulan, produk, kode client, atau penjahit berubah pada baris
    // approved: approval lama tidak berlaku lagi, jadi statusnya ke draft.
    const payload = {
      namaPenjahit: form.namaPenjahit,
      // Kedua kode tersimpan berdampingan: `product_note` tetap kode konveksi
      // karena ia kunci pencarian harga, `client_production_code` kode client.
      productNote: form.productionCode.trim(),
      clientProductionCode: form.clientCode,
      product: form.product,
      warna: form.warna || null,
      size: form.size || null,
      qty: Number(form.qty),
      bulanTarget: form.bulanTarget,
    };
    if (editTarget) {
      const resetDraft = requiresDraftReset(editTarget, payload);
      const { error } = await updatePlanning(
        editTarget.id,
        resetDraft ? { ...payload, status: 'draft' } : payload,
      );
      if (error) {
        setFormError(describeDesignError(error.message));
      } else {
        notify.success(`Planning ${form.namaPenjahit} disimpan.${resetDraft ? ' Statusnya kembali ke draft.' : ''}`);
        setModalOpen(false);
        void refresh();
      }
    } else {
      const { error } = await createPlanning({ ...payload, status: 'draft' });
      if (error) {
        setFormError(describeDesignError(error.message));
      } else {
        notify.success(`Planning ${form.namaPenjahit} ditambahkan.`);
        setModalOpen(false);
        void refresh();
      }
    }
    setSaving(false);
  }

  // `previousStatus` datang dari baris yang diklik (selnya sudah memegang baris
  // itu), jadi rollback-nya tidak perlu membaca `items` sama sekali. Itu yang
  // membuat identitas fungsi ini stabil — dan karena stabil, useMemo kolom di
  // bawah tidak dibuat ulang setiap render. Rollback-nya juga jadi presisi:
  // hanya baris itu yang dikembalikan, bukan snapshot seluruh tabel.
  const handleStatusChange = useCallback(async (id: number, status: string, previousStatus: string) => {
    if (!canManage) return;
    // Approval wajib punya desain lolos tes untuk penjahit + PO + produk baris
    // ini. Diblokir sebelum update optimistis supaya badge tidak sempat berubah.
    if (status === 'approved') {
      const row = items.find((item) => item.id === id);
      if (!row) return;
      if (designsLoading) {
        notify.error('Data desain penjahit masih dimuat. Coba lagi sebentar.');
        return;
      }
      if (!designBundle) {
        notify.error('Data desain penjahit gagal dimuat, jadi belum bisa di-approve. Muat ulang halaman.');
        return;
      }
      if (!isTailorEligible(designBundle, row.namaPenjahit, row.productNote, row.product)) {
        notify.error(`${row.namaPenjahit} belum punya desain lolos tes untuk PO ${row.productNote ?? '—'} (${row.product}).`);
        return;
      }
    }
    // Optimistic: badge berubah di layar saat itu juga.
    setItems(p => p.map(r => (r.id === id ? { ...r, status } : r)));
    const { error } = await updatePlanning(id, { status });
    if (error) {
      setItems(p => p.map(r => (r.id === id ? { ...r, status: previousStatus } : r)));
      notify.error(describeDesignError(error.message));
    }
  }, [canManage, items, setItems, designBundle, designsLoading]);

  // Bulk status: apply ke semua baris terpilih sekaligus, lalu sinkron state lokal.
  const handleBulkStatus = useCallback(async (status: string) => {
    if (!canManage) return;
    const ids = [...selectedRows];
    if (ids.length === 0) return;
    // Bulk approval tidak boleh meloloskan baris yang belum punya desain lolos.
    // Satu baris tidak layak = seluruh aksi dibatalkan, pilihan tetap utuh.
    if (status === 'approved') {
      if (designsLoading) {
        notify.error('Data desain penjahit masih dimuat. Coba lagi sebentar.');
        return;
      }
      if (!designBundle) {
        notify.error('Data desain penjahit gagal dimuat, jadi belum bisa di-approve. Muat ulang halaman.');
        return;
      }
      const selected = items.filter((item) => selectedRows.has(item.id));
      const blocked = unqualifiedApprovalRows(designBundle, selected);
      if (blocked.length > 0) {
        const names = blocked
          .slice(0, 3)
          .map((row) => `${row.namaPenjahit} (${row.productNote ?? '—'})`)
          .join(', ');
        notify.error(`${blocked.length} planning belum punya desain lolos tes: ${names}${blocked.length > 3 ? ', …' : ''}. Tidak ada yang di-approve.`);
        return;
      }
    }
    const done: number[] = [];
    for (const id of ids) {
      const { error } = await updatePlanning(Number(id), { status });
      if (error) {
        if (done.length > 0) {
          setItems(prev => prev.map(r => (done.includes(r.id) ? { ...r, status } : r)));
        }
        setSelectedRows(new Set(ids.filter(id => !done.includes(Number(id)))));
        notify.error(describeDesignError(error.message));
        return;
      }
      done.push(Number(id));
    }
    setItems(prev => prev.map(r => (selectedRows.has(r.id) ? { ...r, status } : r)));
    setSelectedRows(new Set());
    notify.success(`${ids.length} planning menjadi ${status}.`);
  }, [canManage, selectedRows, items, setItems, designBundle, designsLoading]);

  // Generate Target handler — hanya baris yang DICENTANG yang diproses.
  //
  // Bulan target diambil dari tiap baris planning (`bulanTarget`), bukan dari satu
  // input bulan, jadi mencentang baris dari dua bulan sekaligus tetap benar.
  // Kalau penjahit sudah punya target di bulan itu, JUMLAHNYA yang ditambah —
  // baris target baru tidak dibuat (lihat `generateTargetsFromPlanning`).
  const handleGenerate = useCallback(async () => {
    if (!canManage) return;
    const ids = [...selectedRows];
    if (ids.length === 0) return;
    setGenerating(true);
    try {
      const result = await generateTargetsFromPlanning(ids);
      if (result.error) {
        notify.error(result.error, 'Target gagal dibuat.');
        return;
      }
      const selesai: string[] = [];
      if (result.merged > 0) selesai.push(`${result.merged} target ditambah qty-nya`);
      if (result.created > 0) selesai.push(`${result.created} target baru dibuat`);
      const dilewati: string[] = [];
      if (result.skippedNotApproved > 0) dilewati.push(`${result.skippedNotApproved} belum approved`);
      if (result.skippedIncomplete > 0) dilewati.push(`${result.skippedIncomplete} data belum lengkap`);

      if (selesai.length > 0) {
        notify.success(`${selesai.join(', ')}.${dilewati.length > 0 ? ` Dilewati: ${dilewati.join(', ')}.` : ''}`);
      } else if (result.missingSalary.length === 0) {
        notify.error(result.skippedNotApproved > 0
          ? `${result.skippedNotApproved} planning belum approved. Ubah statusnya dulu.`
          : 'Tidak ada planning yang bisa digenerate dari pilihan ini.');
      }
      // Ditulis dengan NAMA dan BULANnya, dan ditahan lebih lama: user harus
      // membacanya lalu mengisi gajinya dulu di Expense sebelum mencoba lagi.
      if (result.missingSalary.length > 0) {
        const nama = result.missingSalary.map((m) => `${m.nama} (${m.bulan})`).join(', ');
        notify.error(`Gaji belum diinput: ${nama}. Isi di Expense (MANPOWER › SALARY), lalu generate lagi.`, undefined, 15000);
      }
      // Pilihan dikosongkan setelah berhasil, mengikuti pola `handleBulkStatus`.
      // Karena generate MENAMBAH qty, centang yang tertinggal lalu terklik lagi
      // akan menambah dua kali tanpa disadari.
      if (selesai.length > 0) setSelectedRows(new Set());
    } catch (e: unknown) {
      notify.error(e, 'Target gagal dibuat.');
    } finally {
      setGenerating(false);
    }
  }, [canManage, selectedRows]);

  const PLAN_FIELDS: FieldOption[] = [
    { key: 'namaPenjahit', label: 'Nama Penjahit' },
    { key: 'productNote', label: 'Kode Produksi Konveksi' },
    { key: 'clientProductionCode', label: 'Kode Produksi Client' },
    { key: 'product', label: 'Product' },
    { key: 'warna', label: 'Warna' },
    { key: 'size', label: 'Size' },
    { key: 'qty', label: 'Qty' },
    { key: 'bulanTarget', label: 'Bulan Target' },
    { key: 'status', label: 'Status' },
  ];
  const filtered = items.filter((r) => {
    if (search) {
      const q = search.toLowerCase();
      return r.namaPenjahit.toLowerCase().includes(q) || r.productNote?.toLowerCase().includes(q) || r.clientProductionCode?.toLowerCase().includes(q) || r.product.toLowerCase().includes(q) || r.warna?.toLowerCase().includes(q) || r.size?.toLowerCase().includes(q);
    }
    return true;
  });
  const rows = useMemo(() => applySorts(applyFilters(filtered.map((r) => ({ ...r } as unknown as Record<string, unknown>)), filters), sorts) as unknown as PlanningProduksiRow[], [filtered, filters, sorts]);
  const pagination = useClientPagination(rows);

  // Bentuk kolom untuk DataTable (variant "plain"). Sel yang butuh badge,
  // format bulan, atau editor status memakai `render` supaya tabel bersama
  // tidak perlu tahu soal status planning.
  const planningColumns = useMemo(() => [
    { key: 'namaPenjahit', label: 'Nama Penjahit', width: '156px' },
    {
      // Key tetap `productNote` (kolom DB-nya `product_note`); yang berubah
      // hanya labelnya, karena isinya memang Kode Produksi Konveksi.
      key: 'productNote', label: 'Kode Produksi Konveksi', width: '244px',
      render: (row: Record<string, unknown>) => {
        const code = row.productNote as string | null;
        return code
          ? <span className={T_CODE} title={code}>{code}</span>
          : <span className="text-muted-foreground">—</span>;
      },
    },
    {
      key: 'clientProductionCode', label: 'Kode Produksi Client', width: '266px',
      render: (row: Record<string, unknown>) => {
        const code = row.clientProductionCode as string | null;
        return code
          ? <span className={T_CODE} title={code}>{code}</span>
          : <span className="text-muted-foreground">—</span>;
      },
    },
    { key: 'product', label: 'Product', width: '180px' },
    {
      key: 'warna', label: 'Warna', width: '136px',
      render: (row: Record<string, unknown>) => (row.warna as string) || <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'size', label: 'Size', width: '85px',
      render: (row: Record<string, unknown>) => (row.size as string) || <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'qty', label: 'Qty', align: 'right' as const, width: '90px',
      render: (row: Record<string, unknown>) => <span className="tabular-nums">{String(row.qty)}</span>,
    },
    {
      key: 'bulanTarget', label: 'Bulan Target', width: '120px',
      render: (row: Record<string, unknown>) => formatMonthYearFromYm(row.bulanTarget as string),
    },
    {
      key: 'status', label: 'Status', align: 'center' as const, width: '118px',
      // Status diubah cepat dari tabel: dropdown dibungkus badge berwarna
      // supaya tetap terbaca sebagai status, bukan sekadar kolom isian.
      // stopPropagation menjaga klik dropdown tidak ikut membuka dialog edit.
      render: (row: Record<string, unknown>) => {
        const current = (row.status as string) || 'draft';
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <Select value={current} onValueChange={(v) => void handleStatusChange(row.id as number, v, current)} disabled={!canManage}>
              <SelectTrigger
                aria-label={`Status planning ${String(row.namaPenjahit)}`}
                disabled={!canManage}
                className={cn(
                  // `h-[19px]`, bukan `h-7`: tinggi baris tabel ditentukan isi sel
                  // tertinggi, dan dropdown 28px mendorong barisnya ke 40px —
                  // sedangkan tabel acuan (Register Harga) 31.5px. 19px + padding
                  // sel 12px = 31.5px, sama persis.
                  'h-[19px] w-auto gap-1 rounded-md border-0 px-2 text-xs font-semibold shadow-none focus:ring-1 focus:ring-slate-300 [&>svg]:h-3 [&>svg]:w-3 [&>svg]:opacity-70',
                  PLAN_STATUS_BADGE[current] ?? PLAN_STATUS_BADGE_FALLBACK,
                )}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft" className="text-xs">draft</SelectItem>
                <SelectItem value="approved" className="text-xs">approved</SelectItem>
                <SelectItem value="rejected" className="text-xs">rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
        );
      },
    },
  ], [canManage, handleStatusChange]);

  // Hide/show kolom + freeze (persist per tabel). Dipanggil setelah
  // `planningColumns` ada: urutan kolom itu yang dipakai hook untuk merapikan
  // daftar beku menjadi awalan yang rapat — mesin pinning mengangkat kolom yang
  // di-pin ke depan mengikuti urutan tersebut, jadi daftar yang berlubang akan
  // mengubah urutan kolom di layar. Tidak ada `return` lebih awal di antara
  // keduanya, jadi urutan hook-nya tetap sama di setiap render.
  const planningColumnKeys = useMemo(() => planningColumns.map((c) => c.key), [planningColumns]);
  const { hidden: hiddenCols, toggle: toggleCol, frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols, headerFrozen, setHeaderFrozen } = useColumnSettings('planning-produksi', planningColumnKeys);

  // Multi-select (same pattern as Production Monitoring RAW DATA).
  // "Select all" is owned by the grid now — it toggles every visible row and
  // replays the difference through `handleToggleRow`.
  const handleToggleRow = (id: number) => setSelectedRows(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const handleExport = () => {
    const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Nama Penjahit', 'Kode Produksi Konveksi', 'Kode Produksi Client', 'Product', 'Warna', 'Size', 'Qty', 'Bulan Target', 'Status'];
    const lines = rows.map((r) => [r.namaPenjahit, r.productNote ?? '', r.clientProductionCode ?? '', r.product, r.warna ?? '', r.size ?? '', r.qty, formatMonthYearFromYm(r.bulanTarget) || r.bulanTarget, r.status].map(esc).join(','));
    const csv = '﻿' + [header.map(esc).join(','), ...lines].join('\r\n'); // BOM for Excel UTF-8
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `planning-produksi-${formatDateForFilename()}.csv`;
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
    notifyDeleted(result, 'planning');
  };

  // Kunci pilihan PO = `product_note` (PO internal), bukan kode client: satu
  // kode client bisa punya beberapa PO (B01/B02/B03) yang harus tetap terpisah.
  const clientCodeForPo = useCallback(
    (productNote: string) =>
      codeOptions.find(
        (option) => normalizeDesignCode(option.productionCode) === normalizeDesignCode(productNote),
      )?.clientCode ?? '',
    [codeOptions],
  );

  const eligibleOptions = useMemo(
    () => eligiblePoOptions(designBundle, form.namaPenjahit, clientCodeForPo),
    [designBundle, form.namaPenjahit, clientCodeForPo],
  );

  const poChoiceOptions = useMemo(() => {
    // Dari Register Design: sampai user mengganti penjahit/PO, tawarkan hanya
    // PO milik desain yang diklik agar tidak salah pilih antar-PO satu produk.
    const seeded = planSeed && normalizeDesignName(planSeed.tailor) === normalizeDesignName(form.namaPenjahit);
    const list = seeded ? eligibleOptions.filter((option) => option.designKey === planSeed?.designKey) : eligibleOptions;
    return list.map((option) => ({
      value: option.value,
      label: `${option.product || option.productNote} · ${option.productNote}`,
    }));
  }, [eligibleOptions, planSeed, form.namaPenjahit]);

  // Warna & Size mengikuti Kode Produksi Client, bukan diketik manual. Keduanya
  // diturunkan dari varian work order milik kode itu; Size menyempit lagi setelah
  // Warna dipilih (pada data live ada kode yang tiap warnanya beda size).
  // `toOptions` tidak dipakai karena di sini butuh daftar string untuk dihitung
  // jumlahnya juga (auto-pilih saat hanya ada satu).
  const warnaChoiceOptions = useMemo(
    () => warnaChoicesFor(codeVariants, form.clientCode),
    [codeVariants, form.clientCode],
  );

  const sizeChoiceOptions = useMemo(
    () => sizeChoicesFor(codeVariants, form.clientCode, form.warna),
    [codeVariants, form.clientCode, form.warna],
  );

  const setField = (k: keyof PlanningForm, v: string) => setForm((f) => ({ ...f, [k]: v }));

  /**
   * Pilih PO (product_note) -> Kode Produksi Client diturunkan dari work order
   * pasangannya, dan Warna/Size berganti daftar.
   *
   * Yang dipilih user adalah PO internal, bukan kode client: satu kode client
   * bisa menaungi beberapa PO (Lily Dress B01/B02/B03) sehingga kode client
   * saja tidak cukup untuk menentukan penugasan. Produk ikut diambil dari
   * snapshot desain yang lolos supaya pencocokan nama produk tetap persis.
   *
   * Warna dan Size **dikosongkan**, bukan dipertahankan: keduanya milik PO
   * lama, dan membiarkannya terisi menghasilkan kombinasi yang tidak ada di
   * work order mana pun. Auto-pilih dipakai bila hanya ada satu warna/size.
   */
  const selectPo = (note: string) => {
    if (form.productionCode === note) return;
    const option = eligibleOptions.find((candidate) => candidate.value === note);
    const row = codeOptions.find(
      (candidate) => normalizeDesignCode(candidate.productionCode) === normalizeDesignCode(note),
    );
    const clientCode = option?.clientCode || row?.clientCode || '';
    const product = option?.product || row?.product || '';
    const warnas = warnaChoicesFor(codeVariants, clientCode);
    const warnaBaru = warnas.length === 1 ? warnas[0] : '';
    const sizes = sizeChoicesFor(codeVariants, clientCode, warnaBaru);
    setForm((f) => ({
      ...f,
      productionCode: note,
      clientCode,
      product: product || f.product,
      warna: warnaBaru,
      size: sizes.length === 1 ? sizes[0] : '',
    }));
  };

  /** Ganti penjahit = daftar PO berubah; kosongkan pilihan PO turunannya. */
  const selectTailor = (name: string) => {
    setPlanSeed(null);
    setForm((f) => ({
      ...f,
      namaPenjahit: name,
      clientCode: '',
      productionCode: '',
      product: '',
      warna: '',
      size: '',
    }));
  };

  /**
   * Pilih Warna -> Size dipersempit ke pasangan warna itu.
   *
   * Size ikut dikosongkan karena size milik warna lama belum tentu ada di warna
   * baru (`PDFF_CSC-TOP-02_B-01_PRDN`: Champagne hanya M, Ivory hanya S).
   */
  const selectWarna = (w: string) => {
    if (form.warna === w) return;
    const sizes = sizeChoicesFor(codeVariants, form.clientCode, w);
    setForm((f) => ({
      ...f,
      warna: w,
      size: sizes.includes(f.size) ? f.size : sizes.length === 1 ? sizes[0] : '',
    }));
  };

  return (
    <main className="h-full flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
      {canDelete && (
        <PermanentDeleteDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}
          module="planning_produksi" ids={deleteIds} onDeleted={handleDeleted} />
      )}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value === 'design' ? 'design' : 'planning')}
        className="flex-1 flex flex-col min-h-0 min-w-0"
      >
      <PageHeader title="Planning Produksi" className="px-3 pt-3">
        {activeTab === 'planning' && canManage && (
          <>
            <Button
              onClick={() => void handleGenerate()}
              disabled={generating || selectedRows.size === 0}
              size="sm"
              className="disabled:opacity-100"
              title={
                selectedRows.size === 0
                  ? 'Centang planning yang mau digenerate dulu'
                  : `Generate ${selectedRows.size} planning terpilih`
              }
            >
              <Sparkles />{generating ? 'Membuat target…' : `Generate Target${selectedRows.size > 0 ? ` (${selectedRows.size})` : ''}`}
            </Button>
            <Button onClick={openCreate} size="sm"><Plus />Add</Button>
          </>
        )}
      </PageHeader>
      <div className="shrink-0 px-3 pt-2">
        <TabsList aria-label="Pilih tampilan Planning Produksi">
          <TabsTrigger value="planning">Planning Jahit</TabsTrigger>
          <TabsTrigger value="design">Register Design</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="planning" className="flex-1 flex flex-col min-h-0 overflow-hidden mt-0 data-[state=inactive]:hidden">
      <div className={cn('flex flex-col flex-1 min-h-0 pt-2 pb-3 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD)}>
        <div className="shrink-0 flex flex-wrap items-center gap-2 mb-2">
          <div className="relative w-full min-w-0 md:flex-1 md:max-w-xs"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" /><input type="text" placeholder="Cari planning..." value={search} onChange={e => setSearch(e.target.value)} className="w-full h-8 pl-8 pr-3 text-sm border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200" /></div>
          <FilterButton fields={PLAN_FIELDS} value={filters} onChange={setFilters} />
          <SortButton fields={PLAN_FIELDS} value={sorts} onChange={setSorts} />
          <ColumnSettingsButton fields={PLAN_FIELDS} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
          <ExportButton onClick={handleExport} />
          {canManage && selectedRows.size > 0 && (
            <>
              <Select onValueChange={(v) => void handleBulkStatus(v)}>
                <SelectTrigger aria-label="Ubah status planning terpilih" className="h-8 w-[170px] text-[12px]">
                  <SelectValue placeholder={`Ubah status (${selectedRows.size})`} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                </SelectContent>
              </Select>
              {canDelete && (
                <Button onClick={handleBulkDelete} size="sm" variant="destructive">
                  <Trash2 /> Hapus ({selectedRows.size})
                </Button>
              )}
            </>
          )}
        </div>

        {loading ? <TableSkeleton columns={9} /> : loadError ? <LoadError error={loadError} onRetry={retry} /> : <div className={TABLE_TEMPLATE_WRAPPER}>
          <DataTable
            variant="plain"
            fillHeight
            fillTemplate
            columns={planningColumns}
            data={pagination.pageRows as unknown as Record<string, unknown>[]}
            selectedRows={selectedRows}
            onToggleRow={handleToggleRow}
            onRowClick={canManage ? (row) => openEdit(row as unknown as PlanningProduksiRow) : undefined}
            hiddenColumns={hiddenCols}
            frozenColumns={frozenCols}
            headerFrozen={headerFrozen}
            totalCount={rows.length}
            page={pagination.page}
            pageSize={pagination.pageSize}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.onPageSizeChange}
            emptyMessage={items.length === 0 ? 'Belum ada planning' : 'Tidak ada yang cocok'}
          />
        </div>}
      </div>
      </TabsContent>

      <TabsContent value="design" className="flex-1 flex flex-col min-h-0 overflow-hidden mt-0 data-[state=inactive]:hidden">
        <div className={cn('flex flex-col flex-1 min-h-0 overflow-y-auto pt-2 pb-3', TABLE_TEMPLATE_EDGE_PAD)}>
          <TailorDesignPanel
            canManage={canManage}
            onChange={() => { void refreshDesigns(); }}
            onPlan={(tailor: string, designKey: string) => { void openPlanForDesign(tailor, designKey); }}
          />
        </div>
      </TabsContent>
      </Tabs>

      <Dialog open={canManage && modalOpen} onOpenChange={setModalOpen}>
        <DialogContent aria-describedby={undefined} className="flex max-h-[90dvh] flex-col p-4 sm:max-w-xl sm:p-6">
          <DialogHeader>
            <DialogTitle>{editTarget ? 'Edit Planning' : 'Tambah Planning'}</DialogTitle>
          </DialogHeader>

          <div className="-mx-4 min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-1 sm:-mx-6 sm:px-6">
            <div className="space-y-1.5">
              <Label htmlFor="namaPenjahit">Nama Penjahit</Label>
              <Select value={form.namaPenjahit} onValueChange={selectTailor}>
                <SelectTrigger id="namaPenjahit" className="h-9">
                  <SelectValue placeholder="Pilih Penjahit" />
                </SelectTrigger>
                <SelectContent>
                  {/* Nama yang tersimpan tetap ditampilkan walau penjahitnya kini Non-Aktif. */}
                  {form.namaPenjahit && !penjahitList.some((p) => p.picPenjahit === form.namaPenjahit) && (
                    <SelectItem value={form.namaPenjahit} className="text-[13px]">
                      {form.namaPenjahit} (Non-Aktif)
                    </SelectItem>
                  )}
                  {penjahitList.map((p) => (
                    <SelectItem key={p.id} value={p.picPenjahit} className="text-[13px]">
                      {p.picPenjahit}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {penjahitStatus === 'error' && <p role="alert" className="text-xs text-destructive">Daftar penjahit gagal dimuat. <button type="button" className="font-medium underline underline-offset-2" onClick={() => void loadPenjahit()}>Coba lagi</button></p>}
              {penjahitStatus === 'ready' && penjahitList.length === 0 && <p className="text-xs text-muted-foreground">Belum ada karyawan aktif berposisi Penjahit di Contact.</p>}
            </div>

            <div className="space-y-3">
              <div>
                {/* `-trigger` mengikuti id yang dipasang AppSelect pada tombolnya;
                    elemen ber-id `clientCode` sendiri adalah input tersembunyi. */}
                <Label htmlFor="clientCode-trigger">Kode Produksi Client</Label>
                <AppSelect
                  id="clientCode"
                  className="mt-1"
                  value={form.productionCode}
                  onValueChange={selectPo}
                  options={poChoiceOptions}
                  placeholder={form.namaPenjahit ? 'Pilih PO yang desainnya lolos tes' : 'Pilih Penjahit dulu'}
                  showPlaceholderOption={false}
                  emptyMessage={
                    designsLoading
                      ? 'Memuat desain penjahit…'
                      : designError
                        ? 'Data desain penjahit gagal dimuat.'
                        : form.namaPenjahit
                          ? 'Belum ada desain lolos tes untuk penjahit ini.'
                          : 'Pilih Penjahit dulu.'
                  }
                  disabled={!form.namaPenjahit}
                  allowUnlistedValue
                />
              </div>
              <div>
                {/* Kode Produksi Konveksi — read-only, menyalin gaya kolom
                    derived di ComplainPenaltiPage. Tidak ada `htmlFor` karena
                    memang tidak ada kontrol yang bisa difokus. */}
                <Label>Kode Produksi Konveksi</Label>
                <div data-form-value="" className="mt-1 flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-[13px] text-slate-900 dark:border-input dark:bg-background dark:text-foreground">
                  {form.productionCode || <span className="text-muted-foreground">Terisi otomatis</span>}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <Label htmlFor="product">Produk</Label>
                <Input id="product" type="text" value={form.product} onChange={(e) => setField('product', e.target.value)} placeholder="Contoh: Dress" className="mt-1" />
              </div>
              <div>
                {/* Warna & Size tidak lagi diketik manual: pilihannya berasal
                    dari varian work order milik Kode Produksi Client di atas,
                    jadi kombinasi yang tidak ada di produksi tidak bisa dibuat.
                    Sebelum kode dipilih, keduanya mati dan menjelaskan kenapa. */}
                <Label htmlFor="warna-trigger">Warna</Label>
                <AppSelect
                  id="warna"
                  className="mt-1"
                  value={form.warna}
                  onValueChange={selectWarna}
                  options={warnaChoiceOptions.map((w) => ({ value: w, label: w }))}
                  placeholder={form.clientCode ? 'Pilih warna' : 'Pilih kode dulu'}
                  emptyMessage="Kode produksi ini belum punya warna di Work Order."
                  disabled={!form.clientCode}
                  allowUnlistedValue
                />
              </div>
              <div>
                <Label htmlFor="size-trigger">Size</Label>
                <AppSelect
                  id="size"
                  className="mt-1"
                  value={form.size}
                  onValueChange={(v) => setField('size', v)}
                  options={sizeChoiceOptions.map((s) => ({ value: s, label: s }))}
                  placeholder={form.clientCode ? 'Pilih size' : 'Pilih kode dulu'}
                  emptyMessage="Kode produksi ini belum punya size di Work Order."
                  disabled={!form.clientCode}
                  allowUnlistedValue
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qty">Qty</Label>
                <Input id="qty" type="number" min={0} value={form.qty} onChange={(e) => setField('qty', e.target.value)} placeholder="0" className="mt-1" />
              </div>
              <div>
                <Label htmlFor="bulanTarget">Bulan Target</Label>
                <MonthField id="bulanTarget" value={form.bulanTarget} onChange={(value) => setField('bulanTarget', value)} className="mt-1" />
              </div>
            </div>
            {editTarget?.status === 'approved' && (
              <p className="text-[12px] text-muted-foreground">Mengubah penjahit, PO, produk, atau bulan target mengembalikan status ke draft.</p>
            )}
            {formError && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
                {formError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button size="sm" onClick={() => setModalOpen(false)} variant="outline" disabled={saving}>Batal</Button>
            <Button size="sm" onClick={() => void handleSave()} disabled={!isValid || saving}>{saving ? 'Menyimpan…' : 'Simpan'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

export default PlanningProduksiPage;