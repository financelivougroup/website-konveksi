import { useState, useEffect, useMemo, useCallback } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { Plus, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { T_TOOLBAR_BTN, T_TOOLBAR_BTN_IDLE, T_SOFT_BADGE_TONE, T_CODE, TABLE_TEMPLATE_WRAPPER, TABLE_TEMPLATE_EDGE_PAD } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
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
  const [items, setItems] = useState<PlanningProduksiRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sorts, setSorts] = useState<SortRule[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<PlanningProduksiRow | null>(null);
  const [form, setForm] = useState<PlanningForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Penjahit options for the Nama Penjahit select.
  const [penjahitList, setPenjahitList] = useState<RegisterPenjahitRow[]>([]);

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

  const refresh = useCallback(async () => {
    setLoading(true);
    const { data } = await listPlanning();
    setItems(data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const flashMessage = useCallback((text: string, ms = 4000) => {
    setMessage(text);
    setTimeout(() => setMessage(null), ms);
  }, []);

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
    const { data } = await fetchAllPenjahit();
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
    const { options, variants } = await fetchProductionCodeData();
    setCodeOptions(options);
    setCodeVariants(variants);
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
    const [codes, penjahitRows] = await Promise.all([fetchProductionCodeData(), fetchAllPenjahit()]);
    setCodeOptions(codes.options);
    setCodeVariants(codes.variants);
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
    if (!canManage) return;
    setFormError(null);
    if (!isValid) {
      const invalid = '❌ Lengkapi Nama Penjahit, Kode Produksi Client, Produk, Qty, dan Bulan Target.';
      setFormError(invalid);
      setMessage(invalid);
      setTimeout(() => setMessage(null), 3000);
      return;
    }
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
        setMessage(
          `✅ Planning Produksi untuk "${form.namaPenjahit}" berhasil diupdate!` +
            (resetDraft ? ' Status dikembalikan ke draft karena PO, bulan target, produk, kode client, atau penjahit berubah.' : ''),
        );
        setModalOpen(false);
        refresh();
      }
    } else {
      const { error } = await createPlanning({ ...payload, status: 'draft' });
      if (error) {
        setFormError(describeDesignError(error.message));
      } else {
        setMessage(`✅ Planning Produksi untuk "${form.namaPenjahit}" berhasil ditambahkan!`);
        setModalOpen(false);
        refresh();
      }
    }
    setSaving(false);
    setTimeout(() => setMessage(null), 4000);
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
        flashMessage('❌ Data desain penjahit masih dimuat — coba lagi sebentar.');
        return;
      }
      if (!designBundle) {
        flashMessage(
          `❌ Data desain penjahit gagal dimuat${designError ? `: ${designError}` : ''}. Approval diblokir.`,
        );
        return;
      }
      if (!isTailorEligible(designBundle, row.namaPenjahit, row.productNote, row.product)) {
        flashMessage(
          `❌ ${row.namaPenjahit} belum punya desain lolos tes untuk PO ${row.productNote ?? '—'} (${row.product}). Approval diblokir.`,
        );
        return;
      }
    }
    // Optimistic: badge berubah di layar saat itu juga.
    setItems(p => p.map(r => (r.id === id ? { ...r, status } : r)));
    const { error } = await updatePlanning(id, { status });
    if (error) {
      setItems(p => p.map(r => (r.id === id ? { ...r, status: previousStatus } : r)));
      flashMessage(describeDesignError(error.message), 6000);
    }
  }, [canManage, items, designBundle, designsLoading, designError, flashMessage]);

  // Bulk status: apply ke semua baris terpilih sekaligus, lalu sinkron state lokal.
  const handleBulkStatus = useCallback(async (status: string) => {
    if (!canManage) return;
    const ids = [...selectedRows];
    if (ids.length === 0) return;
    // Bulk approval tidak boleh meloloskan baris yang belum punya desain lolos.
    // Satu baris tidak layak = seluruh aksi dibatalkan, pilihan tetap utuh.
    if (status === 'approved') {
      if (designsLoading) {
        flashMessage('❌ Data desain penjahit masih dimuat — coba lagi sebentar.');
        return;
      }
      if (!designBundle) {
        flashMessage(
          `❌ Data desain penjahit gagal dimuat${designError ? `: ${designError}` : ''}. Approval diblokir.`,
        );
        return;
      }
      const selected = items.filter((item) => selectedRows.has(item.id));
      const blocked = unqualifiedApprovalRows(designBundle, selected);
      if (blocked.length > 0) {
        const names = blocked
          .slice(0, 3)
          .map((row) => `${row.namaPenjahit} (${row.productNote ?? '—'})`)
          .join(', ');
        flashMessage(
          `❌ ${blocked.length} planning belum lolos desain untuk penjahit/PO-nya: ${names}${blocked.length > 3 ? ', …' : ''}. Approval dibatalkan.`,
          6000,
        );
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
        flashMessage(describeDesignError(error.message), 6000);
        return;
      }
      done.push(Number(id));
    }
    setItems(prev => prev.map(r => (selectedRows.has(r.id) ? { ...r, status } : r)));
    setSelectedRows(new Set());
    setMessage(`✅ ${ids.length} planning di-update ke "${status}"`);
    setTimeout(() => setMessage(null), 3000);
  }, [canManage, selectedRows, items, designBundle, designsLoading, designError, flashMessage]);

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
    // Pesan yang memuat daftar nama gaji yang belum diinput ditahan lebih lama:
    // user perlu waktu membacanya dan berpindah ke halaman Expense, sedangkan
    // 4 detik cukup untuk pesan ringkas biasa.
    let holdMs = 4000;
    try {
      const result = await generateTargetsFromPlanning(ids);
      if (result.error) {
        setMessage(`❌ ${result.error.message}`);
      } else {
        const bagian: string[] = [];
        if (result.merged > 0) bagian.push(`${result.merged} target ditambahkan qty-nya`);
        if (result.created > 0) bagian.push(`${result.created} target baru dibuat`);
        const catatan: string[] = [];
        if (result.skippedNotApproved > 0) catatan.push(`${result.skippedNotApproved} belum approved`);
        if (result.skippedIncomplete > 0) catatan.push(`${result.skippedIncomplete} data belum lengkap`);

        // Gaji yang belum diinput disebutkan dengan NAMA dan BULANnya, bukan
        // sekadar jumlahnya — user perlu tahu siapa yang harus diisi gajinya
        // dulu sebelum bisa digenerate.
        const gajiKurang = result.missingSalary.length > 0
          ? ` Gaji belum diinput: ${result.missingSalary
            .map((m) => `${m.nama} (${m.bulan})`)
            .join(', ')} — isi di Expense (MANPOWER › SALARY) lalu generate lagi.`
          : '';

        if (bagian.length > 0) {
          setMessage(
            `✅ ${bagian.join(', ')} dari ${ids.length} planning terpilih.` +
              (catatan.length > 0 ? ` Dilewati: ${catatan.join(', ')}.` : '') +
              (gajiKurang ? `⚠️${gajiKurang}` : ''),
          );
        } else if (gajiKurang) {
          // Tidak ada yang berhasil DAN penyebabnya gaji: sampaikan alasannya,
          // bukan "tidak ada planning yang bisa digenerate" yang menyesatkan.
          setMessage(`⚠️ Tidak ada yang digenerate.${gajiKurang}`);
        } else if (result.skippedNotApproved > 0) {
          setMessage(`⚠️ ${result.skippedNotApproved} planning terpilih belum berstatus approved — ubah statusnya dulu.`);
        } else {
          setMessage('⚠️ Tidak ada planning yang bisa digenerate dari pilihan ini.');
        }
        if (result.missingSalary.length > 0) holdMs = 15000;
      }
      // Pilihan dikosongkan setelah berhasil, mengikuti pola `handleBulkStatus`.
      // Karena generate MENAMBAH qty, centang yang tertinggal lalu terklik lagi
      // akan menambah dua kali tanpa disadari.
      if (result.created > 0 || result.merged > 0) setSelectedRows(new Set());
    } catch (e: unknown) {
      setMessage(`❌ Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setGenerating(false);
      setTimeout(() => setMessage(null), holdMs);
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
          : <span className="text-gray-300">—</span>;
      },
    },
    {
      key: 'clientProductionCode', label: 'Kode Produksi Client', width: '266px',
      render: (row: Record<string, unknown>) => {
        const code = row.clientProductionCode as string | null;
        return code
          ? <span className={T_CODE} title={code}>{code}</span>
          : <span className="text-gray-300">—</span>;
      },
    },
    { key: 'product', label: 'Product', width: '180px' },
    {
      key: 'warna', label: 'Warna', width: '136px',
      render: (row: Record<string, unknown>) => (row.warna as string) || <span className="text-gray-300">—</span>,
    },
    {
      key: 'size', label: 'Size', width: '85px',
      render: (row: Record<string, unknown>) => (row.size as string) || <span className="text-gray-300">—</span>,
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
  const handleImport = () => { if (!canManage) return; if (selectedRows.size === 0) { alert('Pilih minimal 1!'); return; } alert(`✅ ${selectedRows.size} planning di-import`); setSelectedRows(new Set()); };
  const handleExport = () => {
    const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Nama Penjahit', 'Kode Produksi Konveksi', 'Kode Produksi Client', 'Product', 'Warna', 'Size', 'Qty', 'Bulan Target', 'Status'];
    const lines = filtered.map((r) => [r.namaPenjahit, r.productNote ?? '', r.clientProductionCode ?? '', r.product, r.warna ?? '', r.size ?? '', r.qty, formatMonthYearFromYm(r.bulanTarget) || r.bulanTarget, r.status].map(esc).join(','));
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
    setMessage(`${result.deletedIds.length} planning dihapus permanen.${result.cleanupPending > 0 || result.cleanupError ? ' Pembersihan media masih tertunda; periksa status pembersihan.' : ''}`);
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

  if (loading) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p className="text-slate-400 text-sm">Loading Planning Produksi...</p>
      </main>
    );
  }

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
      <div className="shrink-0 px-6 pt-3 pb-0">
        <div className="flex flex-col gap-2 mb-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-slate-900"><MobilePageTitle>Planning Produksi</MobilePageTitle></h1>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {activeTab === 'planning' && canManage && (
                <>
                  <Button
                    onClick={handleGenerate}
                    disabled={generating || selectedRows.size === 0}
                    size="sm"
                    className="h-8 px-3.5 bg-primary hover:bg-primary/90 disabled:opacity-100"
                    title={
                      selectedRows.size === 0
                        ? 'Centang planning yang mau digenerate dulu'
                        : `Generate ${selectedRows.size} planning terpilih`
                    }
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-2" />{' '}
                    {generating ? 'Generating…' : `Generate Target${selectedRows.size > 0 ? ` (${selectedRows.size})` : ''}`}
                  </Button>
                  <Button onClick={openCreate} size="sm" className="h-8 px-3.5 bg-primary hover:bg-primary/90">
                    <Plus className="w-3.5 h-3.5 mr-2" /> Add
                  </Button>
                </>
              )}
              <ActivityLogButton />
            </div>
          </div>
          <TabsList className="self-start h-8 p-0.5 bg-slate-100">
            <TabsTrigger value="planning" className="h-7 px-3 text-[12px]">Planning Jahit</TabsTrigger>
            <TabsTrigger value="design" className="h-7 px-3 text-[12px]">Register Design</TabsTrigger>
          </TabsList>
        </div>
        {message && <div className="shrink-0 mb-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-blue-700">{message}</div>}
      </div>

      <TabsContent value="planning" className="flex-1 flex flex-col min-h-0 overflow-hidden mt-0">
      <div className={cn('flex flex-col flex-1 min-h-0 pt-2 pb-3 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD)}>
        <div className="shrink-0 flex items-center gap-2 mb-2">
          <div className="relative flex-1 max-w-xs"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" /><input type="text" placeholder="Cari planning..." value={search} onChange={e => setSearch(e.target.value)} className="w-full h-8 pl-8 pr-3 text-sm border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200" /></div>
          <FilterButton fields={PLAN_FIELDS} value={filters} onChange={setFilters} />
          <SortButton fields={PLAN_FIELDS} value={sorts} onChange={setSorts} />
          <ColumnSettingsButton fields={PLAN_FIELDS} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
          <ExportButton onClick={handleExport} />
          {canManage && (
            <Button onClick={handleImport} size="sm" variant="outline" className={cn(T_TOOLBAR_BTN, T_TOOLBAR_BTN_IDLE)} disabled={selectedRows.size === 0}>
              <Upload className="w-3 h-3" /> Import
            </Button>
          )}
          {canManage && selectedRows.size > 0 && (
            <>
              <Select onValueChange={(v) => void handleBulkStatus(v)}>
                <SelectTrigger className="h-8 w-[170px] text-[11px] rounded-lg">
                  <SelectValue placeholder={`Update status (${selectedRows.size})…`} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                </SelectContent>
              </Select>
              {canDelete && (
                <Button onClick={handleBulkDelete} size="sm" variant="destructive">
                  <Trash2 className="w-3 h-3 mr-1.5" /> Delete ({selectedRows.size})
                </Button>
              )}
            </>
          )}
          <div className="hidden sm:flex items-center ml-auto">
            <span className="text-[11px] text-slate-400">
              {selectedRows.size > 0
                ? `${selectedRows.size} planning dipilih`
                : 'Centang planning dulu untuk generate target'}
            </span>
          </div>
        </div>

        <div className={TABLE_TEMPLATE_WRAPPER}>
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
            emptyMessage={
              <div className="py-10 text-center text-[13px] text-gray-400">
                {filtered.length === 0 ? 'Belum ada planning produksi' : 'Tidak ada hasil yang cocok dengan filter'}
              </div>
            }
          />
        </div>
      </div>
      </TabsContent>

      <TabsContent value="design" className="flex-1 flex flex-col min-h-0 overflow-hidden mt-0">
        <TailorDesignPanel
          canManage={canManage}
          onChange={() => { void refreshDesigns(); }}
          onPlan={(tailor: string, designKey: string) => { void openPlanForDesign(tailor, designKey); }}
        />
      </TabsContent>
      </Tabs>

      <Dialog open={canManage && modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>{editTarget ? '✏️ Edit Planning Produksi' : '➕ Tambah Planning Produksi'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-3 py-2 sm:py-3">
            <div className="space-y-1.5">
              <Label htmlFor="namaPenjahit">Nama Penjahit</Label>
              <Select value={form.namaPenjahit} onValueChange={selectTailor}>
                <SelectTrigger id="namaPenjahit" className="h-9 text-[12px]">
                  <SelectValue placeholder="Pilih Penjahit" />
                </SelectTrigger>
                <SelectContent>
                  {/* Nama yang tersimpan tetap ditampilkan walau penjahitnya kini Non-Aktif. */}
                  {form.namaPenjahit && !penjahitList.some((p) => p.picPenjahit === form.namaPenjahit) && (
                    <SelectItem value={form.namaPenjahit} className="text-[12px]">
                      {form.namaPenjahit} (Non-Aktif)
                    </SelectItem>
                  )}
                  {penjahitList.map((p) => (
                    <SelectItem key={p.id} value={p.picPenjahit} className="text-[12px]">
                      {p.picPenjahit}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {penjahitList.length === 0 && <p className="text-xs text-slate-400">Belum ada karyawan aktif dengan posisi Penjahit — daftarkan di menu Contact → tab Karyawan.</p>}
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
                <p className="mt-1 text-[11px] text-slate-400">
                  Hanya PO dari desain yang lolos tes untuk penjahit ini. PO internal (bukan kode client) jadi kunci pilihan.
                </p>
              </div>
              <div>
                {/* Kode Produksi Konveksi — read-only, menyalin gaya kolom
                    derived di ComplainPenaltiPage. Tidak ada `htmlFor` karena
                    memang tidak ada kontrol yang bisa difokus. */}
                <Label>Kode Produksi Konveksi</Label>
                <div className="mt-1 flex h-9 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-[12px] text-slate-700">
                  {form.productionCode || <span className="text-slate-400">Terisi otomatis</span>}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="product">Produk</Label>
                <Input id="product" type="text" value={form.product} onChange={(e) => setField('product', e.target.value)} placeholder="e.g. Dress" className="mt-1 text-[12px] placeholder:text-slate-400 md:text-[12px]" />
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
                  placeholder={form.clientCode ? '— Pilih Warna —' : 'Pilih Kode Produksi Client dulu'}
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
                  placeholder={form.clientCode ? '— Pilih Size —' : 'Pilih Kode Produksi Client dulu'}
                  emptyMessage="Kode produksi ini belum punya size di Work Order."
                  disabled={!form.clientCode}
                  allowUnlistedValue
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qty">Qty</Label>
                <Input id="qty" type="number" min={0} value={form.qty} onChange={(e) => setField('qty', e.target.value)} placeholder="0" className="mt-1 text-[12px] placeholder:text-slate-400 md:text-[12px]" />
              </div>
              <div>
                <Label htmlFor="bulanTarget">Bulan Target</Label>
                <Input id="bulanTarget" type="month" value={form.bulanTarget} onChange={(e) => setField('bulanTarget', e.target.value)} className="mt-1 text-[12px] md:text-[12px]" />
              </div>
            </div>
            {editTarget?.status === 'approved' && (
              <p className="text-[11px] text-slate-500">
                Baris ini sudah approved. Mengubah PO, bulan target, produk, kode client, atau penjahit akan mengembalikan status ke draft.
              </p>
            )}
            {formError && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
                {formError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button onClick={() => setModalOpen(false)} variant="outline" disabled={saving}>Cancel</Button>
            <Button onClick={handleSave} disabled={!isValid || saving} className="bg-primary hover:bg-primary/90">{saving ? 'Saving…' : editTarget ? 'Update Planning' : 'Save Planning'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

export default PlanningProduksiPage;