import { ListSkeleton } from '@/components/ListSkeleton';
import { PageFallback } from '@/components/PageFallback';
import { PageActivity } from '@/components/Control/PageActivity';
import { PageActivityContext } from '@/contexts/PageActivityContext';
import { activityScope } from '@/lib/pageActivity';
import { myAccess } from '@/services/dashboardAccess';
import { allowed, financeDeskOnly, moduleLimit, routeView, type Access } from '@/lib/dashboardAccess';
import { ApprovalPanel } from '@/components/Control/ApprovalPanel';
import type { ApprovalRow } from '@/services/control';
import { DashboardAccessPage } from '@/pages/DashboardAccessPage';
import { lazy, Suspense, useState, useEffect, useMemo, useCallback } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import PublicReceiveForm from '@/pages/PublicReceiveForm';
import { cn, computeCutVsUpload, computeStatusStock } from '@/lib/utils';
import { clampPage, paginate } from '@/lib/pagination';
import { Landing } from '@/pages/Landing';
import ProductionMonitoring from '@/pages/ProductionMonitoring';
import SewingEntryForm from '@/pages/SewingEntryForm';
import FinishingEntryForm from '@/pages/FinishingEntryForm';
import InvoicingPage from '@/pages/InvoicingPage';
import { PlanningProduksiPage } from '@/pages/PlanningProduksiPage';
import { ComplainPenaltiPage } from '@/pages/ComplainPenaltiPage';
import { TargetJahitPage } from '@/pages/TargetJahitPage';
import { RegisterHargaPage } from '@/pages/RegisterHargaPage';
import { DeliveryPage } from '@/pages/DeliveryPage';
import { MaterialInventoryPage } from '@/pages/MaterialInventoryPage';
import { RegisterMaterialPage } from '@/pages/RegisterMaterialPage';
import { PancakeStockPage } from '@/pages/PancakeStockPage';
import { KategoriBiayaPage } from '@/pages/KategoriBiayaPage';
import { ExpensePage } from '@/pages/ExpensePage';
import { PettyCashPage } from '@/pages/PettyCashPage';
import { BankMutationsPage } from '@/pages/BankMutationsPage';
import { ContactPage } from '@/pages/ContactPage';
import { LaporanTargetJahitPage } from '@/pages/LaporanTargetJahitPage';
import StockMonitoringPage from '@/pages/StockMonitoringPage';
import { RekomendasiJahitPage } from '@/pages/RekomendasiJahitPage';
import ReceiveBarangPage from '@/pages/ReceiveBarangPage';
import ProfitLossPage from '@/pages/ProfitLossPage';
import { SamplingPage } from '@/pages/SamplingPage';
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/Layout/AppSidebar';
import { MobilePageTitleProvider, MobilePageTitleFallback } from '@/components/Layout/MobilePageTitle';
import { AuthGate } from '@/components/Auth/AuthGate';
import { TopBar } from '@/components/Layout/TopBar';
import { ViewTabs } from '@/components/Layout/ViewTabs';
import { Toolbar } from '@/components/Layout/Toolbar';
import { SearchBar } from '@/components/Layout/SearchBar';
import { DataTable } from '@/components/Table/DataTable';
import { DetailPanel } from '@/components/Panel/DetailPanel';
import { Toaster } from '@/components/ui/sonner';
import { CustomizeFieldModal } from '@/components/Modals/CustomizeFieldModal';
import { FilterModal } from '@/components/Modals/FilterModal';
import { GroupByModal } from '@/components/Modals/GroupByModal';
import { SortModal } from '@/components/Modals/SortModal';
import { RowHeightModal } from '@/components/Modals/RowHeightModal';
import { ConditionalColorModal } from '@/components/Modals/ConditionalColorModal';
import { DateRangeModal } from '@/components/Modals/DateRangeModal';
import { AddViewModal } from '@/components/Modals/AddViewModal';
import { notify } from '@/lib/notify';
import { useAuth } from '@/contexts/AuthContext';
import { canPermanentlyDelete } from '@/lib/permissions';
import { PermanentDeleteDialog, PermanentDeleteCleanupDialog } from '@/components/Modals/PermanentDeleteDialog';
import { Button } from '@/components/ui/button';
import type { PermanentDeleteResult, PermanentDeletionModule } from '@/types/permanentDeletion';
import { viewConfig } from '@/data/mockData';
import * as targetJahitSvc from '@/services/targetJahit';
import * as registerPenjahitSvc from '@/services/registerPenjahit';
import * as daftarLiburSvc from '@/services/daftarLibur';
import { supabase } from '@/lib/supabase';
import { isQrOperatorAvailable } from '@/services/qrOperatorApp';
import { QR_CUSTOMER_PATH, QrCustomerRoute } from '@/pages/qrCustomerRoute';
import { PublicScanRoute, publicScanTokenFromPath } from '@/pages/publicScanRoute';
import type { ModuleId, PoJump, ViewTabSettings, ModuleViews } from '@/types';

const QR_OPERATOR_PATH = '/qr-operator';
const QrOperator = import.meta.env.DEV || isQrOperatorAvailable() ? lazy(() => import('@/pages/QrOperatorPage')) : null;
const QrPrototype = import.meta.env.DEV ? lazy(() => import('@/pages/QrPrototype')) : null;
type ModalType = 'customize' | 'filter' | 'dateRange' | 'group' | 'sort' | 'rowHeight' | 'condColor' | 'addView' | null;

/** Pesan dari App memakai notifikasi yang sama dengan halaman lain. */
const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => notify[type](message);

function makeDefaultSettings(moduleId: ModuleId): ViewTabSettings {
  const config = viewConfig[moduleId];
  const allIndices = config.columns.map((_, i) => i);
  return {
    visibleColumns: [...allIndices],
    columnOrder: [...allIndices],
    columnWidths: {},
    columnNotes: [],
    columnRenames: [],
    columnSources: [],
    filters: [],
    groups: [],
    sorts: [],
    rowHeight: 'medium',
    condColors: [],
  };
}

const GudangPage = lazy(() => import('@/pages/GudangPage'));

export default function App() {
  // Form penerimaan barang bertoken: dibuka dari HP gudang tanpa login.
  const { pathname } = useLocation();
  const [qrUnresolved, setQrUnresolved] = useState(false);
  if (!qrUnresolved && QrCustomerRoute && pathname === QR_CUSTOMER_PATH) {
    return <Suspense fallback={null}><QrCustomerRoute /></Suspense>;
  }
  if (!qrUnresolved && PublicScanRoute && publicScanTokenFromPath(pathname) !== null) {
    return <Suspense fallback={null}><PublicScanRoute /></Suspense>;
  }
  if (!qrUnresolved && pathname.startsWith('/terima/') && pathname !== '/terima/') {
    return <PublicReceiveForm key={pathname} token={pathname.split('/')[2]} />;
  }
  return <><AuthGate><AccessGate qrUnresolved={qrUnresolved} setQrUnresolved={setQrUnresolved} /></AuthGate><Toaster /></>;
}

function AccessGate(props: { qrUnresolved: boolean; setQrUnresolved: (value:boolean) => void }) {
  const { profile, signOut } = useAuth();
  const { pathname } = useLocation();
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof myAccess>> | null>();
  useEffect(() => {
    let request = 0;
    const refresh = async () => {
      const key = ++request;
      const next = await myAccess().catch(() => null);
      if (key === request) setSnapshot(next);
    };
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { request++; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [profile.id]);
  if (snapshot === undefined) return <p className="p-6 text-sm" role="status">Memeriksa akses…</p>;
  if (!snapshot || snapshot.id !== profile.id || snapshot.role !== profile.role) return (
    <div className="space-y-3 p-6 text-sm"><p role="alert">Akses tidak dapat diverifikasi.</p>
      <Button onClick={() => window.location.reload()}>Muat ulang</Button> <Button variant="outline" onClick={signOut}>Keluar</Button>
    </div>
  );
  if ((snapshot.isGudang || !props.qrUnresolved) && /^\/gudang\/?$/.test(pathname)) {
    return <Suspense fallback={null}><GudangPage key={profile.id} access={snapshot} /></Suspense>;
  }
  if (snapshot.isGudang) return <Navigate to="/gudang" replace />;
  return <AuthenticatedApp key={profile.id} access={snapshot} {...props} />;
}

function AuthenticatedApp({ access, qrUnresolved, setQrUnresolved }: {
  access: Access;
  qrUnresolved: boolean;
  setQrUnresolved: (unresolved: boolean) => void;
}) {
  const { profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qrOperatorRoute = QrOperator !== null && location.pathname === QR_OPERATOR_PATH;
  // Browser Back/Forward cannot unmount the station while a receipt is unresolved.
  useEffect(() => {
    if (qrUnresolved && !qrOperatorRoute) navigate(QR_OPERATOR_PATH, { replace: true });
  }, [qrUnresolved, qrOperatorRoute, navigate]);
  const qrParams = new URLSearchParams(location.search);
  const qrEnabled = QrPrototype !== null && location.pathname === '/' && qrParams.get('prototype') === 'qr';
  const qrPage = qrEnabled ? qrParams.get('qr') : null;
  const qrActive = qrEnabled && qrPage !== 'closed' && qrPage !== 'contact';
  const qrContact = qrEnabled && qrPage === 'contact';
  const qrOperatorActive = qrUnresolved || qrOperatorRoute;
  const canDelete = canPermanentlyDelete(profile.role);
  const [deleteRequest, setDeleteRequest] = useState<{ module: PermanentDeletionModule; ids: readonly string[] } | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'app' | 'landing'>('app');
  const [currentViewState, setCurrentViewState] = useState<ModuleId>('production-monitoring');
  // Old team and personal bookmarks open the same guarded report as the sidebar.
  const route = routeView(location.pathname, '');
  const diLaporan = route === 'laporan-target-jahit';
  const diKeuangan = financeDeskOnly(route);
  const diSampling = location.pathname === '/sampling';
  const [samplingUnresolved, setSamplingUnresolved] = useState(false);
  const currentView: ModuleId = qrContact ? 'contact' : diKeuangan ? route : diLaporan ? 'laporan-target-jahit' : currentViewState === 'order-entry' ? 'production-monitoring' : currentViewState;
  const activeView = qrUnresolved ? 'qr-operator' : samplingUnresolved ? 'sampling'
    : location.pathname === QR_OPERATOR_PATH && !QrOperator ? currentView
    : routeView(location.pathname, qrActive ? 'qr-prototype' : currentView);
  const canOpen = useCallback((id: string) => allowed(access, id), [access]);
  const productionLimit = moduleLimit(access, 'production-monitoring');
  const receiveLimit = moduleLimit(access, 'receive-barang');
  const expenseLimit = moduleLimit(access, 'expense');
  const denied = !canOpen(activeView) || (productionLimit === 'view' && ['order-entry', 'sewing-entry', 'finishing-entry'].includes(activeView));
  const [activityVisible, setActivityVisible] = useState(false);
  const activity = denied ? null : activityScope(activeView,profile.role);
  const closeActivity = useCallback(() => {
    setActivityVisible(false);
    document.querySelector<HTMLButtonElement>('button[aria-label="Activity Log"]')?.focus();
  }, []);
  const showActivity = !!activity && activityVisible;
  const activityControls = useMemo(() => ({
    visible: !!activity,
    open: showActivity,
    toggle: () => setActivityVisible(v => !v),
  }), [activity, showActivity]);
  useEffect(() => {
    if (!showActivity) return;
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"][data-state="open"], [role="listbox"], [role="alertdialog"]')) closeActivity();
    }
    window.addEventListener('keydown',onEscape);
    return () => window.removeEventListener('keydown',onEscape);
  }, [showActivity,closeActivity]);
  const controlPage = activeView === 'approval-center';
  const accessPage = activeView === 'atur-akses' || controlPage;
  const [approvalJump, setApprovalJump] = useState<ApprovalRow | null>(null);
  const warehouse = !qrUnresolved && !samplingUnresolved && /^\/terima\/?$/.test(location.pathname);
  const [currentViewTab, setCurrentViewTab] = useState(0);
  /** Order yang harus dipilih otomatis saat halaman Receive Barang dibuka dari kartu. */
  const [receiveTarget, setReceiveTarget] = useState<string | null>(null);
  const [activeSubModule, setActiveSubModule] = useState<ModuleId>('register-jahit');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [modalOpen, setModalOpen] = useState<ModalType>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelRow, setPanelRow] = useState<Record<string, unknown> | null>(null);
  const [isAddingNew, setIsAddingNew] = useState(false);

  const [dateField, setDateField] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sidebarRenames, _setSidebarRenames] = useState<Record<string, string>>({});
  const [moduleViews, setModuleViews] = useState<Record<string, ModuleViews>>({});

  const getModuleViews = useCallback((moduleId: ModuleId): ModuleViews => {
    if (moduleViews[moduleId]) return moduleViews[moduleId];
    return {
      views: [{ name: 'All Data', icon: 'LayoutList' }],
      tabSettings: { 0: makeDefaultSettings(moduleId) },
    };
  }, [moduleViews]);

  const getSettings = useCallback((moduleId: ModuleId, tabIndex: number): ViewTabSettings => {
    const mv = getModuleViews(moduleId);
    return mv.tabSettings[tabIndex] || makeDefaultSettings(moduleId);
  }, [getModuleViews]);

  const updateModuleViews = useCallback((moduleId: ModuleId, updater: (prev: ModuleViews) => ModuleViews) => {
    setModuleViews((prev) => {
      const current = prev[moduleId] || {
        views: [{ name: 'All Data', icon: 'LayoutList' }],
        tabSettings: { 0: makeDefaultSettings(moduleId) },
      };
      return { ...prev, [moduleId]: updater(current) };
    });
  }, []);

  const updateSettings = useCallback((moduleId: ModuleId, tabIndex: number, updater: (prev: ViewTabSettings) => ViewTabSettings) => {
    updateModuleViews(moduleId, (prev) => ({
      ...prev,
      tabSettings: {
        ...prev.tabSettings,
        [tabIndex]: updater(prev.tabSettings[tabIndex] || makeDefaultSettings(moduleId)),
      },
    }));
  }, [updateModuleViews]);

  const isPipelineView = denied || warehouse || accessPage || diSampling || samplingUnresolved || qrOperatorActive || qrActive || currentView === 'production-monitoring' || currentView === 'sewing-entry' || currentView === 'finishing-entry';
  const mv = isPipelineView ? { views: [], tabSettings: {} } : getModuleViews(currentView);
  const settings = isPipelineView ? makeDefaultSettings('production-monitoring') : getSettings(currentView, currentViewTab);
  const isCombinedView = !isPipelineView && currentView === 'production-data';
  const effectiveModule = isPipelineView ? 'production-monitoring' : (isCombinedView ? activeSubModule : currentView);
  const config = isPipelineView ? viewConfig['production-monitoring'] : viewConfig[effectiveModule];

  const [tableData, setTableData] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    if (isPipelineView) { setTableData([]); return; }
    async function fetchModuleData() {
      let rows: Record<string, unknown>[] = [];
      switch (effectiveModule) {
        case 'selesai-jahit': {
          const { data: wo } = await supabase.from('work_orders').select('*').order('created_at', { ascending: false });
          if (wo) rows = wo as Record<string, unknown>[];
          break;
        }
        case 'target-jahit': {
          const { data } = await targetJahitSvc.fetchAll();
          if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
          break;
        }
        case 'register-jahit': {
          const { data: wo } = await supabase.from('work_orders').select('*').order('created_at', { ascending: false });
          if (wo) rows = wo as Record<string, unknown>[];
          break;
        }
        case 'daftar-libur': {
          const { data } = await daftarLiburSvc.fetchAll();
          if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
          break;
        }
        case 'register-penjahit': {
          const { data } = await registerPenjahitSvc.fetchAll();
          if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
          break;
        }
        case 'master-product': {
          const { data } = await supabase.from('master_products').select('*').order('id');
          if (data) rows = data as Record<string, unknown>[];
          break;
        }
        case 'raw-monitoring': {
          const { data } = await supabase.from('raw_product_monitoring').select('*').order('id');
          if (data) rows = data as Record<string, unknown>[];
          break;
        }
        case 'master-import': {
          const { data } = await supabase.from('master_imports').select('*').order('id');
          if (data) rows = data as Record<string, unknown>[];
          break;
        }
        default: break;
      }
      setTableData(rows);
    }
    fetchModuleData();
  }, [effectiveModule, isPipelineView]);

  const refetchTableData = useCallback(() => {
    if (!isPipelineView) {
      const fetchFresh = async () => {
        let rows: Record<string, unknown>[] = [];
        switch (effectiveModule) {
          case 'target-jahit': {
            const { data } = await targetJahitSvc.fetchAll();
            if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
            break;
          }
          case 'daftar-libur': {
            const { data } = await daftarLiburSvc.fetchAll();
            if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
            break;
          }
          case 'register-penjahit': {
            const { data } = await registerPenjahitSvc.fetchAll();
            if (data) rows = data.map(r => ({ ...r })) as unknown as Record<string, unknown>[];
            break;
          }
          case 'selesai-jahit': case 'register-jahit': {
            const { data: wo } = await supabase.from('work_orders').select('*').order('created_at', { ascending: false });
            if (wo) rows = wo as Record<string, unknown>[];
            break;
          }
          case 'master-product': {
            const { data } = await supabase.from('master_products').select('*').order('id');
            if (data) rows = data as Record<string, unknown>[];
            break;
          }
          case 'raw-monitoring': {
            const { data } = await supabase.from('raw_product_monitoring').select('*').order('id');
            if (data) rows = data as Record<string, unknown>[];
            break;
          }
          case 'master-import': {
            const { data } = await supabase.from('master_imports').select('*').order('id');
            if (data) rows = data as Record<string, unknown>[];
            break;
          }
        }
        setTableData(rows);
      };
      return fetchFresh();
    }
  }, [effectiveModule, isPipelineView]);

  const data = isPipelineView ? [] : tableData;

  const processedData = useMemo(() => {
    let result: Record<string, unknown>[] = data.map((row) => {
      const cutVsUpload = computeCutVsUpload(row);
      return { ...row, cutVsUpload, statusStock: computeStatusStock({ ...row, cutVsUpload }) };
    });
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter((row) => Object.values(row).some((v) => String(v).toLowerCase().includes(q)));
    }
    if (settings.filters.length > 0) {
      result = result.filter((row) =>
        settings.filters.every((f) => {
          const val = String(row[f.field] || '').toLowerCase();
          const search = f.value.toLowerCase();
          if (f.operator === 'contains') return val.includes(search);
          if (f.operator === 'equals') return val === search;
          if (f.operator === 'starts') return val.startsWith(search);
          if (f.operator === 'ends') return val.endsWith(search);
          return true;
        })
      );
    }
    if (dateFrom || dateTo) {
      const field = dateField || 'tanggal';
      result = result.filter((row) => {
        const val = String(row[field] || '');
        if (!val) return false;
        const rowDate = new Date(val + 'T00:00:00');
        if (isNaN(rowDate.getTime())) return true;
        if (dateFrom) { const from = new Date(dateFrom + 'T00:00:00'); if (rowDate < from) return false; }
        if (dateTo) { const to = new Date(dateTo + 'T23:59:59'); if (rowDate > to) return false; }
        return true;
      });
    }
    if (settings.sorts.length > 0) {
      result.sort((a, b) => {
        for (const s of settings.sorts) {
          const aVal = a[s.field] || '';
          const bVal = b[s.field] || '';
          if (aVal < bVal) return s.dir === 'asc' ? -1 : 1;
          if (aVal > bVal) return s.dir === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }
    return result;
  }, [data, searchQuery, settings.filters, settings.sorts, dateField, dateFrom, dateTo]);

  const safePage = clampPage(currentPage, processedData.length, pageSize);
  const paginatedData = useMemo(
    () => paginate(processedData, safePage, pageSize),
    [processedData, safePage, pageSize],
  );

  const displayColumns = useMemo(() => {
    const orderedIndices = settings.columnOrder.length > 0
      ? settings.columnOrder.filter((i) => settings.visibleColumns.includes(i))
      : settings.visibleColumns;
    return orderedIndices.map((i) => {
      const col = config.columns[i];
      if (!col) return null;
      const customWidth = settings.columnWidths[col.key];
      const rename = settings.columnRenames.find((r) => r.columnKey === col.key);
      const displayLabel = rename?.customName || col.label;
      const note = settings.columnNotes.find((n) => n.columnKey === col.key);
      const source = settings.columnSources.find((s) => s.columnKey === col.key);
      return {
        ...col,
        width: customWidth ? `${customWidth}px` : col.width,
        label: displayLabel,
        _note: note?.note,
        _source: source,
        _originalIndex: i,
      };
    }).filter(Boolean) as Array<typeof config.columns[0] & { width: string; label: string; _note?: string; _source?: import('@/types').ColumnSource; _originalIndex: number }>;
  }, [settings.columnOrder, settings.visibleColumns, settings.columnWidths, settings.columnRenames, settings.columnNotes, settings.columnSources, config.columns]);

  const handleSwitchView = useCallback((view: string) => {
    if (qrUnresolved) {
      showToast('Selesaikan pencatatan QR yang belum terverifikasi sebelum pindah halaman.', 'error');
      return;
    }
    if (samplingUnresolved) {
      showToast('Selesaikan atau lepaskan operasi Sampling yang belum terverifikasi sebelum pindah halaman.', 'error');
      return;
    }
    if (!canOpen(view)) { showToast('Tidak ada akses ke modul ini.', 'error'); return; }
    if (financeDeskOnly(view)) { navigate(`/${view}${location.search === '?login=1' ? location.search : ''}`); return; }
    if (view === 'approval-center') { navigate(`/${view}`); return; }
    if (view === 'atur-akses') { navigate('/atur-akses'); return; }
    if (view === 'qr-operator') {
      if (QrOperator && !qrOperatorRoute) navigate(QR_OPERATOR_PATH);
      return;
    }
    if (view === 'qr-prototype') {
      if (qrEnabled) {
        setCurrentViewState('production-monitoring');
        navigate('/?prototype=qr');
      }
      return;
    }
    if (view === 'sampling') {
      navigate('/sampling');
      setCurrentViewState('production-monitoring');
      return;
    }
    if (view === 'dashboard' || view === 'reports' || view === 'settings') {
      showToast('Halaman ini belum tersedia.', 'info');
      return;
    }
    if (view === 'laporan-target-jahit') {
      navigate('/laporan');
    } else if (qrEnabled && view === 'contact') {
      if (!qrContact) navigate('/?prototype=qr&qr=contact');
    } else if (qrActive || qrContact) {
      navigate('/?prototype=qr&qr=closed');
    } else if (accessPage || warehouse || diLaporan || diKeuangan || diSampling || location.pathname === QR_OPERATOR_PATH) {
      navigate('/');
    }
    if (view === 'invoicing') {
      setCurrentViewState(view as ModuleId);
      setCurrentViewTab(0);
      setCurrentPage(1);
      setSelectedRows(new Set());
      setSearchQuery('');
      setDateFrom('');
      setDateTo('');
      setDateField('');
      setPanelOpen(false);
      return;
    }
    if (view !== 'laporan-target-jahit' && !(qrEnabled && view === 'contact')) {
      setCurrentViewState(view as ModuleId);
    }
    setCurrentViewTab(0);
    setCurrentPage(1);
    setSelectedRows(new Set());
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setDateField('');
    setPanelOpen(false);
    if (view === 'production-data') setActiveSubModule('register-jahit');
  }, [canOpen, accessPage, warehouse, location.pathname, location.search, navigate, diKeuangan, diLaporan, diSampling, samplingUnresolved, qrEnabled, qrActive, qrContact, qrOperatorRoute, qrUnresolved]);

  /**
   * Niat lompat dari nomor PO di Register Harga.
   *
   * Halaman aktif disimpan `currentView`; state ini menyertakan MUATAN yang
   * tidak bisa dibawa `handleSwitchView` (yang hanya menerima id view). Karena
   * tiap halaman dirender kondisional (`currentView === 'x' && <Page />`),
   * komponen tujuan ter-mount ULANG setiap lompatan — jadi ia boleh menyemai
   * state awalnya dari sini tanpa risiko menimpa ketikan user sebelumnya.
   *
   * Dibersihkan saat user pindah lewat sidebar, supaya filter PO tidak
   * tertinggal dan menyaring halaman yang dibuka dengan cara biasa.
   */
  const [poJump, setPoJump] = useState<PoJump | null>(null);

  const openPoIn = useCallback((target: ModuleId, jump: PoJump) => {
    setPoJump(jump);
    handleSwitchView(target);
  }, [handleSwitchView]);

  const clearPoJump = useCallback(() => setPoJump(null), []);

  /**
   * Navigasi lewat sidebar.
   *
   * Berbeda dari `openPoIn`: pindah halaman dengan cara biasa berarti user
   * TIDAK ingin filter PO terbawa, jadi muatannya dibersihkan lebih dulu.
   * Tanpa ini, filter dari lompatan sebelumnya akan diam-diam menyaring
   * halaman yang baru dibuka — daftar pendek tanpa sebab yang jelas.
   */
  const handleSidebarSwitch = useCallback((view: string) => {
    setPoJump(null);
    setApprovalJump(null);
    handleSwitchView(view);
  }, [handleSwitchView]);

  const handleSubTabChange = useCallback((sub: ModuleId) => {
    setActiveSubModule(sub);
    setCurrentPage(1);
    setSelectedRows(new Set());
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setDateField('');
    setPanelOpen(false);
  }, []);

  const handleSubTabChangeString = useCallback((id: string) => {
    handleSubTabChange(id as ModuleId);
  }, [handleSubTabChange]);

  const handleToggleRow = useCallback((id: number) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(() => {
    setSelectedRows((prev) => {
      if (prev.size === paginatedData.length) return new Set();
      return new Set(paginatedData.map((r) => r.id as number));
    });
  }, [paginatedData]);

  const handleViewDetail = useCallback((id: number) => {
    const row = data.find((r) => r.id === id);
    if (row) {
      setPanelRow(row);
      setIsAddingNew(false);
      setPanelOpen(true);
    }
  }, [data]);

  const handleEditDetail = useCallback((id: number) => {
    const row = data.find((r) => r.id === id);
    if (row) {
      setPanelRow(row);
      setIsAddingNew(false);
      setPanelOpen(true);
    }
  }, [data]);

  const deletionModule: PermanentDeletionModule | null = ({
    'selesai-jahit': 'work_orders',
    'register-jahit': 'work_orders',
    'target-jahit': 'target_jahit',
    'daftar-libur': 'daftar_libur',
    'register-penjahit': 'register_penjahit',
    'master-product': 'master_products',
    'raw-monitoring': 'raw_product_monitoring',
    'master-import': 'master_imports',
  } as Partial<Record<ModuleId, PermanentDeletionModule>>)[effectiveModule] ?? null;

  const openPermanentDelete = (ids: readonly string[]) => {
    if (!canDelete || !deletionModule || ids.length === 0) return;
    setDeleteRequest({ module: deletionModule, ids: [...ids] });
  };
  const handleDeleteRow = (id: number) => openPermanentDelete([String(id)]);
  const handleDeleted = async (result: PermanentDeleteResult) => {
    if (panelRow && result.deletedIds.includes(String(panelRow.id))) {
      setPanelOpen(false);
      setPanelRow(null);
    }
    setSelectedRows(new Set());
    setDeleteRequest(null);
    await refetchTableData();
    const tertunda = result.cleanupPending > 0 || result.cleanupError !== null;
    showToast(
      tertunda
        ? `${result.deletedIds.length} data dihapus permanen. Pembersihan lampiran masih tertunda.`
        : `${result.deletedIds.length} data dihapus permanen.`,
      'success',
    );
    // Status pembersihan tidak lagi menetap di dasar halaman; dialog dibuka
    // hanya saat memang ada pekerjaan tertunda.
    if (tertunda) setCleanupOpen(true);
  };

  const handleAddNew = useCallback(() => {
    if (!config.editable) {
      showToast('Tabel ini hanya bisa dibaca.', 'error');
      return;
    }
    setPanelRow({});
    setIsAddingNew(true);
    setPanelOpen(true);
  }, [config.editable]);

  const handleSaveData = useCallback(async (formData: Record<string, unknown>) => {
    let error: Error | null = null;
    if (isAddingNew) {
      switch (effectiveModule) {
        case 'target-jahit': {
          const { error: e } = await targetJahitSvc.create(formData as any);
          error = e;
          break;
        }
        case 'daftar-libur': {
          const { error: e } = await daftarLiburSvc.create(formData as any);
          error = e;
          break;
        }
        case 'register-penjahit': {
          const { error: e } = await registerPenjahitSvc.create(formData as any);
          error = e;
          break;
        }
        default: {
          const { error: e } = await supabase.from('work_orders').insert(formData);
          error = e;
        }
      }
    } else if (panelRow) {
      const id = panelRow.id as string | number;
      switch (effectiveModule) {
        case 'selesai-jahit': case 'register-jahit': {
          const { error: e } = await supabase.from('work_orders').update(formData).eq('id', String(id));
          error = e;
          break;
        }
        case 'target-jahit': {
          const { error: e } = await targetJahitSvc.update(Number(id), formData as any);
          error = e;
          break;
        }
        case 'daftar-libur': {
          const { error: e } = await daftarLiburSvc.update(Number(id), formData);
          error = e;
          break;
        }
        case 'register-penjahit': {
          const { error: e } = await registerPenjahitSvc.update(Number(id), formData as any);
          error = e;
          break;
        }
        default: {
          const { error: e } = await supabase.from('work_orders').update(formData).eq('id', String(id));
          error = e;
        }
      }
    }
    if (error) {
      notify.error(error, 'Data gagal disimpan.');
    } else {
      showToast(isAddingNew ? 'Data ditambahkan.' : 'Data disimpan.', 'success');
      setPanelOpen(false);
      refetchTableData();
    }
  }, [effectiveModule, isAddingNew, panelRow, refetchTableData]);

  const handleRefresh = useCallback(() => {
    refetchTableData();
    showToast('Data dimuat ulang.', 'success');
  }, [refetchTableData]);

  const handleExport = useCallback(() => {
    showToast('Exporting to CSV...', 'success');
    setTimeout(() => showToast('CSV exported successfully!', 'success'), 1000);
  }, []);

  const handleImport = useCallback(() => {
    showToast('Import feature coming soon!', 'info');
  }, []);

  const handleCreateView = useCallback((name: string) => {
    updateModuleViews(currentView, (prev) => {
      const newIndex = prev.views.length;
      return {
        ...prev,
        views: [...prev.views, { name, icon: 'LayoutList' }],
        tabSettings: {
          ...prev.tabSettings,
          [newIndex]: makeDefaultSettings(currentView),
        },
      };
    });
    setCurrentViewTab(mv.views.length);
    showToast(`View "${name}" created!`, 'success');
  }, [currentView, updateModuleViews, mv.views.length]);

  if (warehouse && !denied) return <ReceiveBarangPage key={receiveLimit} readOnly={receiveLimit === 'view'} />;

  return (
    <>
      {viewMode === 'landing' && <Landing onEnterApp={() => setViewMode('app')} />}
      {viewMode === 'app' && (
          <SidebarProvider data-qr-contact-shell={qrContact || undefined} className={cn('h-dvh min-h-0 overflow-hidden', qrContact && 'bg-background text-foreground')}>
            <AppSidebar
              canOpen={canOpen}
              currentView={controlPage ? activeView : accessPage ? 'atur-akses' : qrOperatorActive ? 'qr-operator' : qrActive ? 'qr-prototype' : currentView}
              onSwitchView={handleSidebarSwitch}
              renames={sidebarRenames}
              samplingActive={diSampling || samplingUnresolved}
              samplingUnresolved={samplingUnresolved}
              qrOperatorEnabled={QrOperator !== null}
              qrUnresolved={qrUnresolved}
              qrPrototypeLabel={qrEnabled && canOpen('qr-operator') ? 'Stasiun QR (Demo)' : undefined}
              subtitle={qrContact ? 'Contact' : undefined}
              roleTitle={access.title}
            />
            <SidebarInset data-workspace="" className="min-h-0 overflow-hidden">
              {/* Bilah atas 64px berisi breadcrumb "Dashboard > …" DIHAPUS
                  (2026-09-29) atas permintaan user. Judul halaman sudah ada di
                  header tiap halaman, jadi bilah itu hanya memakan tinggi dan
                  menambah padding kiri-kanan di atas padding halaman sendiri.

                  Bar mobile `h-11` berisi SidebarTrigger juga dihapus: di mobile
                  sidebar tetap dirender sebagai `Sheet`, tetapi pembukanya kini
                  judul halaman sendiri lewat `MobilePageTitle` (lihat
                  `components/Layout/MobilePageTitle.tsx`). Halaman tanpa judul
                  memakai baris fallback ringkas di bawah, dan baris itu hilang
                  begitu ada judul yang terpasang — tidak pernah dobel. Desktop
                  tetap rail ikon 64px tanpa toggle. */}
              <MobilePageTitleProvider>
                <MobilePageTitleFallback />
                {/* Pembungkus ini SENGAJA tanpa padding: setiap halaman sudah punya
                    `px-6 pt-3` sendiri. Dulu di sini ada `p-4 pt-0`, yang berarti
                    padding pembungkus (16px) DITAMBAHKAN di atas padding halaman —
                    total 48px kiri-kanan saat halaman masih memakai `px-8`. Itu
                    sumber utama ruang kosong yang dikeluhkan user. `gap-4` juga
                    dihapus: anak-anaknya (TopBar, ViewTabs, Toolbar, SearchBar,
                    DataTable) memang dirancang menempel, bukan berjarak. */}
                <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                <PageActivityContext.Provider value={activityControls}>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
                {denied ? <p className="p-6 text-sm" role="alert">Tidak ada akses ke modul ini. Pilih modul lain dari menu.</p>
                  : activeView === 'approval-center' ? <ApprovalPanel key={profile.id} onOpen={item => {
                    setApprovalJump(item);
                    if (item.kind === 'COSTING') openPoIn('production-monitoring', { orderId:item.id, code:item.ref });
                    else handleSwitchView(item.kind === 'STOCK' ? 'material-inventory' : 'expense');
                  }} />
                  : accessPage ? <DashboardAccessPage />
                  : (qrUnresolved || (qrOperatorRoute && !samplingUnresolved)) && QrOperator ? (
                  <Suspense fallback={<PageFallback title="Stasiun QR" />}>
                    <QrOperator onUnresolvedChange={setQrUnresolved} />
                  </Suspense>
                ) : (diSampling || samplingUnresolved) ? <SamplingPage canOpenRegister={allowed(access, 'master-product')} registerAccess={moduleLimit(access, 'master-product')} onUnresolvedChange={setSamplingUnresolved} readOnly={access.rules.sampling === 'view'} /> : qrActive && QrPrototype ? (
                  <Suspense fallback={<ListSkeleton className="p-3" />}>
                    <QrPrototype />
                  </Suspense>
                ) : <>
                {/* All views rendered inside consistent wrapper */}
                {currentView === 'sewing-entry' && <SewingEntryForm onBack={() => setCurrentViewState('production-monitoring')} />}
                {currentView === 'finishing-entry' && <FinishingEntryForm onBack={() => setCurrentViewState('production-monitoring')} />}
                {currentView === 'production-monitoring' && (
                  <ProductionMonitoring
                    key={productionLimit}
                    readOnly={productionLimit === 'view'}
                    allowDelete={productionLimit === 'full'}
                    deliveryAccess={moduleLimit(access, 'delivery')}
                    qrDemo={qrEnabled}
                    poJump={poJump}
                    onClearPoJump={clearPoJump}
                    onOpenSewingEntry={() => setCurrentViewState('sewing-entry')}
                    onOpenFinishingEntry={() => setCurrentViewState('finishing-entry')}
                    onOpenReceiveBarang={(orderId) => { if (!canOpen('receive-barang')) { showToast('Tidak ada akses ke modul ini.', 'error'); return; } setReceiveTarget(orderId); setCurrentViewState('receive-barang'); }}
                  />
                )}
                {currentView === 'invoicing' && (
                  <InvoicingPage poJump={poJump} onClearPoJump={clearPoJump} access={moduleLimit(access, 'invoicing')} />
                )}
                {currentView === 'planning-produksi' && <PlanningProduksiPage access={moduleLimit(access, 'planning-produksi')} />}
                {currentView === 'rekomendasi-jahit' && <RekomendasiJahitPage access={moduleLimit(access, 'rekomendasi-jahit')} />}
                {currentView === 'complain-penalti' && <ComplainPenaltiPage access={moduleLimit(access, 'complain-penalti')} />}
                {currentView === 'target-jahit' && <TargetJahitPage access={moduleLimit(access, 'target-jahit')} planningAccess={moduleLimit(access, 'planning-produksi')} />}
                {currentView === 'register-harga' && <RegisterHargaPage onOpenPo={openPoIn} access={moduleLimit(access, 'register-harga')} />}
                {currentView === 'delivery' && <DeliveryPage access={moduleLimit(access, 'delivery')} />}
                {currentView === 'material-inventory' && <MaterialInventoryPage initialCount={approvalJump?.kind === 'STOCK' ? approvalJump.id : undefined} access={moduleLimit(access, 'material-inventory')} />}
                {currentView === 'register-material' && <RegisterMaterialPage access={moduleLimit(access, 'register-material')} />}
                {currentView === 'pancake' && <PancakeStockPage access={moduleLimit(access, 'pancake')} />}
                {currentView === 'kategori-biaya' && <KategoriBiayaPage access={moduleLimit(access, 'kategori-biaya')} />}
                {currentView === 'expense' && <ExpensePage initialApproval={approvalJump && ['EXPENSE','PROCUREMENT'].includes(approvalJump.kind) ? approvalJump.id : undefined} key={`${profile.role}:${expenseLimit}`} access={expenseLimit} />}
                {currentView === 'contact' && <ContactPage qrDemo={qrContact} access={moduleLimit(access, 'contact')} />}
                {currentView === 'laporan-target-jahit' && <LaporanTargetJahitPage />}
                {currentView === 'stock-monitoring' && <StockMonitoringPage />}
                {currentView === 'receive-barang' && <ReceiveBarangPage key={receiveLimit} readOnly={receiveLimit === 'view'} initialOrderId={receiveTarget} />}
                {currentView === 'kas-kecil' && <PettyCashPage key={`${profile.id}:${profile.role}:${moduleLimit(access, currentView)}`} access={moduleLimit(access, currentView)} />}
                {(currentView === 'mutasi-bank' || currentView === 'rekonsiliasi') && <BankMutationsPage key={`${profile.id}:${profile.role}:${currentView}:${moduleLimit(access, currentView)}`} reconcile={currentView === 'rekonsiliasi'} access={moduleLimit(access, currentView)} />}
                {currentView === 'profit-loss' && <ProfitLossPage />}

                {/* DataTable pages with toolbar - only for views not listed above */}
                {!['sewing-entry', 'finishing-entry', 'production-monitoring', 'invoicing', 'order-entry', 'planning-produksi', 'rekomendasi-jahit', 'complain-penalti', 'target-jahit', 'register-penjahit', 'register-client', 'register-harga', 'delivery', 'material-inventory', 'register-material', 'master-product', 'pancake', 'kategori-biaya', 'expense', 'kas-kecil', 'mutasi-bank', 'rekonsiliasi', 'vendor', 'contact', 'laporan-target-jahit', 'stock-monitoring', 'receive-barang', 'profit-loss'].includes(currentView) && (
                  <>
                    <TopBar onRefresh={handleRefresh} onAddNew={handleAddNew} />
                    <ViewTabs
                      views={mv.views}
                      activeIndex={currentViewTab}
                      onSwitch={setCurrentViewTab}
                      onRemove={(i) => {
                        if (mv.views.length <= 1) return;
                        updateModuleViews(currentView, (prev) => {
                          const views = [...prev.views];
                          views.splice(i, 1);
                          const newTabSettings: Record<number, ViewTabSettings> = {};
                          Object.entries(prev.tabSettings).forEach(([oldIdxStr, sett]) => {
                            const oldIdx = parseInt(oldIdxStr);
                            if (oldIdx === i) return;
                            if (oldIdx > i) { newTabSettings[oldIdx - 1] = sett; }
                            else { newTabSettings[oldIdx] = sett; }
                          });
                          return { ...prev, views, tabSettings: newTabSettings };
                        });
                        setCurrentViewTab((prev) => (prev >= i && prev > 0 ? prev - 1 : prev));
                        showToast('View deleted', 'success');
                      }}
                      onAdd={() => setModalOpen('addView')}
                    />
                    <Toolbar
                      filterCount={settings.filters.length}
                      groupCount={settings.groups.length}
                      colorCount={settings.condColors.length}
                      isReadOnly={!config.editable}
                      dateRangeActive={!!(dateFrom || dateTo)}
                      onCustomizeField={() => setModalOpen('customize')}
                      onFilter={() => setModalOpen('filter')}
                      onGroupBy={() => setModalOpen('group')}
                      onSort={() => setModalOpen('sort')}
                      onRowHeight={() => setModalOpen('rowHeight')}
                      onCondColor={() => setModalOpen('condColor')}
                      onDateRange={() => setModalOpen('dateRange')}
                      onExport={handleExport}
                      onImport={handleImport}
                      subTabs={isCombinedView ? [{ id: 'register-jahit', label: 'Register Jahit' }, { id: 'daftar-libur', label: 'Daftar Libur' }, { id: 'register-penjahit', label: 'Register Penjahit' }] : undefined}
                      activeSub={isCombinedView ? activeSubModule : undefined}
                      onSubTabChange={handleSubTabChangeString}
                    />
                    <SearchBar query={searchQuery} onQueryChange={(q) => { setSearchQuery(q); setCurrentPage(1); }} recordCount={processedData.length} />
                    {canDelete && deletionModule && selectedRows.size > 0 && (
                      <div className="px-6 py-2">
                        <Button variant="destructive" size="sm" onClick={() => openPermanentDelete([...selectedRows].map(String))}>
                          Hapus permanen ({selectedRows.size})
                        </Button>
                      </div>
                    )}
                    <DataTable
                      hexPalette
                      selectCheckboxSquare
                      selectColumnCentered
                      truncateCells
                      columnsResizable={true}
                      surfaceClassName="rounded-none border-0 bg-white dark:bg-card shadow-none"
                      headerRowClassName="[&>th]:font-medium"
                      canDelete={canDelete && deletionModule !== null}
                      columns={displayColumns}
                      data={paginatedData}
                      selectedRows={selectedRows}
                      rowHeight={settings.rowHeight}
                      condColors={settings.condColors}
                      editable={config.editable}
                      sorts={settings.sorts}
                      onToggleRow={handleToggleRow}
                      onToggleAll={handleToggleAll}
                      onViewDetail={handleViewDetail}
                      onEditDetail={handleEditDetail}
                      onDeleteRow={handleDeleteRow}
                      onResizeColumn={(key, width) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, columnWidths: { ...prev.columnWidths, [key]: width } }))}
                      onReorderColumn={(fromOrig, toOrig) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const newOrder = [...prev.columnOrder];
                          const fromPos = newOrder.indexOf(fromOrig);
                          const toPos = newOrder.indexOf(toOrig);
                          if (fromPos === -1 || toPos === -1) return prev;
                          const [removed] = newOrder.splice(fromPos, 1);
                          newOrder.splice(toPos, 0, removed);
                          return { ...prev, columnOrder: newOrder };
                        });
                      }}
                      onRenameColumn={(key, newName) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const updated = [...prev.columnRenames];
                          const idx = updated.findIndex((r) => r.columnKey === key);
                          if (idx >= 0) updated[idx] = { columnKey: key, customName: newName };
                          else updated.push({ columnKey: key, customName: newName });
                          return { ...prev, columnRenames: updated };
                        });
                        showToast(`Column renamed to "${newName}"`, 'success');
                      }}
                      onUpdateNote={(key, note) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const updated = [...prev.columnNotes];
                          const idx = updated.findIndex((n) => n.columnKey === key);
                          if (note) { if (idx >= 0) updated[idx] = { columnKey: key, note }; else updated.push({ columnKey: key, note }); }
                          else if (idx >= 0) { updated.splice(idx, 1); }
                          return { ...prev, columnNotes: updated };
                        });
                      }}
                      onSortColumn={(field, dir) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const existing = prev.sorts.findIndex((s) => s.field === field);
                          let newSorts = [...prev.sorts];
                          if (existing >= 0) { newSorts[existing] = { field, dir }; }
                          else { newSorts.push({ field, dir }); }
                          return { ...prev, sorts: newSorts };
                        });
                        showToast(`Sorted ${field} ${dir === 'asc' ? 'ascending' : 'descending'}`, 'success');
                      }}
                      onGroupColumn={(field) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const exists = prev.groups.some((g) => g.field === field);
                          if (exists) return prev;
                          return { ...prev, groups: [...prev.groups, { field }] };
                        });
                        showToast(`Grouped by ${field}`, 'success');
                      }}
                      onSetSource={(key, icon, label) => {
                        updateSettings(currentView, currentViewTab, (prev) => {
                          const updated = [...prev.columnSources];
                          const idx = updated.findIndex((s) => s.columnKey === key);
                          if (icon || label) {
                            if (idx >= 0) updated[idx] = { columnKey: key, sourceIcon: icon, sourceLabel: label };
                            else updated.push({ columnKey: key, sourceIcon: icon, sourceLabel: label });
                          }
                          else if (idx >= 0) { updated.splice(idx, 1); }
                          return { ...prev, columnSources: updated };
                        });
                        showToast(`Source indicator updated for "${key}"`, 'success');
                      }}
                      totalCount={processedData.length}
                      page={safePage}
                      pageSize={pageSize}
                      onPageChange={setCurrentPage}
                      onPageSizeChange={(size) => { setPageSize(size); setCurrentPage(1); }}
                    />
                  </>
                )}
                </>}
              </div>
              </PageActivityContext.Provider>
              {activity && showActivity && <aside id="page-activity" aria-label="Activity Log"
                className="absolute inset-y-0 right-0 z-30 order-last w-full max-w-[356px] shrink-0 border-l bg-background shadow-lg max-sm:max-w-none lg:static lg:z-auto lg:shadow-none">
                <PageActivity key={activeView} {...activity} onClose={closeActivity} />
              </aside>}
              </div>
              </MobilePageTitleProvider>
            </SidebarInset>
          </SidebarProvider>
      )}

      {/* Komponen "Status pembersihan lampiran" yang dulu dirender di sini
          (di luar SidebarProvider, sehingga muncul sebagai kotak nyasar di
          bawah SETIAP halaman) sudah dihapus atas permintaan user. Status
          cleanup kini dilaporkan lewat toast setelah penghapusan; tombol
          coba-ulang pembersihan akan dipasang di dalam alur penghapusan
          permanen, bukan sebagai blok lepas di dasar halaman. */}
      {canDelete && deleteRequest && (
        <PermanentDeleteDialog
          open
          onOpenChange={(open) => { if (!open) setDeleteRequest(null); }}
          module={deleteRequest.module}
          ids={deleteRequest.ids}
          onDeleted={handleDeleted}
          title={deleteRequest.module === 'work_orders' ? 'Hapus permanen Work Order beserta data turunannya' : undefined}
        />
      )}

      {canDelete && cleanupOpen && (
        <PermanentDeleteCleanupDialog open onOpenChange={setCleanupOpen} />
      )}

      {/* Detail Panel and Modals outside conditional flow */}
      <DetailPanel
        canDelete={canDelete && deletionModule !== null}
        open={panelOpen && !qrActive && !qrOperatorActive}
        moduleId={effectiveModule}
        row={panelRow}
        isAddingNew={isAddingNew}
        onClose={() => setPanelOpen(false)}
        onSave={handleSaveData}
        onDelete={handleDeleteRow}
        onRefresh={handleRefresh}
      />

      {/* Modals */}
      <CustomizeFieldModal
        open={modalOpen === 'customize'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        visibleColumns={settings.visibleColumns}
        columnNotes={settings.columnNotes}
        columnRenames={settings.columnRenames}
        onToggle={(i) => {
          updateSettings(currentView, currentViewTab, (prev) => {
            const visible = prev.visibleColumns.includes(i)
              ? prev.visibleColumns.filter((c) => c !== i)
              : [...prev.visibleColumns, i];
            return { ...prev, visibleColumns: visible };
          });
        }}
        onUpdateNotes={(notes) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, columnNotes: notes }))}
        onUpdateRenames={(renames) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, columnRenames: renames }))}
        onApply={() => { setModalOpen(null); showToast('Field settings updated!', 'success'); }}
      />

      <FilterModal
        open={modalOpen === 'filter'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        filters={settings.filters}
        onUpdate={(f) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, filters: f }))}
        onApply={() => { setModalOpen(null); showToast(`Filter applied! ${settings.filters.length} active filter(s)`, 'success'); }}
      />

      <DateRangeModal
        open={modalOpen === 'dateRange'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        dateField={dateField}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onUpdate={(f, from, to) => { setDateField(f); setDateFrom(from); setDateTo(to); }}
        onApply={() => {
          setModalOpen(null);
          if (dateFrom || dateTo) {
            showToast(`Date range ${dateFrom && dateTo ? `${dateFrom} — ${dateTo}` : dateFrom ? `from ${dateFrom}` : `until ${dateTo}`} applied!`, 'success');
          } else {
            showToast('Date range cleared', 'success');
          }
        }}
      />

      <GroupByModal
        open={modalOpen === 'group'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        groups={settings.groups}
        onUpdate={(g) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, groups: g }))}
        onApply={() => { setModalOpen(null); showToast(`Group by applied! ${settings.groups.length} group(s)`, 'success'); }}
      />

      <SortModal
        open={modalOpen === 'sort'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        sorts={settings.sorts}
        onUpdate={(s) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, sorts: s }))}
        onApply={() => { setModalOpen(null); showToast(`Sort applied! ${settings.sorts.length} sort(s)`, 'success'); }}
      />

      <RowHeightModal
        open={modalOpen === 'rowHeight'}
        onClose={() => setModalOpen(null)}
        currentHeight={settings.rowHeight}
        onSelect={(h) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, rowHeight: h }))}
        onApply={() => { setModalOpen(null); showToast('Row height updated!', 'success'); }}
      />

      <ConditionalColorModal
        open={modalOpen === 'condColor'}
        onClose={() => setModalOpen(null)}
        columns={config.columns}
        rules={settings.condColors}
        onUpdate={(c) => updateSettings(currentView, currentViewTab, (prev) => ({ ...prev, condColors: c }))}
        onApply={() => { setModalOpen(null); showToast(`Conditional coloring applied! ${settings.condColors.length} rule(s)`, 'success'); }}
      />

      <AddViewModal
        open={modalOpen === 'addView'}
        onClose={() => setModalOpen(null)}
        onCreate={handleCreateView}
      />

    </>
  );
}