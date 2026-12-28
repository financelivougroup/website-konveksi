/**
 * Struktur navigasi sidebar: enam modul, masing-masing satu daftar item datar.
 *
 * Sidebar hanya menampilkan rail ikon 64px; item sebuah modul hidup di popover
 * melayang yang terbuka saat ikonnya di-hover/difokuskan/diklik. Karena itu
 * tidak ada grup bertingkat maupun daftar yang bisa dilipat: seluruh item
 * sebuah modul muat dalam satu kolom popover tanpa scroll (maksimum 6 item).
 *
 * Modul di sini adalah juga sumber `navGroups` yang dipakai breadcrumb
 * DashboardHeader, sehingga label modul dan label breadcrumb tidak bisa
 * menyimpang satu sama lain.
 */

export type SidebarModuleId = 'produksi' | 'master-data' | 'keuangan' | 'laporan' | 'customer-service' | 'sistem';

export interface NavEntry {
  id: string;
  label: string;
  /** Nama ikon lucide; dipetakan ke komponen di NavMain. */
  icon?: string;
  /** Item hanya-baca / terkunci (badge di panel). */
  locked?: boolean;
}

export interface SidebarModule {
  id: SidebarModuleId;
  label: string;
  /** Nama ikon lucide untuk tombol rail. */
  icon: string;
  items: NavEntry[];
}

export const sidebarModules: SidebarModule[] = [
  {
    id: 'produksi',
    label: 'Produksi',
    icon: 'Factory',
    items: [
      { id: 'production-monitoring', label: 'Production Order', icon: 'Layers' },
      { id: 'sampling', label: 'Sampling', icon: 'FlaskConical' },
      { id: 'planning-produksi', label: 'Planning Produksi', icon: 'CalendarRange' },
      { id: 'rekomendasi-jahit', label: 'Rekomendasi Jahit', icon: 'ListOrdered' },
      { id: 'target-jahit', label: 'Target Jahit', icon: 'Target' },
      { id: 'qr-operator', label: 'Stasiun QR', icon: 'ScanLine' },
      // Pindah dari Laporan: penerimaan material adalah langkah produksi,
      // bukan laporan. Id teknisnya tetap 'receive-barang' supaya tautan,
      // deep-link, dan halaman yang sudah ada tidak berubah.
      { id: 'receive-barang', label: 'Inbound · Receive Material', icon: 'ClipboardList' },
      { id: 'material-inventory', label: 'Material Inventory', icon: 'Boxes' },
      { id: 'delivery', label: 'Outbound · Delivery', icon: 'ClipboardList' },
    ],
  },
  {
    id: 'master-data',
    label: 'Master Data',
    icon: 'Boxes',
    items: [
      { id: 'pancake', label: 'Data Pancake', icon: 'CloudDownload' },
      { id: 'register-material', label: 'Register Material', icon: 'Boxes' },
      { id: 'register-harga', label: 'Register Harga', icon: 'DollarSign' },
      { id: 'kategori-biaya', label: 'Kategori Biaya', icon: 'Tags' },
      { id: 'contact', label: 'Contact', icon: 'Contact' },
    ],
  },
  {
    id: 'keuangan',
    label: 'Keuangan',
    icon: 'Banknote',
    items: [
      { id: 'invoicing', label: 'Invoicing', icon: 'FileText' },
      { id: 'expense', label: 'Expense', icon: 'Receipt' },
      { id: 'kas-kecil', label: 'Kas Kecil', icon: 'Wallet' },
      { id: 'mutasi-bank', label: 'Import Mutasi Bank', icon: 'Landmark' },
      { id: 'rekonsiliasi', label: 'Rekonsiliasi', icon: 'ListChecks' },
    ],
  },
  {
    id: 'laporan',
    label: 'Laporan',
    icon: 'BarChart3',
    items: [
      { id: 'laporan-target-jahit', label: 'Laporan Target Jahit', icon: 'Crosshair' },
      { id: 'stock-monitoring', label: 'Stock Monitoring', icon: 'PackageSearch' },
      // Profit & Loss adalah laporan, bukan transaksi keuangan.
      { id: 'profit-loss', label: 'Profit & Loss', icon: 'TrendingUp' },
    ],
  },
  {
    id: 'customer-service',
    label: 'Customer Service',
    icon: 'Headphones',
    items: [{ id: 'complain-penalti', label: 'Complain & Penalti', icon: 'AlertTriangle' }],
  },
  {
    id: 'sistem',
    label: 'Sistem',
    icon: 'Settings',
    items: [{ id: 'settings', label: 'Settings', icon: 'Settings' }],
  },
];

/** Bentuk lama yang dipakai breadcrumb & komponen lain: { label, items }. */
export const navGroups = sidebarModules.map(({ label, items }) => ({ label, items }));

/**
 * Halaman yang bukan item nav tetapi tetap milik sebuah modul.
 *
 * `qr-prototype` adalah halaman demo Stasiun QR (label dinamis), sedangkan
 * `dashboard`/`reports` adalah nama view lama yang masih bisa muncul dari
 * tautan. Semuanya harus menyalakan modul yang benar di rail.
 */
const VIEW_MODULE_OVERRIDES: Record<string, SidebarModuleId> = {
  sampling: 'produksi',
  'qr-operator': 'produksi',
  'qr-prototype': 'produksi',
  'sewing-entry': 'produksi',
  'finishing-entry': 'produksi',
  'register-jahit': 'produksi',
  'register-penjahit': 'master-data',
  'register-client': 'master-data',
  'master-import': 'master-data',
  'raw-monitoring': 'master-data',
  dashboard: 'sistem',
  reports: 'laporan',
  settings: 'sistem',
  'atur-akses': 'sistem',
  'approval-center': 'sistem',
};

export function findModule(id: SidebarModuleId): SidebarModule {
  return sidebarModules.find((module) => module.id === id) ?? sidebarModules[0];
}

/**
 * Modul yang sedang aktif berdasarkan view yang terbuka. Halaman di luar nav
 * (mis. tahap kerja yang dibuka dari kartu) jatuh ke Produksi — asal-usul
 * sebagian besar halaman tersebut.
 */
export function moduleForView(view: string): SidebarModuleId {
  const owner = sidebarModules.find((module) => module.items.some((item) => item.id === view));
  if (owner) return owner.id;
  return VIEW_MODULE_OVERRIDES[view] ?? 'produksi';
}

/** Build the same menu for rail, mobile sheet and remembered destinations. */
export function visibleModules(canOpen: (id: string) => boolean, qrEnabled: boolean, demo: boolean) {
  return sidebarModules.map(module => {
    const items = module.items.filter(item => canOpen(item.id) && (item.id !== 'qr-operator' || qrEnabled || demo));
    if (module.id === 'sistem' && canOpen('approval-center')) items.unshift({ id:'approval-center', label:'Approval Center', icon:'ClipboardCheck' });
    if (module.id === 'sistem' && canOpen('atur-akses')) items.unshift({ id:'atur-akses', label:'Atur Akses', icon:'ShieldCheck' });
    return { ...module, items };
  }).filter(module => module.items.length > 0);
}

export interface ModuleVisibility {
  /** Stasiun QR hanya ada saat modul QR operator terpasang. */
  qrOperatorEnabled?: boolean;
  /** Label halaman demo Stasiun QR; tidak diberikan berarti halaman itu tidak ada. */
  qrPrototypeLabel?: string;
}

/**
 * Item modul setelah aturan visibilitas lama diterapkan: Stasiun QR hanya
 * muncul bila `qrOperatorEnabled`, dan halaman demo Stasiun QR disisipkan tepat
 * setelahnya bila labelnya diberikan.
 */
export function moduleEntries(module: SidebarModule, visibility: ModuleVisibility = {}): NavEntry[] {
  const entries: NavEntry[] = [];
  for (const item of module.items) {
    if (item.id === 'qr-operator' && !visibility.qrOperatorEnabled) continue;
    entries.push(item);
    if (item.id === 'qr-operator' && visibility.qrPrototypeLabel) {
      entries.push({ id: 'qr-prototype', label: visibility.qrPrototypeLabel, icon: 'ScanLine' });
    }
  }
  // Tanpa Stasiun QR, halaman demo tetap harus bisa dibuka; letakkan di akhir.
  if (module.id === 'produksi' && visibility.qrPrototypeLabel && !entries.some((item) => item.id === 'qr-prototype')) {
    entries.push({ id: 'qr-prototype', label: visibility.qrPrototypeLabel, icon: 'ScanLine' });
  }
  return entries;
}

/**
 * View yang dibuka saat tombol rail diklik: view terakhir yang dipakai modul
 * itu bila masih terlihat, kalau tidak item pertamanya.
 */
export function entryForModule(
  module: SidebarModule,
  visibility: ModuleVisibility = {},
  lastUsed?: string,
): string | undefined {
  const entries = moduleEntries(module, visibility);
  if (lastUsed && entries.some((entry) => entry.id === lastUsed)) return lastUsed;
  return entries[0]?.id;
}