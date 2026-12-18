import { lazy, Suspense, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { KanbanPagination } from '@/components/KanbanPagination';
import { AppDatePicker } from '@/components/AppDatePicker';
import { PreparationPanel } from '@/components/Production/PreparationPanel';
import { CuttingEvidenceDialog, type CuttingEvidence } from '@/components/Production/CuttingEvidenceDialog';
import * as preparationSvc from '@/services/productionPreparation';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';
import {
  Search,
  Plus,
  Trash2,
  Table2,
  Kanban,
  MoreHorizontal,
  Pencil,
  MessageCircleMore,
  Loader2,
} from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import type { PermanentDeletionModule } from '@/types/permanentDeletion';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LogEntryDialog } from '@/components/Modals/LogEntryDialog';

import { cn } from '@/lib/utils'
import { BrandBadge } from '@/components/BrandBadge';
import { EDIT_ANY_STAGE } from '@/lib/stageEditing';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/dateFormat';
import { OrderEntryDialog, type OrderDialogMode } from '@/components/OrderEntry/OrderEntryDialog';
import { CreateOrderDetail } from '@/components/Production/CreateOrderDetail';
import * as productionOrderSvc from '@/services/productionOrders';
import { startSavedProductionOrder } from '@/lib/startSavedProductionOrder';
import type { OrderEntryOverview } from '@/types/pipeline';
import * as workOrderSvc from '@/services/workOrders';
import * as cuttingRecordSvc from '@/services/cuttingRecords';
import * as sewingRecordSvc from '@/services/sewingRecords';
import * as finishingRecordSvc from '@/services/finishingRecords';
import * as kancingRecordSvc from '@/services/kancingRecords';
import * as targetJahitSvc from '@/services/targetJahit';
import * as daftarLiburSvc from '@/services/daftarLibur';
import type { LogTarget } from '@/lib/logDashboard';
import { fetchAll as fetchAllKaryawan, activePenjahitNames } from '@/services/registerPenjahit';
import type { WorkOrder, SewingRecord, CuttingRecord, FinishingRecord, KancingRecord, ProductionStatus, VariasiStatus } from '@/types/pipeline';
import { productionStatusLabel } from '@/types/pipeline';
import { deriveStatus, monitoringProductionStatus, deriveVariasiStatuses, variasiStatusText, posUpdateLabel, NEED_UP_POS_LABEL } from '@/lib/productionStatus';
import { VariasiStatusBadge } from '@/components/Production/VariasiStatusBadge';
import { ProductionDesignImage, type ProductionDesign } from '@/components/Production/ProductionDesignImage';
import { productionDesign } from '@/lib/productionDesign';
import { buildKanbanGroups, type KanbanGroup } from '@/lib/kanban';
import { matchesPoJump } from '@/lib/poJump';
import { PoFilterBanner } from '@/components/Table/PoFilterBanner';
import type { PoJump } from '@/types';
import {
  LAPORAN_KIND_BY_TAB,
  buildKodeList,
  buildLogRows,
  scopedLaporanRows,
  sumLogQty,
  type LogTab,
} from '@/lib/logDashboard';
import { PillTabs, type PillTabItem } from '@/components/Production/PillTabs';
import { StatusBadge } from '@/components/Production/StatusBadge';
import { KodeProduksiList } from '@/components/Production/KodeProduksiList';
import { LogTable } from '@/components/Production/LogTable';
import { LogDashboardPanel } from '@/components/Production/LogDashboardPanel';
import { LifecycleStepper } from '@/components/Production/LifecycleStepper';
import { CostingPanel } from '@/components/Production/CostingPanel';
import { ReceiveSummary } from '@/components/Production/ReceivePanel';
import { productionLifecycleSteps, resolveProductionLifecycleStage, type ProductionLifecycleStage } from '@/lib/productionLifecycle';
import {
  productionBoardStageForGroup,
  canAdvanceProductionToCosting,
  canApproveProductionCosting,
  canApproveProductionReceipt,
  productionAdvanceErrorMessage,
  PRODUCTION_LIFECYCLE_WRITE_ROLES,
} from '@/lib/productionBoardLifecycle';
import { KanbanCardDetail } from '@/components/Production/KanbanCardDetail';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import {
  EMPTY_FILTERS,
  PIC_LABEL,
  applyLaporanFilters,
  type LaporanKind,
  type LaporanRow,
  type LaporanFilters,
} from '@/lib/laporanCompute';
import { canEditProductionLog, canPermanentlyDelete, PRODUCTION_LOG_EDIT_HINT } from '@/lib/permissions';
import { T_WRAP, T_SUB_LABEL, T_ROW_BTN, T_CODE, PO_LIST_COLUMN_WIDTHS as PO_W, BOM_TABLE_EMBEDDED } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter } from '@/components/Table/PageFooter';
import { clampPage, paginate } from '@/lib/pagination';
import { FilterButton, SortButton } from '@/components/Table/TableTools';
import { ColumnSettingsButton, type ColumnOption } from '@/components/Table/ColumnSettings';
import { useColumnSettings } from '@/lib/columnSettings';
import { applyFilters, applySorts, type FieldOption, type FilterRule, type SortRule } from '@/lib/tableQuery';

// Tabel log kini punya kontrol pagination di bawahnya, jadi tingginya dikurangi
// agar tabel + kontrol itu masih muat di satu layar. (Dipakai LogTable.)

// Tab: Raw Data dan Kanban digabung menjadi satu tab ALL (default Kanban,
// dengan toggle ke List), sedangkan tiga tab log punya panel dashboard.
type TabType = 'all' | 'cutting' | 'sewing' | 'finishing' | 'kancing';
import { isQrLabelAdmin, showQrLabelAdmin } from '@/services/qrLabelAdmin';

const QrCuttingAdmin = lazy(() => import('@/components/Production/QrCuttingAdmin'));
const QrCuttingLabels = import.meta.env.DEV ? lazy(() => import('@/components/Production/QrProductionDemo').then(module => ({ default: module.QrCuttingLabels }))) : null;
const QrScanOutput = import.meta.env.DEV ? lazy(() => import('@/components/Production/QrProductionDemo').then(module => ({ default: module.QrScanOutput }))) : null;

// Tab yang punya panel dua-kolom (daftar kode produksi + dashboard).
const LOG_TABS: LogTab[] = ['sewing', 'kancing', 'finishing'];

function isLogTab(tab: TabType): tab is LogTab {
  return (LOG_TABS as TabType[]).includes(tab);
}

// Pilihan tampilan untuk tab ALL. Diingat selama sesi (state React), bukan
// localStorage — keputusan user.
type AllView = 'board' | 'list';

// Shared data-table design system — see src/lib/tableStyles.ts
// (zebra rows, sticky header, horizontal-only borders, formal typography).

// ===== Status Badge =====
// Dipindah ke '@/components/Production/StatusBadge' supaya panel kiri Kode
// Produksi bisa memakainya tanpa mengimpor halaman ini.

// ===== KanbanCard (per Kode Produksi Konveksi) =====
// KanbanGroup & aturan status kartunya tinggal di '@/lib/kanban' supaya bisa
// diuji tanpa merender halaman ini.

const BOARD_DOTS: Record<ProductionLifecycleStage, string> = {
  REQUEST: 'bg-slate-400', COSTING: 'bg-sky-500', RECEIVE: 'bg-teal-500',
  PREPARE: 'bg-amber-500', CUTTING: 'bg-violet-500', PROGRESS: 'bg-blue-500', COMPLETED: 'bg-emerald-500',
};

function BoardCardContent({ group, draft, sample }: { group: KanbanGroup; sample?: ProductionDesign; draft?: OrderEntryOverview }) {
  // The first (newest) variation supplies recorded creation metadata, not an assignee.
  const source = draft ?? group.workOrders[0];
  const author = source?.createdBy;
  // Tipografi teks di dalam kartu mengikuti tabel Pancake (12px, teks utama);
  // tata letak kartu sendiri tidak diubah.
  const CARD_TEXT = 'text-[12px] leading-[18px] text-foreground';
  return <>
    <ProductionDesignImage sample={sample} alt={group.product} className="mb-3 h-40 w-full rounded-lg object-cover">
      {group.photoUrl && <img src={group.photoUrl} alt={group.product} className="mb-3 h-40 w-full rounded-lg object-cover" />}
    </ProductionDesignImage>
    <div className="flex items-start justify-between gap-3">
      <span className={cn(CARD_TEXT, 'min-w-0 font-semibold break-words')}>{group.product || '—'}</span>
      <BrandBadge brand={group.brand} className="max-w-[40%] self-start text-[12px]" />
    </div>
    <div className={cn(T_CODE, CARD_TEXT, 'mt-1.5 space-y-0.5')}>
      <div className="truncate" title={`Kode Produksi Konveksi: ${group.productNote}`}>{group.productNote}</div>
      {group.clientProductionCode && <div className="truncate" title={`Kode Produksi Client: ${group.clientProductionCode}`}>{group.clientProductionCode}</div>}
    </div>
    <div className="my-3 grid grid-cols-2 gap-3">
      <div><div className={cn(CARD_TEXT, 'font-medium')}>Qty planning</div>
        <div className={cn(CARD_TEXT, 'mt-1 font-semibold tabular-nums')}>{group.totalQty > 0 ? <>{group.totalQty.toLocaleString('id-ID')} <span className="font-medium">PCS</span></> : '—'}</div>
      </div>
      <div><div className={cn(CARD_TEXT, 'font-medium')}>Variasi</div>
        <div className={cn(CARD_TEXT, 'mt-1 font-semibold tabular-nums')}>{draft ? draft.variationCount : group.workOrders.length} <span className="font-medium">variasi</span></div>
      </div>
    </div>
    {draft && <Badge variant="secondary" className="mb-3 max-w-full rounded-md px-2 py-1 text-[12px] font-medium leading-[18px] whitespace-normal">Draft · {draft.legacyNeedsReview ? 'Periksa variasi' : 'Belum masuk produksi'}</Badge>}
    <div className={cn(CARD_TEXT, 'flex items-center justify-between gap-2 border-t border-border/60 pt-2.5')}>
      <span className="shrink-0" title="Tanggal dibuat">{source?.createdAt ? formatDate(source.createdAt) : '—'}</span>
      {author && <span className="flex min-w-0 items-center gap-1.5" title={`Dibuat oleh ${author}`}>
        <Avatar className="h-5 w-5 shrink-0"><AvatarFallback className="bg-muted text-[8px]">{author.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</AvatarFallback></Avatar>
        <span className="truncate">{author}</span>
      </span>}
    </div>
  </>;
}

function KanbanCard({ group, sample, onOpen }: { group: KanbanGroup; sample?: ProductionDesign; onOpen: (g: KanbanGroup) => void }) {
  return <Card role="button" tabIndex={0}
    aria-label={`Buka ${group.product} · ${group.productNote}`}
    onClick={(event) => { event.stopPropagation(); event.preventDefault(); onOpen(group); }}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(group); } }}
    className="w-full cursor-pointer rounded-xl border-border bg-card p-3 shadow-none transition-colors hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <BoardCardContent group={group} sample={sample} />
  </Card>;
}

// ===== KanbanColumn =====
const LANE_PAGE_SIZE = 10;

function KanbanColumn({ status, label, groups, drafts, preparations, onOpen, children }: {
  preparations: Record<string, preparationSvc.ProductionPreparation>;
  status: ProductionLifecycleStage;
  label: string;
  groups: KanbanGroup[];
  drafts: OrderEntryOverview[];
  onOpen: (g: KanbanGroup) => void;
  children?: React.ReactNode;
}) {
  const [requestedPage, setPage] = useState(1);
  const total = groups.length + drafts.length;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / LANE_PAGE_SIZE)));
  if (page !== requestedPage) setPage(page);

  // The first variation is the newest and supplies the card's displayed date.
  const cards = [
    ...groups.map(group => {
      const wo = group.workOrders[0];
      return { group, time: Date.parse(wo?.createdAt || wo?.pulledAt || '') || 0 };
    }),
    ...drafts.map(order => ({ order, time: Date.parse(order.createdAt || order.pulledAt || '') || 0 })),
  ].sort((a, b) => b.time - a.time);
  const start = (page - 1) * LANE_PAGE_SIZE;

  return <section aria-label={`${label} orders`} className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-border/70 bg-muted/45 p-2.5">
    <div className="flex items-center gap-2 px-1 pb-3 pt-1">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', BOARD_DOTS[status])} />
      <h2 className="text-[12px] font-semibold text-foreground">{label}</h2>
      <span className="ml-auto text-[12px] font-medium tabular-nums text-muted-foreground">{total}</span>
    </div>
    <div key={page} className="min-h-0 flex-1 space-y-2 overflow-y-auto">
      {children}
      {total === 0 ? <div className="py-8 text-center text-[12px] text-muted-foreground">No work orders</div> : cards.slice(start, start + LANE_PAGE_SIZE).map(card => {
        if ('group' in card) return <KanbanCard key={card.group.productNote} group={card.group} sample={productionDesign(card.group, preparations)} onOpen={onOpen} />;
        const { order } = card;
        const group: KanbanGroup = { productNote: order.productionCode, sourceOrderId: order.id, clientProductionCode: order.clientProductionCode, product: order.product, brand: order.brand, totalQty: order.totalQuantity, status: 'NEW', workOrders: [], photoUrl: order.productPhotoUrl ?? null };
        return <Button key={`draft:${order.id}`} variant="outline" className="block h-auto w-full whitespace-normal rounded-xl border-border bg-card p-3 text-left shadow-none hover:border-slate-400 hover:bg-card" onClick={() => onOpen(group)}>
          <BoardCardContent group={group} draft={order} sample={productionDesign(group, preparations)} />
        </Button>;
      })}
    </div>
    <KanbanPagination lane={label} page={page} total={total} onPageChange={setPage} />
  </section>;
}


// ===== Filter & Sort (RAW master table) =====
// Urutan HARUS sama dengan urutan <th> di tabel — dipakai juga sebagai urutan
// dropdown Filter/Sort/Atur kolom.
// `key` adalah kunci kolom yang tersimpan di preferensi "atur kolom" user, jadi
// jangan diubah walau labelnya berganti: mengubahnya akan mengembalikan kolom
// yang sudah disembunyikan user.
//
// Tingkat modul, bukan di dalam komponen: isinya murni literal, dan array yang
// dibuat ulang tiap render akan membatalkan memo `rawColumnKeys` di bawah.
const RAW_FIELDS: FieldOption[] = [
  // Status level-2 dipindah ke kolom PERTAMA atas permintaan user
  // ("kolom status itu dipindahin ke paling kiri/kolom pertama di tabel ini").
  // RAW_FIELDS sekaligus menjadi urutan dropdown Filter/Sort/Atur kolom, jadi
  // Status ikut pindah ke depan di ketiganya — satu urutan untuk satu tabel.
  { key: 'derivedStatus', label: 'Status' },
  { key: 'productNote', label: 'Kode Produksi Konveksi' },
  { key: 'clientProductionCode', label: 'Kode Produksi Client' },
  { key: 'createdAt', label: 'Date Created' },
  { key: 'brand', label: 'Client' },
  { key: 'product', label: 'Product' },
  { key: 'productId', label: 'Product ID' },
  { key: 'variationId', label: 'Variation ID' },
  { key: 'warna', label: 'Warna' },
  { key: 'size', label: 'Size' },
  { key: 'cuttingTotal', label: 'Cutting' },
  { key: 'sewingTotal', label: 'Jahit' },
  { key: 'kancingTotal', label: 'Kancing' },
  { key: 'finishingTotal', label: 'Finishing' },
  { key: 'sisa', label: 'Sisa Cutting' },
  // Judul "Qty Diterima Client" (dulu "Qty", lalu sempat "Qty Order") —
  // permintaan user (verbatim): "Kolom QTY atau quantity itu jadi stok
  // diterima klien … soalnya ini tuh lebih kayak kuantitas yang udah diupload
  // ke sistem POS klien."
  //
  // Posisinya di ujung kanan blok produksi, tepat setelah "Sisa Cutting" —
  // permintaan user: "pindahkan ke samping kanan Sisa Cutting". Karena
  // RAW_FIELDS juga menjadi urutan dropdown Filter/Sort/Atur kolom, kolom ini
  // ikut pindah di ketiganya (memang itu yang diinginkan: satu urutan untuk
  // satu tabel). `key` sengaja TIDAK diubah, lihat catatan di atas.
  //
  // Sumber angkanya `work_orders.quantity`. Sejak input qty manual dihapus
  // dari Order Entry (permintaan user: "kOlOm quantity harusnya dihapus aja"),
  // kolom ini bernilai **0 untuk setiap order baru** sampai sinkronisasi
  // Pancake POS mengisinya — jadi 0 di sini berarti "belum diterima dari
  // client", bukan "nol pcs". Selnya menampilkan tanda pisah untuk 0, bukan
  // angka 0, supaya tidak terbaca sebagai order kosong.
  //
  // Kolom POS tersendiri belum ada di database (diverifikasi lewat Supabase
  // MCP: `work_orders` cuma punya satu kolom `quantity`, tidak ada
  // `qty_pos`/`synced_qty`/`stok`), jadi sinkronisasi nanti menimpa kolom ini
  // alih-alih menambah kolom baru.
  { key: 'quantity', label: 'Qty Diterima Client' },
  // Kolom turunan dari permintaan user: status level-1 per variasi.
  // Nilainya diambil dari field teks di `flatRows` (bukan dari
  // `variasiStatuses` mentah) supaya Filter & Sort bekerja pada string yang
  // sama dengan yang dilihat user.
  { key: 'variasiStatusLabel', label: 'Status Variasi' },
  // Kolom "Need Up POS" DIHAPUS dari daftar tampilan atas permintaan user
  // ("kolom need up pos hapus aja"). Nilai `upPosLabel` tetap dihitung di
  // `flatRows` karena masih dipakai export/Filter lama yang tersimpan; ia hanya
  // tidak lagi menjadi kolom tabel maupun pilihan Filter/Sort/Atur kolom.
  { key: 'createdBy', label: 'Created By' },
];
// Kolom Foto ikut daftar "atur kolom" tetapi tidak ikut Filter/Sort: ia
// berisi <img>, bukan nilai yang bisa dibandingkan. Posisinya disisipkan
// setelah Client — ditentukan dari kunci `brand`, bukan dari indeks angka,
// supaya menyisipkan/menggeser field lain di RAW_FIELDS tidak memindahkannya.
const RAW_COLUMNS: ColumnOption[] = (() => {
  const afterClient = RAW_FIELDS.findIndex((field) => field.key === 'brand') + 1;
  return [
    ...RAW_FIELDS.slice(0, afterClient),
    { key: 'photo', label: 'Foto' },
    ...RAW_FIELDS.slice(afterClient),
  ];
})();

// ===== Main Page =====
export default function ProductionMonitoring({ poJump, onClearPoJump, onOpenSewingEntry, onOpenFinishingEntry, onOpenKancingEntry, onOpenReceiveBarang, qrDemo = false }: { poJump?: PoJump | null; onClearPoJump?: () => void; onOpenSewingEntry?: () => void; onOpenFinishingEntry?: () => void; onOpenKancingEntry?: () => void; onOpenReceiveBarang?: (orderId: string) => void; qrDemo?: boolean }) {
  const [activeTab, setActiveTab] = useState<TabType>('all');
  // Tampilan tab ALL: Kanban (default) atau List. Diingat selama sesi.
  const [allView, setAllView] = useState<AllView>('board');
  // Kode produksi yang dipilih di panel kiri tab log; null = seluruh kode.
  // Dipisah per tab agar pilihan di Sewing tidak terbawa ke Finishing —
  // kode yang ada di satu log belum tentu punya catatan di log lain.
  const [selectedKode, setSelectedKode] = useState<Record<string, string | null>>({});
  // Filter slicer panel log, juga dipisah per tab.
  //
  // Diangkat ke halaman (bukan state di dalam LogDashboardPanel) supaya tabel
  // di bawah panel memakai filter yang SAMA. Sebelumnya filter hanya hidup di
  // dalam panel, jadi mengubah bulan/PIC mengubah KPI tetapi tabelnya tetap
  // menampilkan semua baris.
  const [logFilters, setLogFilters] = useState<Record<string, LaporanFilters>>({});
  const [searchQuery, setSearchQuery] = useState('');
  // Halaman aktif untuk tabel log (Sewing / Kancing / Finishing). Satu state
  // dipakai bertiga karena cuma satu log yang tampil pada satu waktu; ia
  // direset setiap kali tab atau kata kunci pencarian berubah, supaya user
  // tidak berakhir di halaman 5 yang tiba-tiba kosong.
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(10);
  // Pagination tampilan List ALL — client-side, hanya di halaman ini (DataTable
  // bersama tidak diubah). Default 50 baris; opsi 50/100/200.
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(50);
  const [cuttingInputs, setCuttingInputs] = useState<Record<string, string>>({});
  const [cuttingMessage, setCuttingMessage] = useState<string | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [rawFilters, setRawFilters] = useState<FilterRule[]>([]);
  const [rawSorts, setRawSorts] = useState<SortRule[]>([]);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [stageBusy, setStageBusy] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [lifecycleStages, setLifecycleStages] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);

  const [orderDialog, setOrderDialog] = useState<{ mode: OrderDialogMode; id: string | null } | null>(null);
  const [intakeOrders, setIntakeOrders] = useState<OrderEntryOverview[]>([]);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [preparations, setPreparations] = useState<Record<string, preparationSvc.ProductionPreparation>>({});
  const [preparationErrors, setPreparationErrors] = useState<Record<string, string>>({});
  const [preparationNonce, setPreparationNonce] = useState(0);
  const [preparationPeople, setPreparationPeople] = useState<RegisterPenjahitRow[]>([]);
  const [cuttingTarget, setCuttingTarget] = useState<string | null>(null);
  const cuttingInFlight = useRef(new Set<string>());
  useEffect(() => {
    let active = true;
    const ids = Array.from(new Set([...workOrders.map(wo => wo.sourceOrderId), ...intakeOrders.map(order => order.id)].filter(Boolean)));
    void Promise.all(ids.map(async id => {
      try { const value = await preparationSvc.get(id); return { id, value, error: null }; }
      catch (failure) { return { id, value: null, error: (failure as { message?: string }).message ?? 'Preparation tidak tersedia' }; }
    })).then(results => {
      if (!active) return;
      setPreparations(previous => {
        const next = { ...previous };
        for (const result of results) if (result.value && (!next[result.id] || next[result.id].revision <= result.value.revision)) next[result.id] = result.value;
        return next;
      });
      setPreparationErrors(Object.fromEntries(results.flatMap(result => result.error ? [[result.id, result.error]] : [])));
    });
    return () => { active = false; };
  }, [workOrders, intakeOrders, preparationNonce]);
  useEffect(() => {
    let active = true;
    void fetchAllKaryawan().then(result => { if (active && result.data) setPreparationPeople(result.data); });
    return () => { active = false; };
  }, []);

  // Explicit stages live on the server (`production_lifecycle_states`) and are
  // loaded beside Preparation: same initial load, same retry, and reloaded
  // after a successful advance. A failed load keeps the last known map so the
  // board falls back to the derived mapping instead of moving every card.
  const reloadLifecycleStages = useCallback(async () => {
    const result = await productionOrderSvc.fetchLifecycleStages();
    if (result.data) setLifecycleStages(result.data);
  }, []);
  useEffect(() => { void reloadLifecycleStages(); }, [reloadLifecycleStages, preparationNonce]);
  const [cuttingRecords, setCuttingRecords] = useState<CuttingRecord[]>([]);
  /** Draft angka Actual Cutting per work order di tab Cutting. */
  const [cuttingDraft, setCuttingDraft] = useState<Record<string, string>>({});
  /** Tanggal Cutting per WO — boleh backdate kalau pengerjaan terjadi di bulan sebelumnya. */
  /** Satu tanggal untuk semua baris Cutting di kartu — boleh backdate. */
  const [cuttingEntryDate, setCuttingEntryDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  /** User mengubah tanggal secara manual → tombol Simpan harus muncul walau qty tidak berubah. */
  const [cuttingDateTouched, setCuttingDateTouched] = useState(false);
  const [cuttingSaveId, setCuttingSaveId] = useState<string | null>(null);
  const [cuttingInputError, setCuttingInputError] = useState<string | null>(null);
  const [sewingRecords, setSewingRecords] = useState<SewingRecord[]>([]);
  const [finishingRecords, setFinishingRecords] = useState<FinishingRecord[]>([]);
  const [kancingRecords, setKancingRecords] = useState<KancingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [logTargets, setLogTargets] = useState<LogTarget[]>([]);
  const [logHolidays, setLogHolidays] = useState<string[]>([]);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [metricsNonce, setMetricsNonce] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.all([targetJahitSvc.fetchAll(),daftarLiburSvc.fetchAll()]).then(([targets,holidays])=>{
      if (!active) return;
      setLogTargets(targets.error?[]:targets.data??[]);
      setLogHolidays(holidays.error?[]:(holidays.data??[]).map(row=>row.tanggal));
      setTargetError(targets.error?.message??null);
      setCalendarError(holidays.error?.message??null);
    }).catch(()=>{if(active){setTargetError('Target belum dapat dimuat.');setCalendarError('Kalender belum dapat dimuat.');}})
      .finally(()=>{if(active)setMetricsLoading(false);});
    return ()=>{active=false;};
  }, [metricsNonce]);
  const reloadLogMetrics = () => {setMetricsLoading(true);setMetricsNonce(n=>n+1);};
  const [selectedGroupSnapshot, setSelectedGroupSnapshot] = useState<KanbanGroup | null>(null);
  const [viewingStage, setViewingStage] = useState<{ group: KanbanGroup; stage: ProductionLifecycleStage; current: ProductionLifecycleStage } | null>(null);
  // Diskusi opt-in; setiap buka/tutup kartu mereset panel, termasuk kartu yang sama.
  const [discussionOpenFor, setDiscussionOpenFor] = useState<string | null>(null);
  const setSelectedGroup = (group: KanbanGroup | null) => {
    if (lifecycleBusy) return;
    setSelectedGroupSnapshot(group);
    setViewingStage(null);
    setDiscussionOpenFor(null);
    setStageError(null);
  };

  // Nama karyawan Aktif berposisi Penjahit (Register Karyawan → Contact →
  // Karyawan). Dipakai dialog ubah log sebagai pilihan PIC. Sumbernya helper
  // yang sama dengan Entry Jahitan (`activePenjahitNames`), jadi dropdown PIC
  // tidak bisa berbeda antara form input dan form ubah.
  const [penjahitNames, setPenjahitNames] = useState<string[]>([]);

  const { profile } = useAuth();
  const currentDisplayName = profile.displayName;

  const reloadIntake = useCallback(async () => {
    try {
      const result = await productionOrderSvc.fetchAll();
      if (result.error) throw result.error;
      setIntakeOrders(result.data ?? []);
      setIntakeError(null);
    } catch {
      setIntakeError('Daftar order belum dapat dimuat. Coba lagi agar draft lama tetap terlihat.');
    }
  }, []);
  useEffect(() => { void reloadIntake(); }, [reloadIntake]);

  async function refreshAfterOrderSave(keepCreateOpen = false) {
    if (!keepCreateOpen) setOrderDialog(null);
    setSearchQuery('');
    onClearPoJump?.();
    void reloadIntake();
    try {
      const result = await workOrderSvc.fetchAll();
      if (result.error) throw result.error;
      if (result.data) setWorkOrders(result.data);
    } catch {
      setIntakeError('Order tersimpan. Tampilan produksi belum diperbarui; muat ulang halaman. Jangan buat order yang sama lagi.');
    }
  }




  function showToast(msg: string, _type: 'info' | 'success' | 'error' = 'info') { void _type; setToast(msg); setTimeout(() => setToast(null), 3000); }

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [wo, cr, sr, fr, kr] = await Promise.all([workOrderSvc.fetchAll(), cuttingRecordSvc.fetchAll(), sewingRecordSvc.fetchAll(), finishingRecordSvc.fetchAll(), kancingRecordSvc.fetchAll()]);
      if (wo.data) setWorkOrders(wo.data);
      if (cr.data) setCuttingRecords(cr.data);
      if (sr.data) setSewingRecords(sr.data);
      if (fr.data) setFinishingRecords(fr.data);
      if (kr.data) setKancingRecords(kr.data);
      setLoading(false);
    })();
  }, []);

  // Daftar nama penjahit untuk dialog ubah. Dimuat terpisah dari blok utama
  // supaya kegagalan memuatnya tidak menahan seluruh halaman di layar Loading —
  // dialog ubah tetap bisa dibuka dengan nama PIC dari baris log saja.
  useEffect(() => {
    fetchAllKaryawan().then(({ data }) => {
      setPenjahitNames(activePenjahitNames(data ?? []));
    });
  }, []);

  const filteredWO = useMemo(() => {
    // Lompatan dari nomor PO di Register Harga: saring ke satu order. Kunci
    // relasinya `sourceOrderId` (FK ke `production_orders.id`), dengan
    // `productNote` sebagai cadangan — lihat `matchesPoJump`.
    const scoped = workOrders.filter((w) =>
      matchesPoJump(poJump, { orderId: w.sourceOrderId, code: w.productNote }),
    );
    if (!searchQuery) return scoped;
    const q = searchQuery.toLowerCase();
    return scoped.filter(w =>
      w.workCode.toLowerCase().includes(q) ||
      w.product.toLowerCase().includes(q) ||
      w.brand.toLowerCase().includes(q) ||
      (w.warna || '').toLowerCase().includes(q) ||
      (w.productNote || '').toLowerCase().includes(q) ||
      (w.clientProductionCode || '').toLowerCase().includes(q) ||
      (w.productId || '').toLowerCase().includes(q) ||
      (w.variationId || '').toLowerCase().includes(q) ||
      (w.informationVariation || '').toLowerCase().includes(q) ||
      (w.size || '').toLowerCase().includes(q),
    );
  }, [workOrders, searchQuery, poJump]);

  // Stabil lewat useCallback: keempatnya dibaca `decoratedWO`, dan sebelum
  // dibungkus, dep array memo itu memang tidak lengkap. Warnanya dulu hanya
  // `exhaustive-deps`; setelah blok pull dihapus, komponen jadi cukup sederhana
  // sehingga React Compiler mencoba mengompilasinya dan ketidaklengkapan yang
  // sama naik menjadi error `preserve-manual-memoization`. Menstabilkan
  // fungsinya memperbaiki akarnya, bukan menekan gejalanya.
  const getCuttingForWO = useCallback(
    (woId: string) => cuttingRecords.find(c => c.workOrderId === woId),
    [cuttingRecords],
  );
  const getSewingTotalLocal = useCallback(
    (woId: string) => sewingRecords.filter(s => s.workOrderId === woId).reduce((sum, r) => sum + r.qtySelesai, 0),
    [sewingRecords],
  );
  const getFinishingTotalLocal = useCallback(
    (woId: string) => finishingRecords.filter(f => f.workOrderId === woId).reduce((sum, r) => sum + (Number(r.qtyFinishing) || 0), 0),
    [finishingRecords],
  );
  const getKancingTotalLocal = useCallback(
    (woId: string) => kancingRecords.filter(k => k.workOrderId === woId).reduce((sum, r) => sum + (Number(r.qtyKancing) || 0), 0),
    [kancingRecords],
  );

  // Decorate each WO with cutting/sewing totals and derived status so filters + Kanban
  // reflect actual production progress even when prod_status in DB is stale.
  // Sort newest first → oldest at bottom, so the most recent transaction is
  // always at the top in both List and Kanban.
  // Data live saat ini membuat created_at seluruh WO identik dan pulled_at
  // kosong, jadi tanggal WO saja selalu seri. Rantai tie-break memakai sinyal
  // nyata yang sudah dimuat halaman: production order asal (intakeOrders via
  // sourceOrderId), pulledAt WO, lalu aktivitas produksi terakhir per WO.
  // Id hanya penentu terakhir yang deterministik.
  const decoratedWO = useMemo(() => {
    const poBySourceOrderId = new Map(intakeOrders.map(order => [order.id, order]));
    const latestActivityAtByWO = new Map<string, string>();
    const noteActivity = (woId: string, value: string | null | undefined) => {
      if (!value) return;
      const current = latestActivityAtByWO.get(woId);
      if (!current || value > current) latestActivityAtByWO.set(woId, value);
    };
    for (const record of cuttingRecords) {
      noteActivity(record.workOrderId, record.executionDate);
      noteActivity(record.workOrderId, record.inputAt);
    }
    for (const record of sewingRecords) {
      noteActivity(record.workOrderId, record.tanggalLaporan);
      noteActivity(record.workOrderId, record.inputAt);
    }
    for (const record of finishingRecords) {
      noteActivity(record.workOrderId, record.tanggalImport);
      noteActivity(record.workOrderId, record.syncedAt);
    }
    for (const record of kancingRecords) {
      noteActivity(record.workOrderId, record.tanggalLaporan);
      noteActivity(record.workOrderId, record.inputAt);
    }
    const byNewestFirst = (a: (typeof filteredWO)[number], b: (typeof filteredWO)[number]) => {
      const da = a.createdAt || a.pulledAt || '';
      const db = b.createdAt || b.pulledAt || '';
      const byWoDate = db.localeCompare(da); // newest first → oldest at bottom
      if (byWoDate !== 0) return byWoDate;
      const poA = poBySourceOrderId.get(a.sourceOrderId);
      const poB = poBySourceOrderId.get(b.sourceOrderId);
      const byPoDate = (poB?.createdAt || poB?.pulledAt || '').localeCompare(poA?.createdAt || poA?.pulledAt || '');
      if (byPoDate !== 0) return byPoDate;
      const byPulledAt = (b.pulledAt || '').localeCompare(a.pulledAt || '');
      if (byPulledAt !== 0) return byPulledAt;
      const byActivity = (latestActivityAtByWO.get(b.id) || '').localeCompare(latestActivityAtByWO.get(a.id) || '');
      if (byActivity !== 0) return byActivity;
      return b.id.localeCompare(a.id);
    };
    return filteredWO
      .map((wo) => {
        const cuttingTotal = getCuttingForWO(wo.id)?.totalCutting ?? 0;
        const sewingTotal = getSewingTotalLocal(wo.id);
        const finishingTotal = getFinishingTotalLocal(wo.id);
        const kancingTotal = getKancingTotalLocal(wo.id);
        const orderQty = Number(wo.quantity) || 0;
        const physicalStatus = monitoringProductionStatus(wo, cuttingTotal, sewingTotal, orderQty, kancingTotal, finishingTotal);
        const status = physicalStatus;
        const variasiStatuses = deriveVariasiStatuses({ cuttingTotal, sewingTotal, finishingTotal, kancingTotal, orderQty });
        const upPosLabel = posUpdateLabel(finishingTotal, orderQty);
        const upPos = upPosLabel === NEED_UP_POS_LABEL;
        return { ...wo, cuttingTotal, sewingTotal, finishingTotal, kancingTotal, derivedStatus: status, variasiStatuses, upPos, upPosLabel };
      })
      .sort(byNewestFirst);
  }, [filteredWO, intakeOrders, cuttingRecords, sewingRecords, finishingRecords, kancingRecords, getCuttingForWO, getSewingTotalLocal, getFinishingTotalLocal, getKancingTotalLocal]);

  // Group decorated WOs by Kode Produksi Konveksi for the Kanban.
  // Aturan status kartu (status TERENDAH, bukan tertinggi) beserta alasannya
  // ada di src/lib/kanban.ts — diuji di tests/kanban.test.ts.
  const kanbanGroups = useMemo<KanbanGroup[]>(() => buildKanbanGroups(decoratedWO), [decoratedWO]);
  // Refresh the open card from current data rather than freezing its status at opening.
  const selectedGroup = selectedGroupSnapshot
    ? kanbanGroups.find(group => group.productNote === selectedGroupSnapshot.productNote) ?? selectedGroupSnapshot
    : null;
  // Lane placement and the opened card share one stage source (see productionBoardLifecycle):
  // a still-Request draft opens on Request even though its preparation snapshot exists.
  const currentLifecycleStage = selectedGroup ? productionBoardStageForGroup(selectedGroup, preparations, lifecycleStages) : 'REQUEST';
  const lifecycleStage = resolveProductionLifecycleStage(currentLifecycleStage,
    viewingStage?.group === selectedGroupSnapshot ? viewingStage : null);
  const discussionOpen = selectedGroup !== null && discussionOpenFor === selectedGroup.productNote;
  const toggleDiscussion = () => {
    if (!selectedGroup) return;
    setDiscussionOpenFor(discussionOpen ? null : selectedGroup.productNote);
  };
  // Ordered lifecycle transitions offered by this board: Request → Costing →
  // Receive → Prepare. The server still decides everything (write gate,
  // complete Qty Planning, approved price, received client material); the page
  // only forwards the target and the stage the user saw.
  const requestOrderId = selectedGroup?.sourceOrderId ?? selectedGroup?.workOrders[0]?.sourceOrderId;
  const requestHasSample = Boolean(selectedGroup?.workOrders.length || (requestOrderId && !preparationErrors[requestOrderId] && preparations[requestOrderId]?.snapshot?.source));
  const advanceSelectedStage = async (target: productionOrderSvc.AdvanceLifecycleTarget) => {
    if (target === 'CUTTING' && currentLifecycleStage !== 'PREPARE') return;
    if (stageBusy || lifecycleBusy) return;
    const orderId = selectedGroup?.sourceOrderId ?? selectedGroup?.workOrders[0]?.sourceOrderId;
    if (!orderId) {
      setStageError('Order sumber tidak tersedia untuk kartu legacy ini.');
      return;
    }
    if (target === 'COSTING' && !requestHasSample) {
      const message = 'Pilih dan simpan sample Completed yang sesuai sebelum Costing.';
      setStageError(message);
      showToast(message, 'error');
      return;
    }
    setStageBusy(true);
    setStageError(null);
    const result = await productionOrderSvc.advanceLifecycle({
      orderId,
      target,
      expectedStage: currentLifecycleStage,
    });
    if (result.error || !result.data) {
      const message = productionAdvanceErrorMessage(result.error?.message);
      setStageError(message);
      showToast(message, 'error');
      setStageBusy(false);
      return;
    }
    const stage = result.data.stage;
    // Apply the server's answer before the reload so the card changes lane and
    // the dialog opens on the new step even if the follow-up read fails.
    setLifecycleStages(previous => ({ ...previous, [orderId]: stage }));
    setViewingStage(null);
    setStageBusy(false);
    showToast(target === 'CUTTING' ? 'Prepare selesai; order masuk Cutting.' : target === 'COSTING' ? 'Order diajukan ke Costing.' : target === 'RECEIVE' ? 'Costing disetujui; order masuk Receive.' : 'Penerimaan disetujui; order masuk Prepare.');
    await reloadLifecycleStages();
    void reloadIntake();
  };

  // ===== CUTTING =====
  const cuttingQueueWO = decoratedWO.filter(w => !getCuttingForWO(w.id) && (w.derivedStatus === 'NEW' || preparations[w.sourceOrderId]?.snapshot));

  // Riwayat cutting menampilkan kolom cutting record, jadi record-nya
  // digabungkan ke baris WO di sini — sel tidak perlu lagi mencari sendiri ke
  // array cuttingRecords lewat `getCuttingForWO`.
  const cuttingHistoryRows = useMemo(
    () => decoratedWO.flatMap((wo) => cuttingRecords.filter(record => record.workOrderId === wo.id).map(cr => ({
      ...wo,
      id: cr.id,
      cuttingRecordId: cr.id,
      totalCutting: cr.totalCutting,
      sisaCutting: cr.sisaCutting,
      inputBy: cr.inputBy,
      inputAt: cr.inputAt,
      executionDate: cr.executionDate,
    }))),
    [decoratedWO, cuttingRecords],
  );

  // Cutting combines quantity and save in one cell; no separate action column.
  const cuttingQueueColumns = useMemo(() => [
    {
      key: 'product', label: 'Produk', width: '260px',
      render: (row: Record<string, unknown>) => (
        <div className="min-w-[240px]">
          <div className="font-medium text-gray-900">{String(row.product ?? '')}</div>
          <div className={cn(T_SUB_LABEL, 'truncate')} title={String(row.workCode ?? '')}>{String(row.workCode ?? '')}</div>
        </div>
      ),
    },
    {
      key: 'brand', label: 'Client', width: '130px',
      render: (row: Record<string, unknown>) => <BrandBadge brand={String(row.brand ?? '')} />,
    },
    {
      // Judul "Qty Diterima Client" — angka ini qty pesanan/klien, bukan stok
      // dari POS. Lihat catatan lengkap di RAW_FIELDS. Lebar 150px karena
      // judulnya panjang dan `T_TH` memakai `whitespace-nowrap`.
      //
      // 0 = belum diterima dari POS client (input qty manual sudah dihapus dari
      // Order Entry), jadi ditampilkan sebagai "—", bukan "0".
      key: 'quantity', label: 'Qty Diterima Client', width: '150px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const qty = Number(row.quantity) || 0;
        if (qty <= 0) return <span className="text-gray-300">—</span>;
        return <span className="font-medium tabular-nums text-gray-900">{qty}</span>;
      },
    },
    {
      key: 'cutting', label: 'Cutting', width: '210px', align: 'center' as const,
      render: (row: Record<string, unknown>) => {
        const id = String(row.id);
        const sourceOrderId = String(row.sourceOrderId ?? '');
        const prep = preparations[sourceOrderId];
        if (!sourceOrderId || preparationErrors[sourceOrderId]) return <span className="text-xs text-destructive">{preparationErrors[sourceOrderId] ?? 'Tautan order legacy tidak tersedia'}</span>;
        if (!prep) return <span className="text-xs">Memuat Preparation…</span>;
        if (prep.snapshot) return <Button size="sm" onClick={() => setCuttingTarget(id)} disabled={!row.sourceVariationId}>Catat Cutting + foto</Button>;
        return (
          <div className="flex items-center justify-center gap-2">
            <input
              type="number"
              value={cuttingInputs[id] || ''}
              onChange={e => setCuttingInputs(prev => ({ ...prev, [id]: e.target.value }))}
              className="w-24 h-8 px-2 text-[13px] border border-gray-300 rounded-md text-center focus:outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 tabular-nums"
            />
            <Button type="button" size="sm" onClick={() => void handleInputCutting(id)}>Simpan</Button>
          </div>
        );
      },
    },
  // `handleInputCutting` is recreated every render, so listing it here would
  // rebuild the columns on every keystroke and remount the inputs mid-typing.
  // The columns only close over it to call it; the latest closure is always the
  // one on the page's own render, so the reference is deliberately not tracked.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [cuttingInputs, preparations, preparationErrors]);

  // Kolom tabel Riwayat Cutting — baca-saja, semua dari cutting record.
  const cuttingHistoryColumns = useMemo(() => [
    {
      key: 'product', label: 'Produk', width: '260px',
      render: (row: Record<string, unknown>) => (
        <div className="min-w-[240px]">
          <div className="font-medium text-gray-900">{String(row.product ?? '')}</div>
          <div className={cn(T_SUB_LABEL, 'truncate')} title={String(row.workCode ?? '')}>{String(row.workCode ?? '')}</div>
        </div>
      ),
    },
    {
      // Judul "Qty Diterima Client" — angka ini qty pesanan/klien, bukan stok
      // dari POS. Lihat catatan lengkap di RAW_FIELDS. Lebar 150px karena
      // judulnya panjang dan `T_TH` memakai `whitespace-nowrap`.
      //
      // 0 = belum diterima dari POS client (input qty manual sudah dihapus dari
      // Order Entry), jadi ditampilkan sebagai "—", bukan "0".
      key: 'quantity', label: 'Qty Diterima Client', width: '150px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const qty = Number(row.quantity) || 0;
        if (qty <= 0) return <span className="text-gray-300">—</span>;
        return <span className="tabular-nums text-gray-700">{qty}</span>;
      },
    },
    {
      key: 'totalCutting', label: 'Cutting', width: '90px', align: 'right' as const,
      render: (row: Record<string, unknown>) => (
        <span className="font-medium tabular-nums text-emerald-600">{String(row.totalCutting ?? '—')}</span>
      ),
    },
    {
      key: 'sisaCutting', label: 'Sisa Cutting', width: '110px', align: 'right' as const,
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums text-gray-500">{String(row.sisaCutting ?? '—')}</span>
      ),
    },
    {
      key: 'inputBy', label: 'Input By', width: '130px',
      render: (row: Record<string, unknown>) => <span className="text-gray-700">{String(row.inputBy ?? '—')}</span>,
    },
    {
      key: 'inputAt', label: 'Tanggal Cutting', width: '130px',
      render: (row: Record<string, unknown>) => {
        // Tanggal pengerjaan (boleh backdate); inputAt hanya cadangan record lama.
        const shown = row.executionDate ? String(row.executionDate) : row.inputAt ? String(row.inputAt) : null;
        return <span className="whitespace-nowrap text-gray-700">{shown ? formatDate(shown) : '—'}</span>;
      },
    },
  ], []);

  const handleInputCutting = async (woId: string) => {
    const source = workOrders.find(wo => wo.id === woId);
    if (!source) return;
    const preparation = preparations[source.sourceOrderId];
    if (!preparation) { setCuttingMessage('Preparation belum terverifikasi; muat ulang sebelum input.'); return; }
    if (preparation.snapshot) { setCuttingTarget(woId); return; }
    const val = cuttingInputs[woId];
    if (!val || !Number.isSafeInteger(Number(val)) || Number(val) <= 0) { setCuttingMessage('Masukkan jumlah cutting bulat positif!'); return; }
    if (cuttingInFlight.current.has(woId)) return;
    cuttingInFlight.current.add(woId);
    try {
    const qty = Number(val);
    const wo = workOrders.find(w => w.id === woId);
    if (!wo) return;
    // Satu work order = satu catatan cutting: simpan ulang harus update, bukan menumpuk baris baru.
    const existingRecord = cuttingRecords.find(record => record.workOrderId === woId);
    const chosenDate = cuttingEntryDate || new Date().toISOString().split('T')[0];
    const { data: newCR, error } = existingRecord
      ? await cuttingRecordSvc.update(existingRecord.id, {
        totalCutting: qty, sisaCutting: Math.max(qty - wo.quantity, 0), inputBy: currentDisplayName,
        executionPic: existingRecord.executionPic ?? currentDisplayName,
        executionDate: chosenDate,
      })
      : await cuttingRecordSvc.create({
        workOrderId: woId, totalCutting: qty, sisaCutting: qty - wo.quantity, inputBy: currentDisplayName,
        executionPic: currentDisplayName,
        executionDate: chosenDate, inputAt: new Date().toISOString(), locked: true,
      });
    if (error) { setCuttingMessage(`❌ ${error.message}`); return; }
    // Cutting terisi → status langsung PROGRESS (tidak ada status CUTTING lagi).
    // Dihitung lewat deriveStatus, bukan hardcode, supaya WO yang jahitnya sudah
    // penuh tidak salah turun ke PROGRESS. Kancing & finishing ikut dihitung
    // karena FINISHED sekarang menunggu keduanya (revisi 2026-09-28).
    const nextStatus = deriveStatus(
      qty,
      getSewingTotalLocal(woId),
      wo.quantity,
      getKancingTotalLocal(woId),
      getFinishingTotalLocal(woId),
    );
    const statusResult = await workOrderSvc.updateProdStatus(woId, nextStatus);
    if (statusResult.error) {
      if (newCR) setCuttingRecords(prev => [...prev.filter(record => record.workOrderId !== woId), newCR]);
      setCuttingMessage(`Cutting tersimpan, status gagal diperbarui: ${statusResult.error.message}. Muat ulang; jangan input ulang.`);
      return;
    }
    if (newCR) setCuttingRecords(prev => [...prev.filter(record => record.workOrderId !== woId), newCR]);
    setWorkOrders(prev => prev.map(w => w.id === woId ? { ...w, productionStatus: nextStatus } : w));
    setCuttingMessage(`✅ Cutting ${qty} pcs berhasil disimpan!`);
    setCuttingInputs(prev => ({ ...prev, [woId]: '' }));
    setTimeout(() => setCuttingMessage(null), 3000);
    } catch (failure) { setCuttingMessage((failure as { message?: string }).message ?? 'Cutting gagal. Muat ulang sebelum retry.'); }
    finally { cuttingInFlight.current.delete(woId); }
  };

  /**
   * Simpan Actual Cutting dari input inline di tab Cutting.
   * Catatan lama diperbarui; kalau belum ada, dibuat baru untuk work order itu.
   */
  async function saveCuttingActual(wo: WorkOrder, plan: number | null) {
    const existingRecord = cuttingRecords.find(record => record.workOrderId === wo.id);
    // Simpan tanggal saja (qty tidak diubah) tetap memakai qty tersimpan.
    const raw = (cuttingDraft[wo.id] ?? (existingRecord?.totalCutting != null ? String(existingRecord.totalCutting) : '')).trim();
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value <= 0) {
      setCuttingInputError('Actual Cutting harus bilangan bulat positif.');
      return;
    }
    const existing = cuttingRecords.find(record => record.workOrderId === wo.id);
    const sisa = plan != null ? Math.max(plan - value, 0) : (existing?.sisaCutting ?? 0);
    const today = new Date().toISOString().slice(0, 10);
    // Tanggal manual menang supaya input backdate tetap tersimpan apa adanya.
    const date = cuttingEntryDate || existing?.executionDate || today;
    setCuttingSaveId(wo.id);
    setCuttingInputError(null);
    const result = existing
      ? await cuttingRecordSvc.update(existing.id, {
        totalCutting: value, sisaCutting: sisa, inputBy: currentDisplayName,
        executionPic: existing.executionPic ?? currentDisplayName,
        executionDate: date,
      })
      : await cuttingRecordSvc.create({
        workOrderId: wo.id, totalCutting: value, sisaCutting: sisa, inputBy: currentDisplayName,
        executionPic: currentDisplayName, executionDate: date, inputAt: new Date().toISOString(), locked: true,
      });
    setCuttingSaveId(null);
    if (result.error || !result.data) {
      const message = result.error?.message ?? 'Actual Cutting gagal disimpan.';
      setCuttingInputError(message);
      showToast(`Actual Cutting gagal disimpan: ${message}`, 'error');
      return;
    }
    const saved = result.data;
    showToast('Actual Cutting tersimpan.');
    setCuttingDateTouched(false);
    setCuttingRecords(previous => [...previous.filter(record => record.workOrderId !== wo.id), saved]);
    setCuttingDraft(previous => {
      const next = { ...previous };
      delete next[wo.id];
      return next;
    });
  }

  const handleEvidenceCutting = async (woId: string, evidence: CuttingEvidence) => {
    if (cuttingInFlight.current.has(woId)) throw new Error('Cutting sedang disimpan.');
    cuttingInFlight.current.add(woId);
    try {
      const wo = workOrders.find(item => item.id === woId);
      if (!wo?.sourceOrderId || !wo.sourceVariationId) throw new Error('Tautan order/variasi sumber tidak tersedia untuk jalur ini.');
      const prep = await preparationSvc.get(wo.sourceOrderId);
      const plan = prep.plans.find(item => item.variationId === wo.sourceVariationId);
      // Marker manual sudah tidak ada: kesiapan Cutting dibuktikan gelar kain di
      // server (gate PREPARE→CUTTING). Klien hanya memastikan snapshot dan qty
      // rencana variasi ini ada, bukan menebak ulang dari readiness lama.
      if (!prep.snapshot || plan?.plannedQuantity == null) throw new Error('Preparation / rencana variasi belum siap.');
      const result = await cuttingRecordSvc.create({ workOrderId: woId, totalCutting: evidence.quantity,
        sisaCutting: evidence.quantity - wo.quantity, inputBy: currentDisplayName, executionPic: evidence.executionPic, inputAt: new Date().toISOString(), locked: true,
        evidencePath: evidence.evidencePath, executionDate: evidence.executionDate, plannedQuantity: plan.plannedQuantity });
      if (result.error) throw result.error;
      if (!result.data) throw new Error('Cutting tidak mengembalikan hasil. Muat ulang sebelum retry.');
      setCuttingRecords(previous => [...previous.filter(item => item.workOrderId !== woId), result.data!]);
      // Existing trigger owns sample-backed status effects; never create fake totals or invoices here.
      const refreshed = await workOrderSvc.fetchById(woId);
      if (refreshed.error || !refreshed.data) throw new Error(`Cutting tersimpan; pembacaan status gagal: ${refreshed.error?.message ?? 'hasil kosong'}. Jangan input ulang.`);
      setWorkOrders(previous => previous.map(item => item.id === woId ? refreshed.data! : item));
      setPreparationNonce(previous => previous + 1);
      showToast('Actual Cutting dan bukti tersimpan.');
    } finally { cuttingInFlight.current.delete(woId); }
  };

  // ===== FINISHING & KANCING LOGS =====
  // Penyaringan + pengurutan ketiga log kini ditangani `buildLogRows`
  // (@/lib/logDashboard), yang menormalkan catatan mentah menjadi satu bentuk
  // baris. Sebelumnya tiap log menyaring sendiri di sini — tiga salinan aturan
  // yang sama, dan finishing_records tidak punya `work_code` sehingga kodenya
  // harus di-join dari workOrders secara manual.


  // ===== SELECTION =====
  const handleToggleRow = (woId: string) => setSelectedRows(prev => {
    const next = new Set(prev);
    if (next.has(woId)) next.delete(woId);
    else next.add(woId);
    return next;
  });
  // "Pilih semua" kini milik grid: ia men-toggle seluruh baris yang tampil dan
  // memutar selisihnya lewat `handleToggleRow`, jadi tidak ada checkbox header
  // manual di sini lagi.

  // ===== Filter & Sort (RAW master table) =====
  // Urutan kolom tabel Raw Data sebagai daftar `key` datar.
  //
  // Dipakai `useColumnSettings` untuk merapikan kolom beku menjadi awalan yang
  // rapat — mesin pinning mengangkat kolom yang di-pin ke depan mengikuti
  // urutan itu, jadi daftar beku yang berlubang akan mengubah urutan kolom di
  // layar. RAW_COLUMNS sendiri ada di tingkat modul, jadi identitasnya stabil.
  const rawColumnKeys = useMemo(() => RAW_COLUMNS.map((c) => c.key), []);
  // Pengaturan kolom tabel Raw Data: sembunyikan, bekukan, dan header beku.
  const { hidden: hiddenCols, toggle: toggleCol, frozen: frozenCols, toggleFreeze: toggleFreezeCol, toggleFreezeAll: toggleFreezeAllCols, headerFrozen, setHeaderFrozen } = useColumnSettings('raw-data', rawColumnKeys);
  // Rows shaped for Filter/Sort: flat display values, uniform styling in cells.
  // `variasiStatusLabel` dan `upPosLabel` adalah bentuk TEKS dari dua kolom
  // baru — dipakai mesin Filter/Sort, yang membandingkan string. Selnya sendiri
  // tetap dirender sebagai badge lewat `rawColumns`; tabel ini tidak punya
  // ekspor CSV, jadi tidak ada konsumen lain dari field teks itu.
  const flatRows = useMemo(() => decoratedWO.map((wo) => ({
    ...wo,
    sisa: Math.max(0, wo.cuttingTotal - wo.sewingTotal),
    statusLabel: productionStatusLabel[wo.derivedStatus as ProductionStatus] ?? String(wo.derivedStatus),
    variasiStatusLabel: variasiStatusText(wo.variasiStatuses),
    upPosLabel: wo.upPosLabel,
    createdAtLabel: formatDate(wo.createdAt),
  })), [decoratedWO]);
  const rawRows = useMemo(() => applySorts(applyFilters(flatRows, rawFilters), rawSorts), [flatRows, rawFilters, rawSorts]);

  // Pagination client-side khusus List ALL: halaman direset setiap kali
  // filter/sort/pencarian/data berubah, dan diklem bila total menyusut.
  useEffect(() => { setListPage(1); }, [rawFilters, rawSorts, searchQuery, decoratedWO]);
  const listTotalPages = Math.max(1, Math.ceil(rawRows.length / listPageSize));
  useEffect(() => {
    if (listPage > listTotalPages) setListPage(listTotalPages);
  }, [listPage, listTotalPages]);
  const listPageRows = paginate(rawRows, clampPage(listPage, rawRows.length, listPageSize), listPageSize);

  // Bentuk kolom untuk DataTable (variant "plain") — sama seperti tabel lain di
  // aplikasi. Sel yang butuh foto, badge, atau warna angka memakai `render`
  // supaya tabel bersama tidak perlu tahu soal bentuk work order.
  //
  // Lebar kolom List ALL dihitung dari teks terpanjang yang nyata tampil
  // (PO_LIST_COLUMN_WIDTHS di '@/lib/tableStyles' — metrik font Inter 12px
  // terukur, bukan tebakan; test productionOrderDataGrid7 menagih angkanya).
  // Kolom di luar view List ALL (cutting/sewing/kancing/finishing/sisa/qty/
  // statusVariasi/createdBy) tetap 90–190px seperti semula.
  //
  // Urutannya HARUS sama dengan RAW_COLUMNS: kunci kolom yang tersimpan di
  // preferensi "atur kolom" user adalah `key` di sini, jadi mengubahnya akan
  // mengembalikan kolom yang sudah disembunyikan user.
  const rawColumns = useMemo(() => [
    {
      // Kolom PERTAMA (permintaan user: "kolom status itu dipindahin ke paling
      // kiri/kolom pertama di tabel ini"). Urutannya di sini HARUS sama dengan
      // RAW_COLUMNS/RAW_FIELDS — lihat catatan di atas.
      key: 'derivedStatus', label: 'Status', width: `${PO_W.derivedStatus}px`, align: 'center' as const,
      render: (row: Record<string, unknown>) => <StatusBadge status={row.derivedStatus as ProductionStatus} />,
    },
    {
      key: 'productNote', label: 'Kode Produksi Konveksi', width: `${PO_W.productNote}px`,
      render: (row: Record<string, unknown>) => {
        const v = row.productNote as string | null;
        return v ? <span title={v} className={`${T_CODE} block max-w-full truncate font-normal text-neutral-950 dark:text-foreground`}>{v}</span> : <span className="text-gray-300">—</span>;
      },
    },
    {
      key: 'clientProductionCode', label: 'Kode Produksi Client', width: `${PO_W.clientProductionCode}px`,
      render: (row: Record<string, unknown>) => {
        const v = row.clientProductionCode as string | null;
        return v ? <span title={v} className={`${T_CODE} block max-w-full truncate font-normal text-neutral-950 dark:text-foreground`}>{v}</span> : <span className="text-gray-300">—</span>;
      },
    },
    {
      key: 'createdAt', label: 'Date Created', width: `${PO_W.createdAt}px`,
      render: (row: Record<string, unknown>) => <span title={String(row.createdAtLabel ?? '')} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{String(row.createdAtLabel ?? '')}</span>,
    },
    {
      key: 'brand', label: 'Client', width: `${PO_W.brand}px`,
      // Warna per-nama dari `brandTone`: Jojocara hijau, Cassca ungu,
      // Livou biru — BUKAN hijau untuk semua client.
      render: (row: Record<string, unknown>) => <BrandBadge brand={String(row.brand ?? '')} />,
    },
    {
      key: 'photo', label: 'Foto', width: `${PO_W.photo}px`,
      // Utamakan foto variasi; foto produk induk menjadi cadangan.
      render: (row: Record<string, unknown>) => {
        const url = (row.variationPhotoUrl ?? row.productPhotoUrl) as string | null;
        return url ? (
          <img src={url} alt={String(row.product)} className="h-8 w-8 rounded border border-gray-200 object-cover" />
        ) : (
          <span className="text-gray-300">—</span>
        );
      },
    },
    {
      key: 'product', label: 'Product', width: `${PO_W.product}px`,
      render: (row: Record<string, unknown>) => <span title={String(row.product ?? '')} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{String(row.product ?? '')}</span>,
    },
    {
      key: 'productId', label: 'Product ID', width: `${PO_W.productId}px`,
      render: (row: Record<string, unknown>) => (row.productId as string) ? <span title={row.productId as string} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{row.productId as string}</span> : <span className="text-gray-300">—</span>,
    },
    {
      key: 'variationId', label: 'Variation ID', width: `${PO_W.variationId}px`,
      render: (row: Record<string, unknown>) => (row.variationId as string) ? <span title={row.variationId as string} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{row.variationId as string}</span> : <span className="text-gray-300">—</span>,
    },
    {
      key: 'warna', label: 'Warna', width: `${PO_W.warna}px`,
      render: (row: Record<string, unknown>) => (row.warna as string) ? <span title={row.warna as string} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{row.warna as string}</span> : <span className="text-gray-300">—</span>,
    },
    {
      key: 'size', label: 'Size', width: `${PO_W.size}px`,
      render: (row: Record<string, unknown>) => (row.size as string) ? <span title={row.size as string} className="block max-w-full truncate font-normal text-neutral-950 dark:text-foreground">{row.size as string}</span> : <span className="text-gray-300">—</span>,
    },
    {
      key: 'cuttingTotal', label: 'Cutting', width: '90px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const n = Number(row.cuttingTotal ?? 0);
        return n > 0 ? <span className="tabular-nums text-emerald-600">{n}</span> : <span className="text-gray-300">—</span>;
      },
    },
    {
      key: 'sewingTotal', label: 'Jahit', width: '90px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const n = Number(row.sewingTotal ?? 0);
        if (n <= 0) return <span className="text-gray-300">—</span>;
        return <span className={cn('tabular-nums', n >= Number(row.quantity ?? 0) ? 'text-emerald-600' : 'text-red-600')}>{n}</span>;
      },
    },
    {
      key: 'kancingTotal', label: 'Kancing', width: '90px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const n = Number(row.kancingTotal ?? 0);
        if (n <= 0) return <span className="text-gray-300">—</span>;
        return <span className={cn('tabular-nums', n >= Number(row.quantity ?? 0) ? 'text-emerald-600' : 'text-red-600')}>{n}</span>;
      },
    },
    {
      key: 'finishingTotal', label: 'Finishing', width: '90px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const n = Number(row.finishingTotal ?? 0);
        if (n <= 0) return <span className="text-gray-300">—</span>;
        return <span className={cn('tabular-nums', n >= Number(row.quantity ?? 0) ? 'text-emerald-600' : 'text-red-600')}>{n}</span>;
      },
    },
    {
      key: 'sisa', label: 'Sisa Cutting', width: '100px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        if (Number(row.cuttingTotal ?? 0) <= 0) return <span className="text-gray-300">—</span>;
        const sisa = Number(row.sisa ?? 0);
        return <span className={cn('tabular-nums', sisa === 0 ? 'text-emerald-600' : 'text-red-600')}>{sisa}</span>;
      },
    },
    {
      // Qty pesanan/klien, sengaja diletakkan SETELAH "Sisa Cutting" (ujung
      // kanan blok produksi) atas permintaan user. Lihat catatan lengkap di
      // RAW_FIELDS.
      //
      // Lebarnya 150px karena judulnya panjang dan `T_TH` memakai
      // `whitespace-nowrap` — kolom yang lebih sempit membuat judulnya terpotong,
      // bukan terlipat.
      //
      // 0 ditampilkan sebagai "—", bukan "0": sejak input qty manual dihapus
      // dari Order Entry, setiap order baru bernilai 0 sampai POS client
      // mengisinya. Angka 0 di sel akan terbaca sebagai "order ini nol pcs",
      // padahal artinya "belum diterima dari client".
      // Teksnya hitam pekat tanpa bold (permintaan user: font lebih hitam,
      // bukan berarti di-bold) — sel ini satu-satunya `quantity` di
      // `rawColumns`; tabel cutting tetap memakai gaya lamanya.
      key: 'quantity', label: 'Qty Diterima Client', width: '150px', align: 'right' as const,
      render: (row: Record<string, unknown>) => {
        const qty = Number(row.quantity) || 0;
        if (qty <= 0) return <span className="text-gray-300">—</span>;
        return <span className="font-normal tabular-nums text-neutral-950 dark:text-foreground">{qty}</span>;
      },
    },
    {
      // Status LEVEL-1 (per variasi) — bisa lebih dari satu badge sekaligus.
      // Lebarnya 190px karena baris paling lebar ("Cutting · Kancing ·
      // Finishing") memuat tiga badge; lebih sempit membuatnya terpotong.
      key: 'variasiStatusLabel', label: 'Status Variasi', width: '190px', align: 'center' as const,
      render: (row: Record<string, unknown>) => (
        <VariasiStatusBadge statuses={(row.variasiStatuses as VariasiStatus[]) ?? []} />
      ),
    },
    {
      key: 'createdBy', label: 'Created By', width: '130px',
      render: (row: Record<string, unknown>) => (row.createdBy as string) ? <span className="font-normal text-neutral-950 dark:text-foreground">{row.createdBy as string}</span> : <span className="text-gray-300">—</span>,
    },
  ], []);

  const handleImport = () => { if (selectedRows.size === 0) { alert('Pilih minimal 1!'); return; } alert(`✅ ${selectedRows.size} WO di-import`); setSelectedRows(new Set()); };
  // Stage-changing drag is intentionally unavailable until authoritative lifecycle RPCs are deployed.

  // Urutan mengikuti alur kerja: pasang kancing dikerjakan sebelum finishing.
  //
  // Tanpa ikon (permintaan user) — cukup tulisannya. Toggle Kanban/List di
  // bawah sengaja TETAP berikon: user hanya menyebut kelima tab ini.
  // Tab "Cutting" dihapus (permintaan user 2026-12-12): input cutting sudah
  // ada di dalam kartu produk pada step Cutting, jadi tidak perlu halaman log
  // terpisah. Kartu tetap memakai handler yang sama.
  const tabs: PillTabItem<TabType>[] = [
    { id: 'all', label: 'ALL' },
    { id: 'sewing', label: 'Sewing' },
    { id: 'kancing', label: 'Kancing' },
    { id: 'finishing', label: 'Finishing' },
  ];

  // ===== Data panel log (tab Sewing / Kancing / Finishing) =====
  const activeLogTab: LogTab | null = isLogTab(activeTab) ? activeTab : null;

  // Catatan mentah milik tab log yang sedang aktif — satu tempat, supaya
  // pemetaan tab → array tidak diulang di tiga tempat.
  const activeLogRecords = useMemo(
    () => (activeLogTab === 'sewing' ? sewingRecords
      : activeLogTab === 'kancing' ? kancingRecords
        : activeLogTab === 'finishing' ? finishingRecords
          : []),
    [activeLogTab, sewingRecords, kancingRecords, finishingRecords],
  );

  // Baris log tanpa saringan pencarian — dipakai panel kiri (yang justru jadi
  // alat pencariannya) dan panel kanan.
  const allLogRows = useMemo(
    () => (activeLogTab ? buildLogRows(activeLogTab, activeLogRecords, workOrders, '') : []),
    [activeLogTab, activeLogRecords, workOrders],
  );

  // Daftar kode produksi panel kiri + kode yang sedang dipilih.
  const kodeEntries = useMemo(
    () => (activeLogTab ? buildKodeList(kanbanGroups, allLogRows) : []),
    [activeLogTab, kanbanGroups, allLogRows],
  );
  const selectedKodeNote = activeLogTab ? selectedKode[activeLogTab] ?? null : null;
  const selectedKodeGroup = selectedKodeNote
    ? kanbanGroups.find(g => g.productNote === selectedKodeNote) ?? null
    : null;
  const selectKode = (note: string | null) => {
    if (!activeLogTab) return;
    setSelectedKode(prev => ({ ...prev, [activeLogTab]: note }));
    // Buang filter slicer saat kode berganti. Filter produk/bulan dari kode
    // sebelumnya bisa tidak cocok sama sekali dengan kode baru, sehingga panel
    // tampil kosong tanpa sebab yang terlihat. (Dulu ini ditangani `key`
    // remount di panel; sekarang filter hidup di halaman, jadi harus eksplisit.)
    setLogFilters(prev => ({ ...prev, [activeLogTab]: EMPTY_FILTERS }));
    setLogPage(1);
  };

  // Baris panel kanan: disaring ke kode terpilih (null = seluruh kode), lalu
  // diberi slicer. Dipakai bersama oleh KPI di panel DAN tabel di bawahnya —
  // satu rantai baris untuk keduanya, supaya filter tidak bisa mengenai salah
  // satu saja.
  const panelScopedRows = useMemo(
    () => (activeLogTab
      ? scopedLaporanRows(LAPORAN_KIND_BY_TAB[activeLogTab], activeLogRecords, workOrders, selectedKodeGroup)
      : []),
    [activeLogTab, activeLogRecords, workOrders, selectedKodeGroup],
  );
  const panelFilters = activeLogTab ? logFilters[activeLogTab] ?? EMPTY_FILTERS : EMPTY_FILTERS;
  const panelTableRows = useMemo(() => {
    const rows = applyLaporanFilters(panelScopedRows, panelFilters);
    // `buildLaporanRows` (lib bersama, di luar scope file ini) mengurutkan
    // tanggal menaik; di sini urutannya dibalik agar transaksi terbaru selalu
    // di atas — sama seperti `buildLogRows` yang sudah menurun. Baris tanpa
    // tanggal tetap di bawah; seri tanggal dipecah id menurun supaya stabil.
    return [...rows].sort((a, b) => {
      if (!a.tanggal !== !b.tanggal) return a.tanggal ? -1 : 1;
      if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1;
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    });
  }, [panelScopedRows, panelFilters]);



  // ===== Ubah / hapus baris log (khusus owner & finance) =====
  //
  // Aturan siapa yang berhak hidup di `src/lib/permissions.ts`, dan policy RLS
  // di database menegakkan aturan yang sama — jadi menyembunyikan tombol di sini
  // bukan satu-satunya pengaman, hanya supaya role lain tidak melihat aksi yang
  // pasti ditolak. Lihat
  // supabase/migrations/2026-09-24-production-log-role-restriction.sql.
  const canEditLog = canEditProductionLog(profile.role);
  const [editTarget, setEditTarget] = useState<LaporanRow | null>(null);
  const mayDelete = canPermanentlyDelete(profile.role);
  const [deleteSelection, setDeleteSelection] = useState<{ module: PermanentDeletionModule; ids: string[] } | null>(null);

  const refreshAfterDelete = useCallback(async () => {
    const [wo, cr, sr, fr, kr] = await Promise.all([
      workOrderSvc.fetchAll(), cuttingRecordSvc.fetchAll(), sewingRecordSvc.fetchAll(),
      finishingRecordSvc.fetchAll(), kancingRecordSvc.fetchAll(),
    ]);
    const error = wo.error ?? cr.error ?? sr.error ?? fr.error ?? kr.error;
    if (wo.data) setWorkOrders(wo.data);
    if (cr.data) setCuttingRecords(cr.data);
    if (sr.data) setSewingRecords(sr.data);
    if (fr.data) setFinishingRecords(fr.data);
    if (kr.data) setKancingRecords(kr.data);
    if (error) showToast(`Data dihapus, tetapi gagal memuat ulang: ${error.message}`);
    setSelectedRows(new Set());
    setMetricsLoading(true);
    setMetricsNonce(n=>n+1);
  }, []);

  // Jenis log yang sedang ditampilkan — dipakai dialog ubah & hapus agar tahu
  // service mana yang dipanggil.
  const activeLogKind: LaporanKind | null = activeLogTab ? LAPORAN_KIND_BY_TAB[activeLogTab] : null;

  // Nama PIC yang ditawarkan saat mengubah: gabungan nama karyawan Aktif
  // berposisi Penjahit (sumber yang sama dengan Entry Jahitan) dengan nama yang
  // sudah ada di baris log.
  //
  // Nama lama sengaja ikut. Baris buatan masa lalu memakai nama dummy
  // ("Ani Wulandari", "Eka Prasetya") yang tidak ada di Register Karyawan;
  // tanpa menyertakannya, membuka dialog ubah pada baris itu akan menampilkan
  // dropdown kosong dan memaksa operator mengganti orangnya hanya untuk bisa
  // memperbaiki angka qty.
  const logPicOptions = useMemo(() => {
    const fromRows = allLogRows.map((row) => row.pic).filter(Boolean);
    return [...new Set([...penjahitNames, ...fromRows])].sort((a, b) => a.localeCompare(b));
  }, [allLogRows, penjahitNames]);

  /**
   * Muat ulang HANYA catatan log yang jenisnya berubah.
   *
   * Sengaja mengambil ulang dari server, bukan menambal state lokal: seluruh
   * angka turunan (baris tabel, KPI dashboard, daftar kode di panel kiri)
   * dihitung dari catatan mentah oleh `buildLogRows`, dan pemetaan
   * "kolom tabel → kolom catatan" sudah dimiliki `laporanCompute.ts`. Menyalin
   * pemetaan itu ke sini agar bisa menambal state lokal berarti membuat sumber
   * kebenaran kedua yang bisa berbeda diam-diam dari yang pertama.
   *
   * Tidak menyalakan `loading` — memuat ulang satu tabel tidak boleh membuat
   * seluruh halaman berkedip kembali ke layar Loading.
   */
  const refreshLogRecords = useCallback(async (kind: LaporanKind) => {
    if (kind === 'jahit') {
      const { data } = await sewingRecordSvc.fetchAll();
      if (data) setSewingRecords(data);
    } else if (kind === 'kancing') {
      const { data } = await kancingRecordSvc.fetchAll();
      if (data) setKancingRecords(data);
    } else {
      const { data } = await finishingRecordSvc.fetchAll();
      if (data) setFinishingRecords(data);
    }
  }, []);

  const handleLogSaved = useCallback(async () => {
    if (!activeLogKind) return;
    await refreshLogRecords(activeLogKind);
    setEditTarget(null);
    showToast('✅ Catatan berhasil diubah!');
  }, [activeLogKind, refreshLogRecords]);

  // Akar halaman: tab log dua-panel butuh tinggi PASTI (bukan tinggi konten),
  // jadi `overflow-auto` hanya dipasang pada tab satu-panel. Scroll-nya pindah
  // ke dalam tiap panel.
  const isTwoPanel = activeLogTab !== null;

  if (loading) return <div className="flex-1 flex items-center justify-center"><div className="text-slate-400 text-sm">Loading production data...</div></div>;

  return (
    <div data-production-workspace className={cn('flex-1 flex flex-col min-w-0', isTwoPanel ? 'min-h-0' : 'overflow-auto')}>
      <div className="px-6 pt-3 pb-0">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight text-slate-900">Production Order</h1>
          </div>
        </div>
        {toast && <div className="mb-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[12px] text-blue-700">{toast}</div>}
        <div className="flex items-center gap-3 flex-wrap">
          <PillTabs
            items={tabs}
            active={activeTab}
            aria-label="Tampilan Production Order"
            onChange={(id) => { setActiveTab(id); setLogPage(1); }}
          />
          {/* Toggle Kanban/List hanya muncul di tab ALL. */}
          {activeTab === 'all' && (
            <PillTabs
              items={[
                { id: 'board', label: 'Kanban', icon: Kanban },
                { id: 'list', label: 'List', icon: Table2 },
              ]}
              active={allView}
              aria-label="Pilih tampilan ALL"
              className="ml-auto"
              onChange={setAllView}
            />
          )}
        </div>
      </div>

      {/* Tab log dua-panel memakai tinggi penuh (tanpa pb) supaya tiap panel
          bisa menggulir sendiri; tab lain tetap seperti sebelumnya. */}
      <div className={cn('flex-1 pt-4 min-h-0', (activeTab === 'all' && allView === 'list') ? 'px-3 pb-5 flex flex-col overflow-hidden' : isTwoPanel || (activeTab === 'all' && allView === 'board') ? 'px-6 pb-5 flex flex-col overflow-hidden' : 'px-6 pb-5 overflow-auto')}>
        {/* Penanda lompatan dari Register Harga. Ditaruh di atas semua tab
            supaya berlaku juga untuk tampilan Kanban dan tab log, bukan hanya
            List — ketiganya memakai `filteredWO` yang sama. */}
        {poJump && (
          <PoFilterBanner
            code={poJump.code}
            orderId={poJump.orderId}
            count={filteredWO.length}
            onClear={() => onClearPoJump?.()}
          />
        )}
        {/* ALL — LIST VIEW (tabel Raw Data). Kanban ada di blok terpisah. */}
        {activeTab === 'all' && allView === 'list' && (
          <div className="flex flex-1 min-h-0 flex-col">
            <div className="flex items-center gap-2 mb-3">
              <div className="relative flex-1 max-w-xs"><Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" /><input type="text" placeholder="Cari work order..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="w-full h-8 pl-8 pr-3 text-[12px] border border-gray-200 rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200" /></div>
              <FilterButton fields={RAW_FIELDS} value={rawFilters} onChange={setRawFilters} />
              <SortButton fields={RAW_FIELDS} value={rawSorts} onChange={setRawSorts} />
              <ColumnSettingsButton fields={RAW_COLUMNS} hidden={hiddenCols} onToggle={toggleCol} frozen={frozenCols} onToggleFreeze={toggleFreezeCol} onToggleFreezeAll={toggleFreezeAllCols} headerFrozen={headerFrozen} onToggleHeaderFrozen={setHeaderFrozen} />
              <button onClick={handleImport} className={cn('h-8 px-2.5 text-[11px] rounded-lg flex items-center gap-1.5 font-medium transition-colors', selectedRows.size > 0 ? 'bg-primary text-white hover:bg-primary/90' : 'border border-gray-200 text-slate-400')}>📥 Import ({selectedRows.size})</button>
              {mayDelete && selectedRows.size > 0 && (
                <Button
                  variant="destructive"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => setDeleteSelection({ module: 'work_orders', ids: [...selectedRows].map(String) })}
                >
                  <Trash2 className="h-3 w-3" /> Hapus permanen ({selectedRows.size})
                </Button>
              )}
              <span className="text-[11px] text-slate-400 ml-auto">{rawRows.length} work orders</span>
            </div>
            {/* Cabang List ALL: TANPA T_FILL berborder (outline luar dihapus
                atas permintaan user) — hanya flex wrapper polos agar rantai
                tinggi fillHeight tetap jalan. Pemakai T_FILL lain tidak
                berubah. */}
            <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
              <DataTable
                variant="plain"
                fillHeight
                rowHeight="relaxed"
                bodyTextClass="text-[12px] font-normal text-neutral-950 dark:text-foreground"
                surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
                hexPalette
                headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
                selectColumnCentered
                truncateCells
                selectCheckboxSquare
                columnsResizable={false}
                columns={rawColumns}
                data={listPageRows as unknown as Record<string, unknown>[]}
                selectedRows={selectedRows}
                onToggleRow={handleToggleRow}
                hiddenColumns={hiddenCols}
                frozenColumns={frozenCols}
                headerFrozen={headerFrozen}
                emptyMessage={
                  <div className="py-10 text-center text-[13px] text-gray-400">
                    {decoratedWO.length === 0 ? 'Tidak ada data work order' : 'Tidak ada hasil yang cocok dengan filter'}
                  </div>
                }
              />
            </div>
            <PageFooter
              page={listPage}
              pageSize={listPageSize}
              total={rawRows.length}
              loaded={listPageRows.length}
              unit="work orders"
              onPageChange={setListPage}
              onPageSizeChange={(size) => { setListPageSize(size); setListPage(1); }}
            />
          </div>
        )}

        {/* CUTTING LOG */}
        {activeTab === 'cutting' && (
          <div>
            {cuttingMessage && <div className="mb-3 px-3 py-2 bg-green-50 border border-green-200 rounded-lg text-[12px] text-green-700">{cuttingMessage}</div>}
            <div className="mb-2">
              <AppDatePicker value={cuttingEntryDate} aria-label="Tanggal cutting"
                onChange={value => { setCuttingEntryDate(value); setCuttingDateTouched(true); }}
                className="h-8 w-[190px] text-[12px] [&>input]:h-8 [&>input]:text-[12px] [&>button]:h-8" />
            </div>
            <div className="mb-4"><h3 className="text-[13px] font-semibold text-slate-700 mb-2">🔵 Antrian Cutting — {cuttingQueueWO.length} WO</h3>
              <div className={T_WRAP}>
                <DataTable
                  variant="plain"
                  columns={cuttingQueueColumns}
                  data={cuttingQueueWO as unknown as Record<string, unknown>[]}
                  emptyMessage={
                    <div className="py-8 text-center text-gray-400 text-[13px]">Semua work order sudah di-cutting</div>
                  }
                />
              </div>
            </div>
            <div><h3 className="text-[13px] font-semibold text-slate-700 mb-2">🟢 Riwayat Cutting ({cuttingHistoryRows.length} catatan)</h3>
              <div className={T_WRAP}>
                <DataTable
                  variant="plain"
                  columns={cuttingHistoryColumns}
                  data={cuttingHistoryRows as unknown as Record<string, unknown>[]}
                  rowActions={mayDelete ? (row) => (
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={!row.cuttingRecordId || deleteSelection !== null}
                      onClick={() => {
                        if (row.cuttingRecordId) setDeleteSelection({ module: 'cutting_records', ids: [String(row.cuttingRecordId)] });
                      }}
                    >
                      Hapus catatan
                    </Button>
                  ) : undefined}
                  emptyMessage={
                    <div className="py-8 text-center text-gray-400 text-[13px]">Belum ada riwayat cutting</div>
                  }
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB LOG DUA PANEL — Sewing / Kancing / Finishing.
            Kiri: daftar Kode Produksi Konveksi. Kanan: dashboard + tabel log
            yang ikut terfilter saat satu kode dipilih. */}
        {isTwoPanel && activeLogTab && (
          <ResizablePanelGroup orientation="horizontal" className="flex-1 min-h-0 rounded-lg border bg-card overflow-hidden">
            {/* Ukuran panel WAJIB berupa string persen ("26%"), bukan angka.
                Di react-resizable-panels v4, nilai NUMBER diartikan PIXEL —
                `defaultSize={26}` berarti 26px, dan `maxSize={44}` mengunci
                panel kiri selebar 44px sehingga tampilannya rusak. Di v2/v3
                angka berarti persen; proyek ini memakai v4. */}
            {/* Panel kiri dilebarkan dari 26% karena kini memuat thumbnail
                foto + tiga baris teks; pada 26% kode produksi seperti
                `PO/001-LVU/09/2026/002` terpotong. */}
            <ResizablePanel defaultSize="32%" minSize="20%" maxSize="50%" className="min-w-0">
              <KodeProduksiList
                entries={kodeEntries}
                selected={selectedKodeNote}
                onSelect={selectKode}
                totalRows={allLogRows.length}
                totalQty={sumLogQty(allLogRows)}
              />
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="68%" minSize="40%" className="min-w-0">
              <div className="h-full min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
                {qrDemo && QrScanOutput && <Suspense fallback={null}><QrScanOutput stage={activeLogTab} selection={selectedKodeNote === null ? null : {
                  orderCode: selectedKodeNote,
                  clientCode: selectedKodeGroup?.clientProductionCode ?? null,
                  product: selectedKodeGroup?.product,
                }} /></Suspense>}
                {import.meta.env.DEV && !qrDemo && <Card data-qr-admin-light aria-label="Scan OUTPUT" className="shrink-0 space-y-1 p-3">
                  <h2 className="text-sm font-semibold">Scan OUTPUT</h2>
                  <p role="status" className="text-xs text-muted-foreground">Output QR belum tersedia di tabel ini. Catatan manual tetap tampil di bawah.</p>
                </Card>}
                <LogDashboardPanel
                  // Filter kini milik halaman (lihat selectKode yang
                  // mengosongkannya saat kode berganti), jadi `key` di sini
                  // bukan lagi yang mengatur reset — dipertahankan supaya
                  // state internal panel (jika kelak ditambah) tetap bersih
                  // antar kode.
                  key={`${activeLogTab}:${selectedKodeNote ?? 'semua'}`}
                  kind={LAPORAN_KIND_BY_TAB[activeLogTab]}
                  scopedRows={panelScopedRows}
                  targets={logTargets} holidays={logHolidays} metricsLoading={metricsLoading}
                  targetError={targetError} calendarError={calendarError} onRetryMetrics={reloadLogMetrics}
                  filters={panelFilters}
                  onFiltersChange={(next) =>
                    setLogFilters((prev) => ({ ...prev, [activeLogTab]: next }))
                  }
                  group={selectedKodeGroup}
                  searchQuery={searchQuery}
                  // Pencarian menyaring daftar Kode Produksi di panel kiri,
                  // yang punya halamannya sendiri — jadi halaman tabel ikut
                  // direset agar tidak mendarat di halaman yang sudah kosong.
                  onSearchChange={(value) => { setSearchQuery(value); setLogPage(1); }}
                  actions={
                    <button
                      onClick={
                        activeLogTab === 'sewing' ? () => onOpenSewingEntry?.()
                          : activeLogTab === 'kancing' ? () => onOpenKancingEntry?.()
                            : () => onOpenFinishingEntry?.()
                      }
                      className={cn(
                        'h-7 px-3 text-[11px] font-semibold text-white rounded-lg transition-colors',
                        activeLogTab === 'sewing' ? 'bg-primary hover:bg-primary/90'
                          : activeLogTab === 'kancing' ? 'bg-violet-500 hover:bg-violet-600'
                            : 'bg-emerald-500 hover:bg-emerald-600',
                      )}
                    >
                      ➕ Create
                    </button>
                  }
                />

                <LogTable
                  fillHeight
                  rows={panelTableRows}
                  picLabel={PIC_LABEL[LAPORAN_KIND_BY_TAB[activeLogTab]]}
                  photoTone={activeLogTab === 'sewing' ? 'blue' : activeLogTab === 'kancing' ? 'violet' : 'emerald'}
                  emptyText={
                    activeLogTab === 'sewing' ? 'Belum ada data jahitan'
                      : activeLogTab === 'kancing' ? 'Belum ada data pasang kancing'
                        : 'Belum ada data finishing'
                  }
                  page={logPage}
                  onPageChange={setLogPage}
                  pageSize={logPageSize}
                  onPageSizeChange={(size) => { setLogPageSize(size); setLogPage(1); }}
                  // Selected-row tools retain the existing editor role guard.
                  rowActions={canEditLog ? (row) => (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className={cn(T_ROW_BTN, 'text-slate-400 hover:bg-slate-100 hover:text-slate-700')}
                          title={PRODUCTION_LOG_EDIT_HINT}
                          aria-label={`Aksi untuk catatan ${row.produk || row.id}`}
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem
                          onClick={() => setEditTarget(row)}
                          className="text-[12px] gap-2"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Ubah
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => {
                            if (mayDelete) setDeleteSelection({
                              module: activeLogKind === 'jahit' ? 'sewing_records' : activeLogKind === 'kancing' ? 'kancing_records' : 'finishing_records',
                              ids: [row.id],
                            });
                          }}
                          className="text-[12px] gap-2 text-rose-600 focus:text-rose-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : undefined}
                />
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        )}

        {/* ALL — KANBAN VIEW (default tab ALL) */}
        {activeTab === 'all' && allView === 'board' && (
          <>
            <div className="production-kanban contents">
            <div className="mb-3 flex shrink-0 items-center gap-3">
              <div className="relative w-full max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Cari produksi" placeholder="Cari produk, kode produksi, atau client..." value={searchQuery} onChange={event => setSearchQuery(event.target.value)} className="h-8 rounded-lg pl-8 text-xs shadow-none" />
              </div>
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground" title="Request → Costing → Receive → Prepare → Cutting">7 tahap</span>
            </div>
            <div className="min-h-0 flex-1 overflow-x-auto pb-4" aria-label="Production Kanban board">
              <div className="grid h-full min-w-[1960px] grid-cols-7 grid-rows-1 items-stretch gap-3">
                {productionLifecycleSteps.map(col => {
                  const status = col.status;
                  const groups = kanbanGroups.filter(g => productionBoardStageForGroup(g, preparations, lifecycleStages) === status);
                  // Draft tampil di lane sesuai stage tersimpan, bukan selalu di Request:
                  // order yang sudah pindah tahap tidak boleh muncul sebagai draft Request.
                  const drafts = intakeOrders.filter(order => order.status === 'DRAFT'
                    && (lifecycleStages[order.id] ?? 'REQUEST') === status
                    && matchesPoJump(poJump, { orderId: order.id, code: order.productionCode })
                    && `${order.productionCode} ${order.clientProductionCode ?? ''} ${order.product} ${order.brand}`.toLowerCase().includes(searchQuery.toLowerCase()));
                  return <KanbanColumn key={JSON.stringify([status, searchQuery, poJump?.orderId, poJump?.code])} status={status} label={col.label} groups={groups} drafts={drafts} preparations={preparations} onOpen={setSelectedGroup}>
                    {col.status === 'REQUEST' && <>
                      <Button className="h-8 w-full justify-start gap-2 rounded-lg bg-background text-[11px] shadow-none" variant="outline" onClick={() => setOrderDialog({ mode: 'create', id: null })}>
                        <Plus className="h-3.5 w-3.5" /> Create New Order
                      </Button>
                      {intakeError && <div role="alert" className="text-xs text-destructive">{intakeError}<Button variant="ghost" size="sm" onClick={() => void reloadIntake()}>Coba lagi</Button></div>}
                    </>}
                  </KanbanColumn>;
                })}
              </div>
            </div>

            </div>
          </>
        )}

        {orderDialog?.mode === 'create' && <CreateOrderDetail
          actor={currentDisplayName} authorRole={profile.role}
          onClose={() => { setOrderDialog(null); void reloadIntake(); }}
          onStartProduction={async detail => {
            try { await startSavedProductionOrder(detail.id, currentDisplayName, workOrderSvc.pullFromProductionOrder); }
            finally { void reloadIntake(); }
          }}
          onSaved={(_detail, warning) => { showToast(warning ?? 'Order tersimpan di produksi.'); void refreshAfterOrderSave(true); }}
        />}
        {orderDialog && orderDialog.mode !== 'create' && <OrderEntryDialog
          open
          mode={orderDialog.mode}
          orderId={orderDialog.id}
          actor={currentDisplayName}
          onOpenChange={(open) => { if (!open) { setOrderDialog(null); void reloadIntake(); } }}
          onStartProduction={async (detail) => {
            try {
              await startSavedProductionOrder(detail.id, currentDisplayName, workOrderSvc.pullFromProductionOrder);
            } finally {
              void reloadIntake();
            }
          }}
          onSaved={(_detail, warning) => {
            showToast(warning ?? 'Order tersimpan di produksi.');
            void refreshAfterOrderSave();
          }}
        />}

        {/* PRODUCT NOTE FULL-SCREEN OVERLAY */}
        <Dialog open={selectedGroup !== null} onOpenChange={(open) => { if (!open) setSelectedGroup(null); }}>
          {/* Bounded overlay with separated identity, lifecycle and optional discussion surfaces.
              sm:max-w-none overrides the installed Dialog's responsive width cap. */}
          <DialogContent onEscapeKeyDown={event => { if (lifecycleBusy) event.preventDefault(); }} onPointerDownOutside={event => { if (lifecycleBusy) event.preventDefault(); }} className="flex h-[94dvh] min-h-0 max-h-[94dvh] overflow-hidden w-[98vw] max-w-none flex-col gap-3 border-0 bg-muted/90 p-3 shadow-none sm:max-w-none">
            <DialogTitle className="sr-only">Detail produksi {selectedGroup?.productNote}</DialogTitle>
            {selectedGroup && (
              <KanbanCardDetail
                sample={productionDesign(selectedGroup, preparations)}
                key={selectedGroup.productNote}
                lifecycleStage={lifecycleStage}
                lifecycleNavigation={<LifecycleStepper lifecycleCurrent={currentLifecycleStage} lifecycleSelected={lifecycleStage} busy={lifecycleBusy} onLifecycleSelect={(stage) => { if (!lifecycleBusy) setViewingStage({ group: selectedGroupSnapshot!, stage, current: currentLifecycleStage }); }} />}
                lifecycleActions={<div className="flex max-w-[300px] flex-col items-end gap-1">
                  <div className="flex items-center gap-2">
                    {canAdvanceProductionToCosting(currentLifecycleStage, EDIT_ANY_STAGE ? 'owner' : profile.role) && <Button
                      variant="secondary"
                      size="sm"
                      className="h-8 shrink-0 whitespace-nowrap text-[11px]"
                      disabled={stageBusy || lifecycleBusy}
                      onClick={() => { void advanceSelectedStage('COSTING'); }}
                    >
                      {stageBusy ? 'Memproses…' : 'Ajukan ke Costing'}
                    </Button>}
                    {canApproveProductionCosting(currentLifecycleStage, EDIT_ANY_STAGE ? 'owner' : profile.role) && <Button
                      variant="secondary"
                      size="sm"
                      className="h-8 shrink-0 whitespace-nowrap text-[11px]"
                      disabled={stageBusy}
                      onClick={() => { void advanceSelectedStage('RECEIVE'); }}
                    >
                      {stageBusy ? 'Memproses…' : 'ACC Costing'}
                    </Button>}
                    {canApproveProductionReceipt(currentLifecycleStage, EDIT_ANY_STAGE ? 'owner' : profile.role) && <Button
                      variant="secondary"
                      size="sm"
                      className="h-8 shrink-0 whitespace-nowrap text-[11px]"
                      disabled={stageBusy}
                      onClick={() => { void advanceSelectedStage('PREPARE'); }}
                    >
                      {stageBusy ? 'Memproses…' : 'ACC Penerimaan'}
                    </Button>}
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={toggleDiscussion}
                      aria-label={discussionOpen ? 'Sembunyikan diskusi' : 'Buka diskusi'}
                      title={discussionOpen ? 'Sembunyikan diskusi' : 'Buka diskusi'}
                      aria-pressed={discussionOpen}
                      aria-controls="kanban-discussion-panel"
                      className="h-8 w-8 shrink-0"
                    >
                      <MessageCircleMore className="h-4 w-4" />
                    </Button>
                  </div>
                  {stageError && <p role="alert" className="text-right text-[11px] leading-tight text-destructive">{stageError}</p>}
                </div>}
                newContent={(selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId) ? <OrderEntryDialog
                  key={selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId}
                  embedded open mode={EDIT_ANY_STAGE || currentLifecycleStage === 'REQUEST' ? 'edit' : 'view'} orderId={selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId}
                  onBusyChange={setLifecycleBusy}
                  actor={currentDisplayName}
                  onStartProduction={async (detail) => {
                    try { await startSavedProductionOrder(detail.id, currentDisplayName, workOrderSvc.pullFromProductionOrder); }
                    finally { void reloadIntake(); }
                  }}
                  onOpenChange={(open) => { if (!open) setSelectedGroup(null); }}
                  onSaved={(_detail, warning) => { setSelectedGroup(null); showToast(warning ?? 'Order tersimpan.'); void refreshAfterOrderSave(); }}
                /> : <p className="p-5 text-[13px]">Order sumber tidak tersedia untuk kartu legacy ini.</p>}
                group={selectedGroup}
                cuttingContent={(() => {
                  const orderId = selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId;
                  const hasSingleSource = orderId && selectedGroup.workOrders.every(wo => wo.sourceOrderId === orderId);
                  const preparation = preparations[orderId];
                  const canWriteCutting = PRODUCTION_LIFECYCLE_WRITE_ROLES.includes(profile.role);
                  const rows = selectedGroup.workOrders.map(wo => {
                    const plan = preparation?.plans.find(item => item.variationId === wo.sourceVariationId)?.plannedQuantity;
                    const actual = cuttingRecords.find(record => record.workOrderId === wo.id)?.totalCutting ?? null;
                    return {
                      id: wo.id,
                      variation: `${wo.warna || '—'} / ${wo.size || '—'}`,
                      plan: plan ?? '—',
                      planValue: plan ?? null,
                      actualValue: actual,
                    };
                  });
                  return <section aria-label="Cutting tersimpan" className="space-y-4">
                    <h3 className="text-sm font-semibold">Cutting</h3>
                    {canWriteCutting && <div className="mb-2">
                      <AppDatePicker id="cutting-entry-date" value={cuttingEntryDate}
                        aria-label="Tanggal cutting"
                        onChange={value => { setCuttingEntryDate(value); setCuttingDateTouched(true); }}
                        className="h-8 w-[190px] text-[12px] [&>input]:h-8 [&>input]:text-[12px] [&>button]:h-8" />
                    </div>}
                    <div className={BOM_TABLE_EMBEDDED}><DataTable variant="plain" columns={[
                      { key: 'variation', label: 'Warna / Size', width: '180px' },
                      { key: 'plan', label: 'Qty Planning', width: '120px' },
                      {
                        key: 'actualValue', label: 'Actual Cutting', width: '190px', minSize: 172,
                        render: (row: Record<string, unknown>) => {
                          const wo = selectedGroup.workOrders.find(item => item.id === String(row.id));
                          if (!wo) return <span>—</span>;
                          const planValue = (row.planValue as number | null) ?? null;
                          const stored = row.actualValue as number | null;
                          if (!canWriteCutting) return <span className="tabular-nums">{stored ?? '—'}</span>;
                          const editing = cuttingDraft[wo.id];
                          const draft = editing ?? (stored != null ? String(stored) : '');
                          // Simpan hanya muncul saat qty berubah; tanggal diatur sekali di atas tabel.
                          const qtyChanged = editing !== undefined && editing.trim() !== '' && editing !== (stored != null ? String(stored) : '');
                          const dirty = qtyChanged || cuttingDateTouched;
                          return <div className="flex items-center gap-1">
                            {/* defaultValue (uncontrolled): nilai tersimpan jadi key supaya
                                setiap ketikan tidak me-remount input dan fokus tidak hilang. */}
                            <Input key={`cutting-${wo.id}-${stored ?? ''}`} type="number" min={1} step={1} defaultValue={draft}
                              aria-label={`Actual cutting ${String(row.variation)}`}
                              onChange={event => setCuttingDraft(previous => ({ ...previous, [wo.id]: event.target.value }))}
                              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void saveCuttingActual(wo, planValue); } }}
                              className="h-8 w-20 text-right text-[12px]" />
                            {dirty && <Button type="button" size="sm" variant="outline" className="h-8 px-2 text-[11px]"
                              aria-label={`Simpan actual cutting ${String(row.variation)}`}
                              disabled={cuttingSaveId === wo.id}
                              onClick={() => { void saveCuttingActual(wo, planValue); }}>
                              {cuttingSaveId === wo.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Simpan'}
                            </Button>}
                          </div>;
                        },
                      },
                      {
                        key: 'difference', label: 'Selisih', width: '120px',
                        render: (row: Record<string, unknown>) => {
                          const wo = selectedGroup.workOrders.find(item => item.id === String(row.id));
                          const planValue = (row.planValue as number | null) ?? null;
                          const draftRaw = wo ? cuttingDraft[wo.id] : undefined;
                          const actualValue = draftRaw != null && draftRaw.trim() !== '' ? Number(draftRaw) : (row.actualValue as number | null);
                          if (planValue == null || actualValue == null || !Number.isFinite(actualValue)) return <span>—</span>;
                          const selisih = actualValue - planValue;
                          return <span className={selisih === 0 ? 'tabular-nums' : selisih > 0 ? 'tabular-nums text-blue-700' : 'tabular-nums text-destructive'}>{selisih > 0 ? `+${selisih}` : selisih}</span>;
                        },
                      },
                    ]} data={rows} />
                    {cuttingInputError && <p role="alert" className="px-2 pt-1 text-[11px] text-destructive">{cuttingInputError}</p>}
                    </div>
                    {!qrDemo && orderId && hasSingleSource && showQrLabelAdmin(profile.role) && <Suspense fallback={null}>
                      <QrCuttingAdmin key={orderId} orderId={isQrLabelAdmin(profile.role) ? orderId : undefined} currentCutting={currentLifecycleStage === 'CUTTING'} />
                    </Suspense>}
                    {qrDemo && QrCuttingLabels && <Suspense fallback={null}><QrCuttingLabels
                      key={selectedGroup.productNote}
                      orderCode={selectedGroup.productNote}
                      clientCode={selectedGroup.clientProductionCode}
                      product={selectedGroup.product}
                      variations={selectedGroup.workOrders.map(wo => ({
                        id: wo.sourceVariationId || wo.id,
                        color: wo.warna,
                        size: wo.size,
                        actual: getCuttingForWO(wo.id)?.totalCutting ?? null,
                      }))}
                    /></Suspense>}
                  </section>;
                })()}
                costingContent={(() => {
                  const orderId = selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId;
                  return orderId ? <CostingPanel orderId={orderId} /> : <p className="text-sm">Harga tidak tersedia: tautan order sumber legacy tidak ada.</p>;
                })()}
                receiveContent={(() => {
                  const orderId = selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId;
                  if (!orderId) return <p className="text-sm">Penerimaan material tidak didukung: tautan order sumber legacy tidak tersedia.</p>;
                  // Pencatatan milik tim gudang di halaman Receive Barang; step ini baca-saja.
                  return <ReceiveSummary key={orderId} orderId={orderId} clientName={selectedGroup.brand} onOpen={onOpenReceiveBarang} />;
                })()}
                preparationContent={(() => {
                  const orderId = selectedGroup.sourceOrderId ?? selectedGroup.workOrders[0]?.sourceOrderId;
                  if (!orderId) return <p className="text-sm">Preparation tidak didukung: tautan order sumber legacy tidak tersedia.</p>;
                  const value = preparations[orderId];
                  if (preparationErrors[orderId]) return <div role="alert" className="space-y-2 text-sm text-destructive"><p>{preparationErrors[orderId]}</p><Button variant="outline" onClick={() => setPreparationNonce(previous => previous + 1)}>Muat ulang Preparation</Button></div>;
                  if (!value) return <p role="status" className="text-sm">Memuat Preparation…</p>;
                  return <PreparationPanel key={`${orderId}-${value.revision}`} value={value} role={profile.role}
                    readOnly={(!EDIT_ANY_STAGE && currentLifecycleStage !== 'PREPARE') || !PRODUCTION_LIFECYCLE_WRITE_ROLES.includes(profile.role)}
                    people={preparationPeople}
                    submitting={stageBusy || lifecycleBusy}
                    onSubmitCutting={currentLifecycleStage === 'PREPARE' ? () => { void advanceSelectedStage('CUTTING'); } : undefined}
                    onRemnantsSaved={() => setPreparationNonce(previous => previous + 1)} />;
                })()}
                cuttingRecords={cuttingRecords}
                sewingRecords={sewingRecords}
                kancingRecords={kancingRecords}
                finishingRecords={finishingRecords}
                showDiscussion={discussionOpen}
                onCloseDiscussion={() => setDiscussionOpenFor(null)}
              />
            )}
          </DialogContent>
        </Dialog>

        {/* Dialog ubah + konfirmasi hapus baris log. Hanya bisa terbuka lewat
            aksi baris, dan aksi baris itu sendiri hanya dipasang untuk role
            owner/finance (`canEditLog`) — jadi keduanya tidak pernah muncul
            untuk role lain. */}
        {cuttingTarget && workOrders.find(wo => wo.id === cuttingTarget) && <CuttingEvidenceDialog
          key={cuttingTarget} workOrder={workOrders.find(wo => wo.id === cuttingTarget)!}
          defaultDate={cuttingEntryDate}
          onClose={() => setCuttingTarget(null)} onSave={evidence => handleEvidenceCutting(cuttingTarget, evidence)} />}
        <LogEntryDialog
          // `key` me-remount dialog setiap baris berganti, sehingga formulirnya
          // diisi ulang dari baris yang baru tanpa efek penyelarasan state.
          key={`log-edit-${editTarget?.id ?? 'none'}`}
          open={editTarget !== null}
          kind={activeLogKind ?? 'jahit'}
          row={editTarget}
          picOptions={logPicOptions}
          picLabel={activeLogKind ? PIC_LABEL[activeLogKind] : 'PIC'}
          onOpenChange={(next) => { if (!next) setEditTarget(null); }}
          onSaved={handleLogSaved}
        />

        {mayDelete && deleteSelection && <PermanentDeleteDialog
          open
          onOpenChange={(open) => { if (!open) setDeleteSelection(null); }}
          module={deleteSelection.module}
          ids={deleteSelection.ids}
          onDeleted={(result) => {
            setSelectedGroup(null);
            showToast(`Data berhasil dihapus permanen.${result.cleanupPending ? ' Lampiran menunggu pembersihan.' : ''}`);
            void refreshAfterDelete();
          }}
        />}

      </div>
    </div>
  );
}