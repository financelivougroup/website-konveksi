import { useState, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { ChevronDown, ChevronRight, Search, Trash2 } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatMonthYearFromYm, monthKey } from '@/lib/monthYear';
import { T_TD, softBadgeClass, TABLE_TEMPLATE_WRAPPER, TABLE_TEMPLATE_EDGE_PAD } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
import { useClientPagination } from '@/hooks/useClientPagination';
import { clampPage, paginate } from '@/lib/pagination';
import { FilterButton, SortButton, ExportButton } from '@/components/Table/TableTools';
import { ColumnSettingsButton } from '@/components/Table/ColumnSettings';
import { useColumnSettings } from '@/lib/columnSettings';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';
import { fetchAll as fetchAllTarget, type TargetJahitRow } from '@/services/targetJahit';
import { buildPriceMap } from '@/services/staffDebt';
import { applySettlementMonths, fetchStaffSettlements, type StaffSettlement } from '@/services/staffSettlement';
import { BonusTargetPanel } from '@/components/TargetJahit/BonusTargetPanel';
import type { BonusEntry, BonusPayment } from '@/components/TargetJahit/bonusTarget';
import { fetchTargetBonusScope, type TargetBonusScope } from '@/services/targetBonusScope';
import * as daftarLiburSvc from '@/services/daftarLibur';
import * as sewingRecordSvc from '@/services/sewingRecords';
import * as workOrderSvc from '@/services/workOrders';
import * as targetJahitDetailSvc from '@/services/targetJahitDetail';
import * as registerPenjahitSvc from '@/services/registerPenjahit';
import { enrichTargetRows, enrichDetails, sewingRateTotal, sortTargetRowsDescendingByMonth, POSISI_TONE } from '@/lib/targetCompute';
import { buildSalaryLookup, emptySalaryLookup, type SalaryLookup } from '@/lib/staffSalary';
import { penjahitOnly } from '@/lib/staffSettlement';
import * as expenseSvc from '@/services/expenseEntries';
import { buildSewingBacklog, calculateMonthlyRemainingMoney, type SummaryRate } from '@/lib/sewingBacklog';
import { fetchSewingRatesByProductionOrder, type SewingRateByProductionOrder } from '@/services/productionOrderPrices';
import type { WorkOrderDesignIdentity } from '@/lib/targetDetailIdentity';
import type { SewingRecord, WorkOrder } from '@/types/pipeline';
import { useAuth } from '@/contexts/AuthContext';
import type { Profile } from '@/lib/auth';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { canPermanentlyDelete, canViewAllStaffMoney } from '@/lib/permissions';
import type { AccessLevel } from '@/lib/dashboardAccess';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';
import { formatDateForFilename } from '@/lib/dateFormat';

// Map live snake_case target_jahit columns to camelCase render keys.
const TARGET_COLUMN_ALIAS: Record<string, string> = {
  bulan_tahun: 'bulanTahun',
  total_hari_kerja: 'totalHariKerja',
  hari_kerja_hari_ini: 'hariKerjaHariIni',
  sisa_hari: 'sisaHari',
  target_daily: 'targetDaily',
  target_ngebut_hari: 'targetNgebutHari',
  target_monthly: 'targetMonthly',
  realisasi_monthly: 'realisasiMonthly',
  sisa_target_monthly: 'sisaTargetMonthly',
  progress_monthly: 'progressMonthly',
  status_final: 'statusFinal',
  target_cost_posisi: 'targetCostPosisi',
  realisasi_cost_posisi: 'realisasiCostPosisi',
  target_accum: 'targetAccum',
  realisasi_accum: 'realisasiAccum',
  selisih_accum: 'selisihAccum',
  target_ngebut_hari_akumulasi: 'targetNgebutHariAkumulasi',
  progress_accum: 'progressAccum',
  status_final_akumulasi: 'statusFinalAkumulasi',
  // `benefit_per_pcs` sengaja TIDAK punya alias: kolomnya sudah tidak dipakai
  // (tarif benefit adalah milik desain, dari Register Harga). Membiarkannya
  // ber-alias `benefitRate` akan menyesatkan — seolah ada satu tarif per baris.
};

function normalizeTargetRow(row: TargetJahitRow): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    const alias = TARGET_COLUMN_ALIAS[key];
    out[alias ?? key] = value;
  }
  return out;
}

// Column definition — mirrors viewConfig['target-jahit'] order.
interface ColDef { key: string; label: string; align?: 'right'; format?: 'currency' | 'percent'; badge?: boolean; inv?: boolean }
const TARGET_COLUMNS: ColDef[] = [
  { key: 'bulanTahun', label: 'Bulan Tahun' },
  { key: 'nama', label: 'Nama' },
  { key: 'posisi', label: 'Posisi', badge: true, inv: true },
  { key: 'sisaHari', label: 'Sisa Hari', align: 'right', inv: true },
  { key: 'targetDaily', label: 'Target | Daily', align: 'right', format: 'currency' },
  { key: 'targetMonthly', label: 'Target | Monthly', align: 'right' },
  { key: 'realisasiMonthly', label: 'Realisasi | Monthly', align: 'right', inv: true },
  { key: 'sisaTargetMonthly', label: 'Sisa Target | Monthly', align: 'right' },
  { key: 'progressMonthly', label: 'Progress | Monthly', align: 'right', format: 'percent', inv: true },
  { key: 'statusFinal', label: 'Status Final | Monthly', badge: true, inv: true },
  { key: 'targetCostPosisi', label: 'Target Cost / Posisi', align: 'right', format: 'currency' },
  { key: 'realisasiCostPosisi', label: 'Realisasi Cost / Posisi', align: 'right', format: 'currency' },
  { key: 'selisihCostPosisi', label: 'Selisih', align: 'right', format: 'currency' },
  { key: 'extraProduction', label: 'Extra Production', align: 'right' },
  { key: 'benefitAmount', label: 'Benefit Amount', align: 'right', format: 'currency' },
];

type TabKey = 'target' | 'belum-jahit' | 'bonus';

// Ringkasan tarif per Product Note: nominal seragam, 'Bervariasi' bila
// tarif Work Order-nya berbeda atau sebagian tidak tersedia.
function formatRate(rate: SummaryRate): ReactNode {
  if (rate.kind === 'single') return formatCurrency(rate.value);
  if (rate.kind === 'varied') return 'Bervariasi';
  return <span className="text-gray-300">—</span>;
}

// Tarif eksak per Work Order; null bila Register PO-nya tidak punya komponen.
function formatRateValue(rate: number | null): ReactNode {
  return rate == null ? <span className="text-gray-300">—</span> : formatCurrency(rate);
}

function renderCell(col: ColDef, row: Record<string, unknown>) {
  const v = row[col.key];
  if (col.key === 'bulanTahun') {
    const s = String(v ?? '').trim();
    // `bulan_tahun` di DB = teks bulan Inggris ('November 2026'), BUKAN
    // 'YYYY-MM'. Label selalu dinormalisasi ke nama bulan Indonesia kanonik
    // ('November 2026' tetap 'November 2026'; '2026-11' → 'November 2026')
    // via helper bersama `formatMonthYearFromYm` yang menerima semua format —
    // tabel bulan TIDAK diduplikasi di halaman ini.
    return s ? formatMonthYearFromYm(s) : <span className="text-gray-300">—</span>;
  }
  // Target Cost / Posisi = GAJI bulan itu. Bila gajinya belum diinput, kolomnya
  // menampilkan "—" plus badge penjelas — BUKAN "Rp 0", yang akan terbaca seolah
  // gajinya nol. `salaryAmount` yang membedakan keduanya; nilai `targetCostPosisi`
  // sendiri sudah dinolkan supaya hitungan uang di hilir tetap menerima angka.
  if (col.key === 'targetCostPosisi') {
    if (row.salaryAmount == null) {
      return (
        <span className="inline-flex items-center gap-1.5">
          <span className="text-gray-300">—</span>
          <span className={softBadgeClass('amber')}>Gaji belum diinput</span>
        </span>
      );
    }
    return formatCurrency(Number(v));
  }
  // Target Daily = gaji ÷ hari kerja efektif → RUPIAH (bukan pcs). Bila gaji
  // bulan itu belum diinput, `targetDaily` = 0 dan `salaryAmount` = null —
  // tampilkan "—", bukan "Rp 0", mengikuti pola Target Cost / Posisi di atas.
  // `selisihCostPosisi` null dengan alasan yang sama (selisih terhadap gaji
  // yang belum ada tidak bermakna), dan harus dicek SEBELUM cabang currency
  // generik (yang akan menampilkan "Belum tersedia" / Rp 0).
  if (col.key === 'targetDaily' || col.key === 'selisihCostPosisi') {
    if (row.salaryAmount == null || v == null || (col.key === 'selisihCostPosisi' && row.selisihCostPosisi == null)) {
      return <span className="text-gray-300">—</span>;
    }
    return formatCurrency(Number(v));
  }
  if (col.format === 'currency') return v == null || v === '' || !Number.isFinite(Number(v)) ? <span className="text-gray-400">Belum tersedia</span> : formatCurrency(Number(v));
  if (col.format === 'percent') return v == null || v === '' ? <span className="text-gray-300">—</span> : `${(Number(v) * 100).toFixed(1)}%`;
  if (col.badge) {
    const s = String(v ?? '').trim();
    if (!s) return <span className="text-gray-300">—</span>;
    // Badge memakai token soft bersama (lihat `softBadgeClass`) supaya seragam
    // dengan tabel lain. Sebelumnya pill solid `rounded-full bg-*-100` dengan
    // padding `py-0.5` tanpa `leading-none` — bentuk dan tingginya berbeda dari
    // badge tabel acuan.
    let tone = 'slate';
    if (col.key === 'posisi') tone = POSISI_TONE[s] ?? 'slate';
    else if (col.key === 'statusFinal' || col.key === 'statusFinalAkumulasi') {
      if (s === 'Tercapai') tone = 'emerald';
      else if (s === 'Tidak Tercapai') tone = 'rose';
      else tone = 'blue'; // 'Berjalan' (atau nilai lain)
    }
    return <span className={softBadgeClass(tone)}>{s}</span>;
  }
  return v == null || v === '' ? <span className="text-gray-300">—</span> : String(v);
}

export function TargetJahitPage({ access = 'full' }: { access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  // Kunci per akun: pergantian pengguna me-remount seluruh state halaman,
  // jadi cakupan Bonus Target / baris target lama tidak pernah terbawa.
  return <TargetJahitPageContent key={profile.id} profile={profile} access={access} />;
}

function TargetJahitPageContent({ profile, access }: { profile: Profile; access: AccessLevel }) {
  const canManage = access !== 'view' && access !== 'none';
  // Owner & finance melihat seluruh staf; akun lain hanya barisnya sendiri.
  // Aturan yang sama ditegakkan `staff_settlement_read` di database — UI ini
  // cerminnya, bukan penggantinya.
  const canSeeAllStaff = canViewAllStaffMoney(profile.role);
  // `canSeeDebt` tetap berarti "boleh melihat penghasilan SELURUH staf" —
  // dipakai kolom biaya di tab Target, enrich saldo, dan overlay. Bonus
  // Target punya cakupannya sendiri (`target_bonus_scope`), bukan warisan
  // hak gaji.
  const canSeeDebt = canSeeAllStaff;
  const canDelete = canPermanentlyDelete(profile.role) && access === 'full';
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);
  const [deleteModule, setDeleteModule] = useState<'target_jahit' | 'target_jahit_detail'>('target_jahit');

  const [tab, setTab] = useState<TabKey>('target');

  // Target tab state.
  const [items, setItems] = useState<TargetJahitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sorts, setSorts] = useState<SortRule[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  // Derived-columns source data (live compute — never written back to DB).
  const [libur, setLibur] = useState<string[]>([]);
  const [sewing, setSewing] = useState<SewingRecord[]>([]);
  const [details, setDetails] = useState<import('@/services/targetJahitDetail').TargetJahitDetailRow[]>([]);
  const [workOrderDesign, setWorkOrderDesign] = useState<Map<string, WorkOrderDesignIdentity>>(new Map());
  const [prices, setPrices] = useState<Record<string, { jahit: number; obras: number }>>({});
  /**
   * Pencarian gaji per (nama, bulan) — sumber nilai `Target Cost / Posisi`.
   *
   * Dimuat sekali bersama data lain, bukan per baris: satu kali lintas data.
   */
  const [salaries, setSalaries] = useState<SalaryLookup>(() => emptySalaryLookup());
  const [overlayId, setOverlayId] = useState<number | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(50);

  // Belum Jahit state — backlog global lintas penjahit dan bulan.
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [sewingRateMap, setSewingRateMap] = useState<SewingRateByProductionOrder>(new Map());
  const [backlogError, setBacklogError] = useState<string | null>(null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [backlogSearch, setBacklogSearch] = useState('');
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set());

  const [settlements, setSettlements] = useState<StaffSettlement[]>([]);

  // Cakupan Bonus Target berasal dari RPC (identitas dikoreksi server, bukan
  // `profiles.orang_id` yang bisa basi). Gagal = gagal tertutup: tidak ada
  // target, detail, pencarian, filter, atau export yang dirender/difetch.
  const [scopeState, setScopeState] = useState<{
    profileId: string;
    data: TargetBonusScope | null;
    loading: boolean;
    error: string | null;
  }>({ profileId: profile.id, data: null, loading: true, error: null });
  const scope = scopeState.profileId === profile.id ? scopeState.data : null;
  const scopeLoading = scopeState.profileId !== profile.id || scopeState.loading;
  const scopeError = scopeState.profileId === profile.id ? scopeState.error : null;
  const inventoryDenied = profile.role === 'inventory';
  const teamScope = scope?.team === true;
  const scopeName = scope?.name?.trim() ?? '';
  const canViewTargets = !inventoryDenied
    && access !== 'none'
    && !scopeLoading
    && !scopeError
    && scope !== null
    && (teamScope || scopeName.length > 0);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(async () => {
      const result = await fetchTargetBonusScope();
      if (cancelled) return;
      if (result.error || !result.data) {
        setScopeState({
          profileId: profile.id,
          data: null,
          loading: false,
          error: result.error?.message ?? 'Cakupan Bonus Target tidak tersedia.',
        });
        return;
      }
      setScopeState({ profileId: profile.id, data: result.data, loading: false, error: null });
    });
    return () => { cancelled = true; };
  }, [profile.id]);

  const refresh = useCallback(async () => {
    if (!canViewTargets || !scope) return;
    const team = scope.team === true;
    const ownName = scope.name?.trim() ?? '';
    const includeMoney = canSeeAllStaff;
    setLoading(true);
    const [t, l, s, d, wo, pm, rates, sal, reg, settle] = await Promise.all([
      fetchAllTarget(), daftarLiburSvc.fetchAll(),
      team ? sewingRecordSvc.fetchAll() : sewingRecordSvc.fetchByPicPenjahit(ownName),
      targetJahitDetailSvc.fetchAll(), workOrderSvc.fetchAll(), buildPriceMap(),
      fetchSewingRatesByProductionOrder(),
      includeMoney ? expenseSvc.fetchSalaries() : Promise.resolve({ data: [], error: null }),
      includeMoney ? registerPenjahitSvc.fetchAll() : Promise.resolve({ data: [], error: null }),
      includeMoney ? fetchStaffSettlements() : Promise.resolve({ data: [], error: null }),
    ]);
    const rawTargets = t.data ?? [];
    // Staf non-tim hanya boleh membawa barisnya sendiri ke state halaman.
    // Tim (owner/finance/leader/supervisor) menerima seluruh baris dari RLS.
    const scopedTargets = team ? rawTargets : rawTargets.filter((row) => row.nama.trim() === ownName);
    const allowedTargetIds = new Set(scopedTargets.map((row) => row.id));
    setItems(scopedTargets);
    setLibur((l.data ?? []).map((r) => r.tanggal));
    setSewing(s.data ?? []);
    setDetails((d.data ?? []).filter((row) => allowedTargetIds.has(row.targetJahitId)));
    // Gaji yang boleh dibaca pengguna ini (RLS yang menyaring) — dipakai sebagai
    // nilai `Target Cost / Posisi`. Kegagalannya tidak boleh menjatuhkan tab.
    // Tim leader/supervisor tidak mendapat hak gaji tambahan: hanya owner/finance.
    //
    // Resolusi nama kanonik berbasis `staff_id`: `vendor_name` expense kini
    // berisi nama penerima dari Excel ("Arif Budiman", "Selvi Oktapiani")
    // yang tidak selalu sama dengan register/target ("Arief Budiman",
    // "Selvi Oktapiani"). Peta register `id → pic_penjahit` membuat gaji yang SUDAH
    // diinput ketemu lagi; alias dikenal tetap jadi jaring pengaman bila
    // register gagal dimuat.
    const canonicalByStaffId = new Map<number, string>(
      (reg.data ?? []).filter((r) => r.picPenjahit?.trim()).map((r) => [Number(r.id), r.picPenjahit] as const),
    );
    setSalaries(includeMoney ? buildSalaryLookup(sal.data ?? [], canonicalByStaffId) : emptySalaryLookup());
    setSettlements(includeMoney ? penjahitOnly(settle.data ?? []) : []);
    setWorkOrderDesign(new Map(
      (wo.data ?? []).map((w) => [
        w.id,
        {
          productNote: w.productNote || null,
          product: w.product,
          warna: w.warna || null,
        },
      ] as const),
    ));
    setPrices(pm);

    // Kegagalan backlog atau tarif tidak boleh menjatuhkan tab Target.
    const orderList = wo.data ?? [];
    setWorkOrders(orderList);
    setBacklogError(wo.error ? wo.error.message : null);
    setSewingRateMap(rates.data);
    setRateError(rates.error ? rates.error.message : null);

    setLoading(false);
  }, [canViewTargets, scope, canSeeAllStaff]);

  useEffect(() => {
    if (canViewTargets) void Promise.resolve().then(refresh);
  }, [canViewTargets, refresh]);

  // Tarif sewing per work_order_id untuk Realisasi Cost langsung (tanpa
  // rincian desain): `sewingRateMap` di-key production_order_id, jadi
  // jembatannya WO.sourceOrderId → tarif order itu. Diturunkan (bukan
  // state) supaya selalu sinkron dengan daftar WO + tarif terbaru.
  const rateByWorkOrder = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of workOrders) {
      const rate = sewingRateMap.get(w.sourceOrderId);
      map.set(w.id, rate ? sewingRateTotal(rate) : 0);
    }
    return map;
  }, [workOrders, sewingRateMap]);

  // Sabuk pengaman kedua: baris target yang dirender tetap disaring menurut
  // cakupan. Untuk staf non-tim, hanya nama dari RPC yang boleh lewat.
  const scopedItems = useMemo(() => {
    if (!canViewTargets || !scope) return [];
    if (scope.team === true) return items;
    return scopeName ? items.filter((row) => row.nama.trim() === scopeName) : [];
  }, [items, scope, canViewTargets, scopeName]);

  const scopedDetails = useMemo(() => {
    if (!canViewTargets || !scope) return [];
    if (scope.team === true) return details;
    const ids = new Set(scopedItems.map((row) => row.id));
    return details.filter((row) => ids.has(row.targetJahitId));
  }, [details, scopedItems, scope, canViewTargets]);

  // Live enrichment: all 22 columns computed from source data at render time
  // (workdays, realization from sewing_records, accumulation, status).
  const allEnriched = useMemo(
    () => {
      const rows = enrichTargetRows(scopedItems, sewing, workOrderDesign, prices, scopedDetails, libur, new Date(), salaries, rateByWorkOrder);
      const overlaidRaw = canSeeDebt ? applySettlementMonths(rows, settlements) : rows;
      // Overlay settlement bisa mengoreksi `realisasiCostPosisi` — Selisih
      // harus dihitung ulang dari nilai hasil overlay itu, bukan nilai
      // enrichment murni (definisi kolom tetap Target − Realisasi).
      const overlaid = overlaidRaw.map((r) => ({
        ...r,
        selisihCostPosisi: r.salaryAmount == null ? null : r.salaryAmount - r.realisasiCostPosisi,
      }));
      // Urutan tampil default = terbaru di atas (Des 2026 → Jan 2025) secara
      // kronologis YYYY-MM. `enrichTargetRows` sudah mengurutkan ascending
      // secara internal untuk akumulasi; baliknya di SINI tidak mengubah nilai
      // akumulasi per baris. SortButton user (`applySorts` di bawah) tetap bisa
      // mengubah urutan ini.
      return sortTargetRowsDescendingByMonth(overlaid);
    },
    [scopedItems, sewing, workOrderDesign, prices, scopedDetails, libur, salaries, settlements, canSeeDebt, rateByWorkOrder],
  );


  // Backlog jahit global (baca-saja): seluruh Work Order yang masih punya sisa
  // jahit, dikelompokkan per Product Note. Dihitung murni di helper. Hanya
  // untuk cakupan tim; staf non-tim tidak memuat data jahit karyawan lain.
  const backlogGroups = useMemo(
    () => (teamScope ? buildSewingBacklog(workOrders, sewing, sewingRateMap) : []),
    [teamScope, workOrders, sewing, sewingRateMap],
  );

  const visibleBacklogGroups = useMemo(() => {
    const q = backlogSearch.trim().toLowerCase();
    if (!q) return backlogGroups;
    return backlogGroups.filter((g) => g.searchText.includes(q));
  }, [backlogGroups, backlogSearch]);

  // The shared grid keys rows by `row.id` (`getRowId`), while a backlog group
  // is keyed by its own `key` ("note:<product note>"). Copying it across as
  // `id` keeps one identity for the grid, the expansion set, and the detail
  // lookup — instead of three maps that could drift apart.
  const backlogRows = useMemo(
    () => visibleBacklogGroups.map((g) => ({ ...g, id: g.key })),
    [visibleBacklogGroups],
  );
  const backlogPagination = useClientPagination(backlogRows);

  const enriched = useMemo(() => {
    if (!search) return allEnriched;
    const q = search.toLowerCase();
    return allEnriched.filter((d) =>
      [
        // Haystack pencarian memakai label Indonesia kanonik + kunci hari ini,
        // supaya 'november 2026' dan '2026-11' sama-sama menemukan baris
        // teks bulan Inggris — bukan membandingkan teks mentah `bulan_tahun`.
        formatMonthYearFromYm(String(d.bulan_tahun ?? '')),
        monthKey(String(d.bulan_tahun ?? '')),
        d.nama,
        d.posisi ?? '',
        d.statusFinal,
        d.statusFinalAkumulasi,
      ].some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [allEnriched, search]);

  // Bonus Target: roster dari RPC hanya identitas; nominal diambil dari
  // `benefitAmount` yang sudah dihitung halaman untuk baris Target yang sama
  // (nama persis + monthKey). Baris bernilai 0 tetap disertakan, dan tidak
  // ada field gaji yang ikut keluar ke panel.
  const bonusEntries = useMemo<BonusEntry[]>(() => {
    if (!canViewTargets || !scope) return [];
    const byName = new Map<string, Map<string, number>>();
    for (const row of allEnriched) {
      const name = row.nama.trim();
      const month = monthKey(row.bulan_tahun);
      if (!name || !month) continue;
      const rawAmount = Number(row.benefitAmount);
      const amount = Number.isFinite(rawAmount) ? rawAmount : 0;
      const months = byName.get(name) ?? new Map<string, number>();
      months.set(month, (months.get(month) ?? 0) + amount);
      byName.set(name, months);
    }
    const seen = new Set<string>();
    const out: BonusEntry[] = [];
    const fallbackMonth = [...byName.values()]
      .flatMap((months) => [...months.keys()])
      .sort()
      .pop();
    for (const person of scope.entries) {
      const name = person.name.trim();
      const months = byName.get(name);
      if (!months) {
        // Roster tanpa baris Target tetap tampil dengan bonus nol pada bulan
        // target terbaru, agar jumlah penjahit tidak tampak kurang.
        if (fallbackMonth) {
          out.push({ staffId: person.staffId, name, month: fallbackMonth, amount: 0 });
        }
        continue;
      }
      for (const [month, amount] of [...months.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const key = `${person.staffId}:${month}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ staffId: person.staffId, name, month, amount });
      }
    }
    return out;
  }, [allEnriched, scope, canViewTargets]);

  const bonusPayments = useMemo<BonusPayment[]>(() => {
    if (!canViewTargets || !scope) return [];
    if (scope.team === true) return scope.payments;
    const allowed = new Set(scope.entries.map((entry) => entry.staffId));
    return scope.payments.filter((payment) => allowed.has(payment.staffId));
  }, [scope, canViewTargets]);

  const normalized = useMemo(
    () => applySorts(applyFilters(enriched.map((r) => normalizeTargetRow(r)), filters), sorts),
    [enriched, filters, sorts],
  );
  const pagination = useClientPagination(normalized);

  // Access matrix (spec): inventory may see production data but NOT target/cost
  // or akumulasi columns. Owner/finance see everything.
  const roleColumns = useMemo(
    () => (canSeeDebt ? TARGET_COLUMNS : TARGET_COLUMNS.filter((c) => c.inv)),
    [canSeeDebt],
  );

  // Hide/show kolom + freeze (persist per tabel).
  //
  // `roleColumns.map(...)` sebagai urutan kolom: dipakai hook untuk merapikan
  // daftar beku menjadi awalan yang rapat, karena mesin pinning mengangkat
  // kolom yang di-pin ke depan mengikuti urutan itu — daftar yang berlubang
  // akan mengubah urutan kolom di layar.
  const roleColumnKeys = useMemo(() => roleColumns.map((c) => c.key), [roleColumns]);
  const { hidden: hiddenCols, toggle: toggleCol, frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols, headerFrozen, setHeaderFrozen } = useColumnSettings('target-jahit', roleColumnKeys);
  const visibleColumns = useMemo(
    () => roleColumns.filter((c) => !hiddenCols.has(c.key)),
    [roleColumns, hiddenCols],
  );

  // Bentuk kolom untuk DataTable (variant "plain") — sama seperti tabel lain di
  // aplikasi. Sel yang butuh badge, format mata uang/persen, atau editor
  // benefit memakai `render` supaya tabel bersama tidak perlu tahu soal bentuk
  // target jahit.
  //
  // Lebar awal masih bisa direntangkan oleh tabel atau diubah lewat handle.
  // Kolom tabel target memakai bentuk yang sama dengan tabel lain di aplikasi.
  // Tidak ada lagi editor `benefitRate` inline: tarif benefit adalah milik
  // DESAIN (dari Register Harga), bukan milik penjahit+bulan, jadi tidak bisa
  // diwakili satu angka per baris.
  // Nama dari register: terpanjang 21 char (DB lokal). Badge status
  // "Tidak Tercapai" (14 char @10px semibold ≈63px) + padding badge/border.
  // Kolom uang ditentukan header + nilai Rupiah terpanjang ("Rp 1.234.567"
  // 78px tabular @Inter 12px — lebar Target Daily sekarang untuk nilai
  // semacam itu: gaji ÷ hari kerja puluhan ribu s.d. ratusan ribu, jauh di
  // bawah header "Target | Daily" 96px), progress ≤100.0% — semua jauh di
  // bawah lebar header masing-masing, jadi lebar cukup ditentukan header +
  // padding 24 + safety 10. Selisih mengikuti pola kolom currency lain
  // (header "Selisih" pendek, nilai negatif bisa lebih panjang: "-Rp 1.234.567").
  const targetColumns = useMemo(() => {
    const TARGET_COLUMN_WIDTHS: Record<string, string> = {
    bulanTahun: '116px', nama: '156px', posisi: '96px', sisaHari: '86px',
    targetDaily: '116px', targetMonthly: '126px', realisasiMonthly: '146px',
    sisaTargetMonthly: '146px', progressMonthly: '136px', statusFinal: '156px',
    targetCostPosisi: '146px', realisasiCostPosisi: '156px', selisihCostPosisi: '146px',
    extraProduction: '146px', benefitAmount: '136px',
  };
    return visibleColumns.map((c) => ({
      key: c.key,
      label: c.label,
      width: TARGET_COLUMN_WIDTHS[c.key] ?? '130px',
      align: c.align === 'right' ? ('right' as const) : undefined,
      render: (row: Record<string, unknown>) => renderCell(c, row),
    }));
  }, [visibleColumns]);

  // Kolom tab "Belum Jahit" — tabel pohon: satu baris per Product Note, dan
  // rincian Work Order-nya dirender lewat `expandedRow` (bukan tabel bersarang),
  // supaya bentuknya sama dengan tabel lain. Kolom chevron paling kiri tetap
  // ada sebagai penanda buka/tutup.
  const backlogColumns = useMemo(
    () => [
      {
        key: 'toggle',
        label: '',
        width: '32px',
        minSize: 32,
        enableResizing: false,
        align: 'center' as const,
        render: (row: Record<string, unknown>) => {
          const open = expandedNotes.has(String(row.key));
          return (
            <span className="text-slate-400">
              {open
                ? <ChevronDown className="w-3.5 h-3.5 inline-block" />
                : <ChevronRight className="w-3.5 h-3.5 inline-block" />}
            </span>
          );
        },
      },
      {
        key: 'productNote',
        label: 'Product Note',
        width: '160px',
        render: (row: Record<string, unknown>) => {
          const note = String(row.productNote ?? '').trim();
          return note ? note : <span className="text-gray-300">—</span>;
        },
      },
      { key: 'productLabel', label: 'Product', width: '160px' },
      { key: 'totalQtyOrder', label: 'Total Qty Order', width: '110px', align: 'right' as const },
      { key: 'totalQtyJahit', label: 'Qty Jahit', width: '90px', align: 'right' as const },
      {
        key: 'totalBelumJahit',
        label: 'Total Belum Jahit',
        width: '120px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="font-semibold text-rose-600 tabular-nums">{String(row.totalBelumJahit)}</span>
        ),
      },
      {
        key: 'rate',
        label: 'Tarif Jahit + Obras',
        width: '130px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums text-gray-700">{formatRate(row.rate as SummaryRate)}</span>
        ),
      },
    ],
    [expandedNotes],
  );

  // Kolom rincian Work Order di dalam panel terbuka tab "Belum Jahit".
  const backlogDetailColumns = useMemo(
    () => [
      { key: 'workCode', label: 'Work Code', width: '150px' },
      { key: 'product', label: 'Product', width: '160px' },
      {
        key: 'warna',
        label: 'Warna',
        width: '110px',
        render: (row: Record<string, unknown>) => {
          const w = String(row.warna ?? '').trim();
          return w ? w : <span className="text-gray-300">—</span>;
        },
      },
      {
        key: 'size',
        label: 'Size',
        width: '80px',
        render: (row: Record<string, unknown>) => {
          const s = String(row.size ?? '').trim();
          return s ? s : <span className="text-gray-300">—</span>;
        },
      },
      {
        key: 'qtyOrder',
        label: 'Qty Order',
        width: '90px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => <span className="tabular-nums text-gray-700">{String(row.qtyOrder)}</span>,
      },
      {
        key: 'qtyJahit',
        label: 'Qty Jahit',
        width: '90px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => <span className="tabular-nums text-gray-700">{String(row.qtyJahit)}</span>,
      },
      {
        key: 'totalBelumJahit',
        label: 'Total Belum Jahit',
        width: '120px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="font-semibold text-rose-600 tabular-nums">{String(row.totalBelumJahit)}</span>
        ),
      },
      {
        key: 'rate',
        label: 'Tarif Jahit + Obras',
        width: '130px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums text-gray-700">{formatRateValue(row.rate as number | null)}</span>
        ),
      },
    ],
    [],
  );

  // Kolom ringkasan backlog di dalam dialog detail (5 teratas, baca-saja).
  const backlogSummaryColumns = useMemo(
    () => [
      {
        key: 'productNote',
        label: 'Product Note',
        width: '160px',
        render: (row: Record<string, unknown>) => {
          const note = String(row.productNote ?? '').trim();
          return note ? note : <span className="text-gray-300">—</span>;
        },
      },
      { key: 'productLabel', label: 'Product', width: '160px' },
      {
        key: 'totalBelumJahit',
        label: 'Total Belum Jahit',
        width: '120px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="font-semibold text-rose-600 tabular-nums">{String(row.totalBelumJahit)}</span>
        ),
      },
      {
        key: 'rate',
        label: 'Tarif Jahit + Obras',
        width: '130px',
        align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums text-gray-700">{formatRate(row.rate as SummaryRate)}</span>
        ),
      },
    ],
    [],
  );

  // Multi-select + toolbar (same pattern as Production Monitoring RAW DATA).
  const handleToggleRow = (id: number) => setSelectedRows(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // "Pilih semua" kini milik grid: ia men-toggle seluruh baris yang tampil dan
  // memutar selisihnya lewat `handleToggleRow`, jadi tidak ada checkbox header
  // manual di sini lagi.
  const handleImport = () => { if (!canManage) return; if (selectedRows.size === 0) { alert('Pilih minimal 1!'); return; } alert(`✅ ${selectedRows.size} target di-import`); setSelectedRows(new Set()); };
  const handleExport = () => {
    // Guard sebelum export: jangan pernah mengekspor baris di luar cakupan.
    if (!canViewTargets || !scope) return;
    if (scope.team !== true && !scopeName) return;
    const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = visibleColumns.map((c) => c.label);
    const lines = normalized.map((r) => visibleColumns.map((c) => {
      const v = r[c.key];
      return c.format === 'percent' && v != null && v !== '' ? `${v}%` : (v as string | number | null | undefined);
    }).map(esc).join(','));
    const csv = '﻿' + [header.map(esc).join(','), ...lines].join('\r\n'); // BOM for Excel UTF-8
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `target-jahit-${formatDateForFilename()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const handleBulkDelete = () => {
    if (!canDelete || selectedRows.size === 0 || deleteDialogOpen) return;
    setDeleteModule('target_jahit');
    setDeleteIds(scopedItems.filter((item) => selectedRows.has(Number(item.id))).map((item) => String(item.id)));
    setDeleteDialogOpen(true);
  };
  const handleDeleted = async (result: PermanentDeleteResult) => {
    if (deleteModule === 'target_jahit' && overlayId !== null && result.deletedIds.includes(String(overlayId))) setOverlayId(null);
    setSelectedRows(new Set());
    setDeleteDialogOpen(false);
    await refresh();
    setMessage(`${result.deletedIds.length} ${deleteModule === 'target_jahit_detail' ? 'rincian target' : 'target'} dihapus permanen.${result.cleanupPending > 0 || result.cleanupError ? ' Pembersihan media masih tertunda; periksa status pembersihan.' : ''}`);
  };

  if (inventoryDenied || access === 'none') {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p role="alert" className="text-sm text-destructive">Akses Target Jahit ditolak.</p>
      </main>
    );
  }
  if (scopeLoading) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p className="text-slate-400 text-sm">Memeriksa akses Bonus Target...</p>
      </main>
    );
  }
  if (scopeError) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p role="alert" className="text-sm text-destructive">Gagal memuat akses Bonus Target: {scopeError}</p>
      </main>
    );
  }
  if (!canViewTargets) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p role="alert" className="text-sm text-destructive">Akses Target Jahit ditolak.</p>
      </main>
    );
  }
  if (loading && tab !== 'belum-jahit') {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p className="text-slate-400 text-sm">Loading Target Jahit...</p>
      </main>
    );
  }

  // Baris yang dibuka di overlay detail. Dihitung sebelum render supaya dialog
  // hanya benar-benar terbuka bila barisnya ada — kalau tidak, `open` tetap
  // false dan tidak muncul dialog kosong tanpa judul.
  const overlayRow = overlayId != null ? enriched.find((r) => r.id === overlayId) ?? null : null;

  return (
    <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
      {canDelete && (
        <PermanentDeleteDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}
          module={deleteModule} ids={deleteIds} onDeleted={handleDeleted} />
      )}
      <div className="px-6 pt-3 pb-0">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight text-slate-900"><MobilePageTitle>Target Jahit</MobilePageTitle></h1>
          </div>
          <div className="flex items-center gap-2.5">
            <ActivityLogButton />
          </div>
        </div>
        {message && <div className="mb-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[12px] text-blue-700">{message}</div>}

        {/* Tabs — segmented control, pola Production Monitoring */}
        <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:px-2">
          <button
            onClick={() => setTab('target')}
            className={cn(
              'h-8 px-4 text-[12px] font-medium rounded-lg transition-colors',
              tab === 'target' ? 'bg-primary text-white shadow-md shadow-slate-300' : 'bg-white text-slate-600 border border-gray-200 hover:bg-slate-50 hover:text-blue-700',
            )}
          >
            Target
          </button>
          {teamScope && (
            <button
              onClick={() => setTab('belum-jahit')}
              className={cn(
                'h-8 px-4 text-[12px] font-medium rounded-lg transition-colors',
                tab === 'belum-jahit' ? 'bg-primary text-white shadow-md shadow-slate-300' : 'bg-white text-slate-600 border border-gray-200 hover:bg-slate-50 hover:text-blue-700',
              )}
            >
              Belum Jahit
            </button>
          )}
          <button
            onClick={() => setTab('bonus')}
            className={cn(
              'h-8 px-4 text-[12px] font-medium rounded-lg transition-colors',
              tab === 'bonus' ? 'bg-primary text-white shadow-md shadow-slate-300' : 'bg-white text-slate-600 border border-gray-200 hover:bg-slate-50 hover:text-blue-700',
            )}
          >
            Bonus Target
          </button>
        </div>
      </div>

      {/* Wrapper konten TIDAK overflow sendiri: tiap tab standalone memakai
          pola template final (TABLE_TEMPLATE_WRAPPER + DataTable fillHeight),
          jadi tidak ada dua overflow container bersarang yang bertabrakan —
          inilah yang membuat roda mouse macet sebelumnya (scroll vertikal
          di sini menumpuk di atas scroll internal DataTable). Tab Target
          memakai pola yang sama untuk tabel Monthly-nya. */}
      <div className={cn('flex flex-col flex-1 min-h-0 overflow-hidden pt-4 pb-5', TABLE_TEMPLATE_EDGE_PAD)}>
        {tab === 'target' && (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative w-full min-w-0 flex-1 sm:max-w-xs">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Cari target..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full h-8 pl-8 pr-3 text-[12px] border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                />
              </div>
              <FilterButton fields={visibleColumns.map((c) => ({ key: c.key, label: c.label })) as FieldOption[]} value={filters} onChange={setFilters} />
              <SortButton fields={visibleColumns.map((c) => ({ key: c.key, label: c.label })) as FieldOption[]} value={sorts} onChange={setSorts} />
              <ColumnSettingsButton fields={roleColumns.map((c) => ({ key: c.key, label: c.label }))} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
              <ExportButton onClick={handleExport} />
              {canManage && <button onClick={handleImport} className={cn('h-8 px-2.5 text-[11px] rounded-lg flex items-center gap-1.5 font-medium transition-colors', selectedRows.size > 0 ? 'bg-primary text-white hover:bg-primary/90' : 'border border-gray-200 text-slate-400')}>📥 Import ({selectedRows.size})</button>}
              {canDelete && selectedRows.size > 0 && (
                <Button onClick={handleBulkDelete} variant="destructive" size="sm">
                  <Trash2 className="w-3 h-3" /> Delete ({selectedRows.size})
                </Button>
              )}
              <span className="text-[11px] text-slate-400 ml-auto">{normalized.length} target jahit</span>
            </div>

            <div className={TABLE_TEMPLATE_WRAPPER}>
              <DataTable
                variant="plain"
                fillHeight
                fillTemplate
                columns={targetColumns}
                data={pagination.pageRows as unknown as Record<string, unknown>[]}
                selectedRows={selectedRows}
                onToggleRow={handleToggleRow}
                onRowClick={(row) => {
                  setDetailPage(1);
                  setOverlayId(Number(row.id));
                }}
                hiddenColumns={hiddenCols}
                frozenColumns={frozenCols}
                headerFrozen={headerFrozen}
                totalCount={normalized.length}
                page={pagination.page}
                pageSize={pagination.pageSize}
                onPageChange={pagination.setPage}
                onPageSizeChange={pagination.onPageSizeChange}
                emptyMessage={
                  <div className="py-10 text-center text-[13px] text-gray-400">
                    {enriched.length === 0 ? 'Belum ada target jahit' : 'Tidak ada hasil yang cocok dengan filter'}
                  </div>
                }
              />
            </div>

          </>
        )}

        {teamScope && tab === 'belum-jahit' && (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative w-full min-w-0 flex-1 sm:max-w-xs">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Cari product note, work code, warna, size..."
                  value={backlogSearch}
                  onChange={(e) => setBacklogSearch(e.target.value)}
                  className="w-full h-8 pl-8 pr-3 text-[12px] border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                />
              </div>
              <span className="text-[11px] text-slate-400 ml-auto">{visibleBacklogGroups.length} product note belum jahit</span>
            </div>

            {rateError && (
              <div className="mb-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[12px] text-amber-700">
                Tarif Jahit + Obras belum dapat dimuat. Daftar backlog tetap ditampilkan dengan tarif “—”.
              </div>
            )}

            {backlogError ? (
              <div className="py-10 text-center">
                <p className="text-[13px] text-rose-600 mb-3">Gagal memuat data Work Order: {backlogError}</p>
              </div>
            ) : backlogGroups.length === 0 ? (
              <p className="text-slate-400 text-sm">Semua Work Order sudah selesai dijahit.</p>
            ) : visibleBacklogGroups.length === 0 ? (
              <p className="text-slate-400 text-sm">Tidak ada hasil yang cocok dengan pencarian.</p>
            ) : (
              <div className={TABLE_TEMPLATE_WRAPPER}>
                <DataTable
                  variant="plain"
                fillHeight
                fillTemplate
                  columns={backlogColumns}
                  data={backlogPagination.pageRows as unknown as Record<string, unknown>[]}
                  onRowClick={(row) => {
                    const key = String(row.key);
                    setExpandedNotes(prev => {
                      const n = new Set(prev);
                      if (n.has(key)) n.delete(key); else n.add(key);
                      return n;
                    });
                  }}
                  isRowExpanded={(row) => expandedNotes.has(String(row.key))}
                  totalCount={backlogRows.length}
                  page={backlogPagination.page}
                  pageSize={backlogPagination.pageSize}
                  onPageChange={backlogPagination.setPage}
                  onPageSizeChange={backlogPagination.onPageSizeChange}
                  expandedRow={(row) => {
                    const g = backlogRows.find((x) => x.key === String(row.key));
                    if (!g) return null;
                    return (
                      <DataTable
                        variant="plain"
                        fillTemplate
                        columns={backlogDetailColumns}
                        data={g.workOrders as unknown as Record<string, unknown>[]}
                      />
                    );
                  }}
                  emptyMessage={
                    <div className="py-10 text-center text-[13px] text-gray-400">
                      Tidak ada hasil yang cocok dengan pencarian.
                    </div>
                  }
                />
              </div>
            )}
          </>
        )}

        {tab === 'bonus' && (
          <div className="min-h-0 flex-1 overflow-y-auto pb-3" aria-label="Bonus Target">
            <BonusTargetPanel entries={bonusEntries} payments={bonusPayments} />
          </div>
        )}
      </div>

      {/* ===== Full-screen detail overlay (pola Kanban card detail) ===== */}
      <Dialog
        open={overlayRow !== null}
        onOpenChange={(open) => { if (!open) setOverlayId(null); }}
      >
        {/* `sm:max-w-none` wajib: DialogContent bawaan shadcn memasang
            `sm:max-w-lg` (512px), yang di CSS hasil build justru muncul
            SETELAH `max-w-none` — jadi tanpa awalan `sm:` lebarnya akan tetap
            terjepit 512px di layar ≥640px. */}
        <DialogContent className="flex h-[min(86vh,900px)] w-[min(960px,96vw)] max-w-none flex-col gap-0 p-0 sm:max-w-none">
        {(() => {
        const src = overlayRow;
        if (!src) return null;
        const myDetails = scopedDetails.filter((d) => d.targetJahitId === src.id);
        // `bulan_tahun` DB = teks bulan Inggris ('November 2026'); lib sewing
        // (dan `monthlyMoney` settlement YYYY-MM di bawah) bekerja dengan kunci
        // 'YYYY-MM'. Normalisasi SEKALI di sini via `monthKey` — jangan bandingkan
        // teks mentah dengan kunci di titik mana pun di halaman ini.
        const srcMonthKey = monthKey(src.bulan_tahun);
        const enrichedD = enrichDetails(myDetails, sewing, src.nama, srcMonthKey, workOrderDesign);
        const monthlyMoney = canSeeDebt ? settlements.find(p=>p.nama===src.nama)?.months.find(m=>monthKey(m.month)===srcMonthKey) : undefined;
        const designBenefits = myDetails.map(detail => {
          const entries = monthlyMoney?.entries.filter(e => e.productNote===detail.productNote && e.product===detail.product && (e.warna??'')===(detail.warna??'')) ?? [];
          return {extraProduction:entries.reduce((sum,e)=>sum+e.extra,0),benefitRate:entries.length===1?entries[0].rate??0:0,benefitAmount:entries.reduce((sum,e)=>sum+(e.benefit??0),0)};
        });
        const totalBenefit = monthlyMoney?.benefit ?? 0;
        // The grid reads the realized qty and value from the enriched row, so
        // both are merged onto the raw detail row here — the cell renderers
        // stay free of index lookups into a parallel array.
        const detailGridRows = myDetails.map((d, di) => ({
          ...d,
          qtyRealisasi: enrichedD[di]?.qtyRealisasi ?? 0,
          nilai: enrichedD[di]?.nilai ?? 0,
          extraProduction: designBenefits[di]?.extraProduction ?? 0,
          benefitRate: designBenefits[di]?.benefitRate ?? 0,
          benefitAmount: designBenefits[di]?.benefitAmount ?? 0,
        }));
        const progressPct = src.progressMonthly * 100;
        // Sisa Uang bersifat bulanan dan hanya untuk owner/finance (role gating
        // dilakukan di render, bukan sekadar disembunyikan).
        const remainingMoney = canSeeDebt
          ? calculateMonthlyRemainingMoney(src.target_cost_posisi, src.realisasiCostPosisi)
          : null;
        return (
          <>
              {/* pr-12 memberi ruang bagi tombol tutup bawaan DialogContent. */}
              <DialogHeader className="shrink-0 border-b border-gray-100 px-6 py-4 pr-12">
                <DialogTitle className="flex items-center gap-3">
                  <span className="truncate text-[15px] font-bold text-slate-900">{src.nama}</span>
                  <span className="text-[12px] font-normal text-slate-400">{formatMonthYearFromYm(src.bulan_tahun)}</span>
                  {src.posisi && <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap bg-slate-100 text-slate-600">{src.posisi}</span>}
                </DialogTitle>
              </DialogHeader>

              {/* min-h-0 perlu agar badan benar-benar menyusut dan scroll,
                  bukan mendorong tinggi dialog melebihi batasnya. */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                {/* Stat cards */}
                <div className={cn('grid gap-3 mb-5', canSeeDebt
                  ? 'grid-cols-2 md:grid-cols-3 lg:grid-cols-5'
                  : 'grid-cols-2 md:grid-cols-4')}>
                  <div className="rounded-xl border border-gray-200 p-3">
                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Target Bulanan</p>
                    <p className="text-[15px] font-semibold text-slate-800 mt-0.5 tabular-nums">{src.target_monthly} pcs</p>
                  </div>
                  <div className="rounded-xl border border-gray-200 p-3">
                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Realisasi</p>
                    <p className="text-[15px] font-semibold text-slate-800 mt-0.5 tabular-nums">{src.realisasiMonthly} pcs</p>
                  </div>
                  <div className="rounded-xl border border-gray-200 p-3">
                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Sisa Target</p>
                    <p className="text-[15px] font-semibold text-slate-800 mt-0.5 tabular-nums">{src.sisaTargetMonthly} pcs</p>
                  </div>
                  <div className="rounded-xl border border-gray-200 p-3">
                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Status</p>
                    <p className="mt-0.5">
                      <span className={cn('inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap', src.statusFinal === 'Tercapai' ? 'bg-emerald-100 text-emerald-700' : src.statusFinal === 'Tidak Tercapai' ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700')}>{src.statusFinal}</span>
                    </p>
                  </div>
                  {remainingMoney != null && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                      <p className="text-[10px] text-amber-700 font-semibold uppercase tracking-wider">Sisa Uang yang Harus Dikejar</p>
                      <p className="text-[15px] font-semibold text-amber-800 mt-0.5 tabular-nums">{formatCurrency(remainingMoney)}</p>
                    </div>
                  )}
                </div>

                {/* Progress bar */}
                <div className="mb-6">
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[12px] font-bold text-slate-700">Progress Bulanan</p>
                    <p className="text-[12px] font-semibold text-slate-600 tabular-nums">{progressPct.toFixed(1)}%</p>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div className={cn('h-full rounded-full transition-all', progressPct >= 100 ? 'bg-emerald-500' : 'bg-slate-400')} style={{ width: `${Math.min(progressPct, 100)}%` }} />
                  </div>
                </div>

                {/* Per-design realization */}
                <h3 className="text-[12px] font-bold text-slate-700 mb-2">Rincian Realisasi per Desain</h3>
                <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                  {myDetails.length === 0 ? (
                    <p className="text-[13px] text-slate-400 py-8 text-center">Tidak ada rincian desain untuk bulan ini.</p>
                  ) : (
                    <DataTable
                      variant="plain"
                      fillTemplate
                      columns={[
                        {
                          key: 'productNote',
                          label: 'Product Note',
                          width: '150px',
                          render: (row: Record<string, unknown>) => {
                            const note = String(row.productNote ?? '').trim();
                            return note ? note : <span className="text-gray-300">—</span>;
                          },
                        },
                        { key: 'product', label: 'Product', width: '150px' },
                        {
                          key: 'warna',
                          label: 'Warna',
                          width: '110px',
                          render: (row: Record<string, unknown>) => {
                            const w = String(row.warna ?? '').trim();
                            return w ? w : <span className="text-gray-300">—</span>;
                          },
                        },
                        {
                          key: 'qtyTarget',
                          label: 'Qty Target',
                          width: '90px',
                          align: 'right' as const,
                          render: (row: Record<string, unknown>) => <span className="tabular-nums text-gray-700">{String(row.qtyTarget)}</span>,
                        },
                        {
                          key: 'qtyRealisasi',
                          label: 'Qty Realisasi',
                          width: '110px',
                          align: 'right' as const,
                          render: (row: Record<string, unknown>) => <span className="tabular-nums text-gray-700">{String(row.qtyRealisasi)}</span>,
                        },
                        {
                          key: 'progress',
                          label: 'Progress',
                          width: '90px',
                          align: 'center' as const,
                          render: (row: Record<string, unknown>) => {
                            const qty = Number(row.qtyRealisasi) || 0;
                            const target = Number(row.qtyTarget) || 0;
                            const pct = target > 0 ? (qty / target) * 100 : 0;
                            // Token soft bersama supaya badge di sini sama
                            // bentuknya dengan badge tabel lain (pill solid
                            // lama punya tinggi dan padding berbeda).
                            const tone = pct >= 100 ? 'emerald' : qty > 0 ? 'blue' : 'slate';
                            return <span className={softBadgeClass(tone)}>{pct.toFixed(0)}%</span>;
                          },
                        },
                        ...(canSeeDebt ? [
                          {
                            key: 'hargaJahitObras',
                            label: 'Harga Jahit+Obras',
                            width: '130px',
                            align: 'right' as const,
                            render: (row: Record<string, unknown>) => (
                              <span className="tabular-nums text-gray-700">
                                {formatCurrency(Number(row.hargaJahit) + Number(row.hargaObras))}
                              </span>
                            ),
                          },
                          {
                            key: 'nilai',
                            label: 'Nilai Realisasi',
                            width: '130px',
                            align: 'right' as const,
                            render: (row: Record<string, unknown>) => (
                              <span className="tabular-nums text-gray-700">{formatCurrency(Number(row.nilai))}</span>
                            ),
                          },
                          // Benefit per desain. Tarifnya sengaja di sini, bukan di
                          // tabel utama: tiap kode produksi punya tarif sendiri,
                          // jadi satu kolom di tabel utama tidak bisa mewakilinya.
                          {
                            key: 'extraProduction',
                            label: 'Extra Production',
                            width: '120px',
                            align: 'right' as const,
                            render: (row: Record<string, unknown>) => {
                              const extra = Number(row.extraProduction) || 0;
                              return extra > 0
                                ? <span className="font-semibold text-emerald-600 tabular-nums">+{extra}</span>
                                : <span className="text-gray-300">—</span>;
                            },
                          },
                          {
                            key: 'benefitRate',
                            label: 'Benefit Rate /Pcs',
                            width: '130px',
                            align: 'right' as const,
                            render: (row: Record<string, unknown>) => (
                              <span className="tabular-nums text-gray-700">{formatCurrency(Number(row.benefitRate))}</span>
                            ),
                          },
                          {
                            key: 'benefitAmount',
                            label: 'Benefit',
                            width: '120px',
                            align: 'right' as const,
                            render: (row: Record<string, unknown>) => {
                              const amount = Number(row.benefitAmount) || 0;
                              return amount > 0
                                ? <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(amount)}</span>
                                : <span className="text-gray-300">—</span>;
                            },
                          },
                        ] : []),
                      ]}
                      data={paginate(detailGridRows, detailPage, detailPageSize) as unknown as Record<string, unknown>[]}
                      totalCount={detailGridRows.length}
                      page={clampPage(detailPage, detailGridRows.length, detailPageSize)}
                      pageSize={detailPageSize}
                      onPageChange={setDetailPage}
                      onPageSizeChange={(size) => { setDetailPageSize(size); setDetailPage(1); }}
                      rowActions={canDelete ? (row) => (
                        <Button variant="destructive" size="sm" disabled={deleteDialogOpen}
                          onClick={() => {
                            if (deleteDialogOpen) return;
                            setDeleteModule('target_jahit_detail');
                            setDeleteIds([String(row.id)]);
                            // Open only the confirmation dialog, not two modal layers.
                            setOverlayId(null);
                            setDeleteDialogOpen(true);
                          }}>
                          Hapus rincian
                        </Button>
                      ) : undefined}
                      footer={canSeeDebt && myDetails.length > 0 ? (
                        <tr className="border-t-2 border-[#D1D5DB] bg-[#F9FAFB]">
                          <td className={cn(T_TD, 'text-[12px] font-semibold text-[#4B5563]')} colSpan={10}>
                            Total Benefit
                          </td>
                          <td className={cn(T_TD, 'text-right text-[12px] font-semibold tabular-nums text-gray-900')}>
                            {formatCurrency(totalBenefit)}
                          </td>
                        </tr>
                      ) : undefined}
                    />
                  )}
                </div>

                {/* Ringkasan backlog global — baca-saja, dibatasi 5 teratas.
                    Hanya untuk cakupan tim; staf non-tim tidak memuat backlog
                    global karena data jahit karyawan lain tidak diambil. */}
                {teamScope && (
                  <>
                    <h3 className="text-[12px] font-bold text-slate-700 mt-6 mb-2">Product Note Belum Jahit</h3>
                    {backlogGroups.length === 0 ? (
                      <p className="text-[13px] text-slate-400 py-6 text-center border border-gray-200 rounded-lg">Semua Work Order sudah selesai dijahit.</p>
                    ) : (
                      <>
                        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                          <DataTable
                            variant="plain"
                            fillTemplate
                            columns={backlogSummaryColumns}
                            data={backlogGroups.slice(0, 5) as unknown as Record<string, unknown>[]}
                          />
                        </div>
                        <Button
                          variant="outline"
                          onClick={() => { setOverlayId(null); setTab('belum-jahit'); }}
                          className="mt-3 h-8 border-slate-200 bg-slate-50 px-3 text-[12px] font-medium text-blue-700 hover:bg-slate-100"
                        >
                          Lihat Semua Belum Jahit
                        </Button>
                      </>
                    )}
                  </>
                )}
              </div>
          </>
        );
      })()}
        </DialogContent>
      </Dialog>
    </main>
  );
}

export default TargetJahitPage;