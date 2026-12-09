import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CloudDownload, PackageSearch, RefreshCw, Search } from 'lucide-react';
import { PillTabs, type PillTabItem } from '@/components/Production/PillTabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PANCAKE_REFRESH_MS } from '@/lib/pancake';
import {
  formatStockInDate,
  formatStockInNumber,
  matchesStockInQuery,
  PANCAKE_STOCK_IN_COLUMNS,
  stockInDateKey,
} from '@/lib/pancakeStockIn';
import {
  formatVariantNumber,
  formatVariantText,
  matchesVariantQuery,
  PANCAKE_VARIANT_COLUMNS,
  productStatusLabel,
  type PancakeVariantColumn,
} from '@/lib/pancakeVariants';
import {
  loadPancakeOverview,
  PANCAKE_DEFAULT_PAGE_SIZE,
  PANCAKE_PAGE_SIZES,
  type PancakeOverview,
  type PancakePageQuery,
  type PancakeSource,
  type PancakeSourceError,
} from '@/services/pancake';

/**
 * Halaman Pancake — cermin baca-saja data POS client yang disalin skrip sync
 * ke Supabase. Dua tab: Stock In (satu baris = satu item penerimaan, 12 kolom:
 * brand, catatan produk, produk, dua ID, warna, size, tiga angka, supplier,
 * tanggal permintaan) dan Produk (satu baris = satu varian, 10 kolom: nama,
 * Variant ID, warna, size, tiga angka, brand, source, status).
 *
 * Warna dan size selalu punya kolom sendiri di kedua tab — tidak ada kolom
 * gabungan — dan yang kosong tampil "—".
 *
 * Kedua tabel dipaginasi di server (range + count), 50 baris per halaman
 * sebagai default. Halaman mengisi tinggi layar: wadah tabel `flex-1` yang
 * menggulir sendiri dengan header sticky, dan footer paginasi duduk sebagai
 * anak flex terakhir sehingga selalu menempel di dasar kartu tanpa ruang kosong.
 *
 * Halaman ini tidak pernah menulis dan tidak memanggil API Pancake. Bila tabel
 * salinan masih kosong, UI mengatakan "Belum ada data — sinkronisasi belum
 * berjalan." alih-alih menampilkan contoh.
 *
 * Auto-refresh 30 detik hanya hidup selama komponen ini terpasang (halaman
 * dibuka), bukan polling global, dan memuat ulang halaman yang sedang dilihat.
 * Saat tab browser tidak terlihat, putaran berikutnya dilewati dan data
 * langsung dimuat lagi ketika tab kembali aktif.
 */

type PancakeTab = 'stock-in' | 'produk';

const TABS: PillTabItem<PancakeTab>[] = [
  { id: 'stock-in', label: 'Stock In', icon: CloudDownload },
  { id: 'produk', label: 'Produk', icon: PackageSearch },
];

const SOURCE_LABEL: Record<PancakeSource, string> = {
  purchases: 'Stock In',
  products: 'Produk',
  sync: 'Status sinkronisasi',
};

const EMPTY_MESSAGE = 'Belum ada data — sinkronisasi belum berjalan.';

export type PancakeLoader = (request?: {
  stockIn?: PancakePageQuery;
  products?: PancakePageQuery;
}) => Promise<PancakeOverview>;

interface PancakeStockPageProps {
  /** Titik ganti untuk uji render headless; produksi memakai service asli. */
  loader?: PancakeLoader;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** Gabungkan error per sumber agar tabel yang belum ada tidak tampil berkali-kali. */
function groupErrors(errors: PancakeSourceError[]): { source: PancakeSource; messages: string[] }[] {
  const grouped = new Map<PancakeSource, string[]>();
  for (const item of errors) {
    const list = grouped.get(item.source) ?? [];
    if (!list.includes(item.message)) list.push(item.message);
    grouped.set(item.source, list);
  }
  return [...grouped.entries()].map(([source, messages]) => ({ source, messages }));
}

/** Header 13px seperti tabel payroll: tinggi h-8, bobot normal, menempel saat scroll. */
const TABLE_TH = 'sticky top-0 z-10 h-8 whitespace-nowrap border-b border-border bg-background px-2 text-left text-[13px] font-normal text-foreground';
/** Isi baris 12px; angka rata kanan dan tabular supaya kolom sejajar. */
const TABLE_TD = 'px-3 py-2 align-middle text-[12px] whitespace-nowrap';

/**
 * Lebar per kolom Stock In. `w-[1%]` + nowrap = kolom selebar isi terpanjang
 * (Product note, Variant ID, Size tidak dipotong); kolom kanan punya lebar
 * eksplisit dan boleh mendorong tabel melebar di dalam wrapper scroll.
 */
const STOCK_IN_HEAD_CLASS: Record<(typeof PANCAKE_STOCK_IN_COLUMNS)[number], string> = {
  Brand: 'w-[1%] whitespace-nowrap',
  'Product note': 'w-[1%] whitespace-nowrap',
  Products: 'w-[1%] whitespace-nowrap',
  'Product ID': 'w-[1%] whitespace-nowrap',
  'Variant ID': 'w-[1%] whitespace-nowrap',
  Color: 'w-[1%] whitespace-nowrap',
  Size: 'w-[1%] whitespace-nowrap',
  'Sellable stock': 'w-[1%] whitespace-nowrap',
  'Total quantity': 'w-[1%] whitespace-nowrap',
  Supplier: 'w-[1%] whitespace-nowrap',
  Quantity: 'w-[1%] whitespace-nowrap',
  'Date Request': 'w-[1%] whitespace-nowrap',
};

/** Lebar per kolom Produk; `w-[1%]` + nowrap untuk ID/Color/Size, sisanya tetap. */
const VARIANT_HEAD_CLASS: Record<PancakeVariantColumn, string> = {
  'Nama Produk': 'w-[1%] whitespace-nowrap',
  'Variant ID': 'w-[1%] whitespace-nowrap',
  Color: 'w-[1%] whitespace-nowrap',
  Size: 'w-[1%] whitespace-nowrap',
  Stock: 'w-[1%] whitespace-nowrap',
  Sellable: 'w-[1%] whitespace-nowrap',
  'Total received': 'w-[1%] whitespace-nowrap',
  Brand: 'w-[1%] whitespace-nowrap',
  Source: 'w-[1%] whitespace-nowrap',
  'Status Product': 'w-[1%] whitespace-nowrap',
};

/** 10 kolom: nama, ID, warna, size, tiga angka, brand, source, status. */
const VARIANT_COLUMN_COUNT = PANCAKE_VARIANT_COLUMNS.length;

/** Status hanya dua keadaan yang dikenal; badge-nya netral, tanpa klaim warna. */
function StatusBadge({ value }: { value: string | null }) {
  const label = productStatusLabel(value);
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge
      variant="outline"
      className="h-5 whitespace-nowrap border-border px-1.5 text-[12px] font-normal text-foreground"
    >
      {label}
    </Badge>
  );
}

/** ID tampil utuh (nowrap, tanpa ellipsis); teks penuh juga ada di `title`. */
function MonoId({ value }: { value: string | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block whitespace-nowrap" title={value}>
      {value}
    </span>
  );
}

interface PageFooterProps {
  page: number;
  pageSize: number;
  total: number;
  loaded: number;
  /** Satuan baris: "item" (Stock In) atau "produk" (Produk). */
  unit: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

/**
 * Footer paginasi: kiri "Menampilkan X–Y dari N" + panah ‹ nomor halaman ›,
 * kanan pilihan 50/100 per halaman. Tombol hanya ikon; namanya lewat
 * aria-label supaya tetap terbaca pembaca layar.
 */
function PageFooter({ page, pageSize, total, loaded, unit, onPageChange, onPageSizeChange }: PageFooterProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 || loaded === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = loaded === 0 ? 0 : from + loaded - 1;
  return (
    <div
      data-testid="page-footer"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-md border border-t-0 bg-background px-2 py-1.5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[11px] text-muted-foreground" role="status">
          {total === 0
            ? `Tidak ada ${unit}`
            : `Menampilkan ${from}–${to} dari ${total.toLocaleString('id-ID')} ${unit}`}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label="Halaman sebelumnya"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </Button>
          <span
            data-testid="page-number"
            aria-label={`Halaman ${page} dari ${totalPages}`}
            className="flex h-7 min-w-8 items-center justify-center rounded-md border border-input bg-background px-2 text-[12px] tabular-nums"
          >
            {page}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label="Halaman berikutnya"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <label className="flex items-center gap-1.5">
        <span className="sr-only">Baris per halaman</span>
        <select
          aria-label="Baris per halaman"
          value={pageSize}
          onChange={event => onPageSizeChange(Number(event.target.value))}
          className="h-7 rounded-md border border-input bg-background px-1.5 text-[11px] text-foreground"
        >
          {PANCAKE_PAGE_SIZES.map(size => (
            <option key={size} value={size}>{size} / page</option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function PancakeStockPage({ loader = loadPancakeOverview }: PancakeStockPageProps) {
  const [tab, setTab] = useState<PancakeTab>('stock-in');
  const [overview, setOverview] = useState<PancakeOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [stockQuery, setStockQuery] = useState('');
  const [stockPage, setStockPage] = useState<PancakePageQuery>({ page: 1, pageSize: PANCAKE_DEFAULT_PAGE_SIZE });
  const [productPage, setProductPage] = useState<PancakePageQuery>({ page: 1, pageSize: PANCAKE_DEFAULT_PAGE_SIZE });
  const inFlight = useRef(false);
  const alive = useRef(true);

  const refresh = useCallback(async (quiet: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!quiet) setRefreshing(true);
    try {
      const next = await loader({ stockIn: stockPage, products: productPage });
      if (!alive.current) return;
      setOverview(next);
      setLoadError(null);
      setUpdatedAt(new Date().toISOString());
    } catch (cause) {
      if (alive.current) setLoadError(errorText(cause));
    } finally {
      inFlight.current = false;
      if (alive.current) {
        setRefreshing(false);
        setLoading(false);
      }
    }
  }, [loader, stockPage, productPage]);

  useEffect(() => {
    alive.current = true;
    void refresh(false);
    const timer = setInterval(() => {
      // Halaman tidak terlihat → jangan bangunkan jaringan; muat ulang saat
      // tab kembali aktif lewat listener di bawah.
      if (!document.hidden) void refresh(true);
    }, PANCAKE_REFRESH_MS);
    const onVisibility = () => { if (!document.hidden) void refresh(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const groupedErrors = groupErrors(overview?.errors ?? []);
  const counts = overview?.totals ?? { stockItems: 0, products: 0, variants: 0 };
  const pages = overview?.pages ?? {
    stockIn: { ...stockPage, total: 0, loaded: 0 },
    products: { ...productPage, total: 0, loaded: 0 },
  };
  const variants = useMemo(() => overview?.variants ?? [], [overview]);
  const visibleVariants = useMemo(
    () => variants.filter(variant => matchesVariantQuery(variant, query)),
    [variants, query],
  );
  const stockItems = useMemo(() => overview?.stockItems ?? [], [overview]);
  const visibleStockItems = useMemo(
    () => stockItems.filter(item => matchesStockInQuery(item, stockQuery)),
    [stockItems, stockQuery],
  );

  // Halaman bisa "menggantung" setelah data menyusut (mis. sinkronisasi
  // menghapus baris); tarik kembali ke halaman terakhir yang ada.
  useEffect(() => {
    if (overview === null) return;
    const last = Math.max(1, Math.ceil(overview.pages.stockIn.total / stockPage.pageSize));
    if (overview.pages.stockIn.total > 0 && stockPage.page > last) {
      setStockPage(current => ({ ...current, page: last }));
    }
  }, [overview, stockPage.page, stockPage.pageSize]);

  useEffect(() => {
    if (overview === null) return;
    const last = Math.max(1, Math.ceil(overview.pages.products.total / productPage.pageSize));
    if (overview.pages.products.total > 0 && productPage.page > last) {
      setProductPage(current => ({ ...current, page: last }));
    }
  }, [overview, productPage.page, productPage.pageSize]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Pancake</h1>
        </div>
        <div className="flex items-center gap-2">
          {updatedAt !== null && (
            <span className="text-[11px] text-muted-foreground">
              Diperbarui {new Date(updatedAt).toLocaleTimeString('id-ID')}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            aria-label="Muat ulang data Pancake"
            disabled={refreshing}
            onClick={() => void refresh(false)}
          >
            <RefreshCw className={`mr-1 size-4 ${refreshing ? 'animate-spin' : ''}`} />Muat ulang
          </Button>
        </div>
      </div>

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">Gagal memuat data Pancake: {loadError}</p>
      )}
      {groupedErrors.map(group => (
        <p key={group.source} role="alert" className="text-sm text-destructive">
          {SOURCE_LABEL[group.source]} belum bisa dibaca: {group.messages.join(' · ')}
        </p>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          items={TABS.map(item => ({
            ...item,
            label: item.id === 'stock-in' ? `Stock In (${counts.stockItems})` : `Produk (${counts.variants})`,
          }))}
          active={tab}
          onChange={setTab}
          aria-label="Data Pancake"
        />
      </div>

      {tab === 'stock-in' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={stockQuery}
                onChange={event => setStockQuery(event.target.value)}
                placeholder="Cari brand, produk, color…"
                aria-label="Cari item Stock In"
                className="h-8 pl-7 text-[12px]"
              />
            </div>
          </div>
          {overview?.stockInNote != null && (
            <p
              role="status"
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              {overview.stockInNote}
            </p>
          )}
          <div className="flex min-h-0 flex-1 flex-col">
          <div data-testid="table-scroll" className="min-h-0 flex-1 overflow-auto rounded-t-md border border-b-0 [&>div]:overflow-visible">
            <Table className="w-full min-w-[1120px] text-[12px]">
              <TableHeader>
                <TableRow>
                  {PANCAKE_STOCK_IN_COLUMNS.map(label => (
                    <TableHead key={label} className={`${TABLE_TH} ${STOCK_IN_HEAD_CLASS[label]}`}>
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={PANCAKE_STOCK_IN_COLUMNS.length} className="py-8 text-center text-muted-foreground">
                      Memuat data Stock In…
                    </TableCell>
                  </TableRow>
                ) : counts.stockItems === 0 ? (
                  <TableRow>
                    <TableCell colSpan={PANCAKE_STOCK_IN_COLUMNS.length} className="py-8 text-center text-muted-foreground">
                      {EMPTY_MESSAGE}
                      <span className="mt-1 block text-xs">
                        Tabel item penerimaan masih kosong. Data akan muncul setelah skrip sinkronisasi berjalan.
                      </span>
                    </TableCell>
                  </TableRow>
                ) : visibleStockItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={PANCAKE_STOCK_IN_COLUMNS.length} className="py-8 text-center text-muted-foreground">
                      Tidak ada item yang cocok dengan pencarian “{stockQuery.trim()}”.
                      <span className="mt-1 block text-xs">
                        Ubah kata kunci untuk melihat item lain di halaman ini.
                      </span>
                    </TableCell>
                  </TableRow>
                ) : visibleStockItems.map(item => (
                  <TableRow key={item.id}>
                    <TableCell className={TABLE_TD}>{item.brand ?? '—'}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{item.productNote ?? '—'}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{item.productName}</TableCell>
                    <TableCell className={TABLE_TD}><MonoId value={item.productId} /></TableCell>
                    <TableCell className={TABLE_TD}><MonoId value={item.variationId} /></TableCell>
                    <TableCell className={`${TABLE_TD}`}>{item.colour ?? '—'}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{item.size ?? '—'}</TableCell>
                    <TableCell className={TABLE_TD}>{formatStockInNumber(item.sellable)}</TableCell>
                    <TableCell className={TABLE_TD}>{formatStockInNumber(item.totalQuantity)}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{item.supplier ?? '—'}</TableCell>
                    <TableCell className={TABLE_TD}>{formatStockInNumber(item.quantity)}</TableCell>
                    <TableCell
                      className={`${TABLE_TD}`}
                      title={stockInDateKey(item) ?? undefined}
                    >
                      {formatStockInDate(stockInDateKey(item))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <PageFooter
            page={pages.stockIn.page}
            pageSize={pages.stockIn.pageSize}
            total={pages.stockIn.total}
            loaded={pages.stockIn.loaded}
            unit="item"
            onPageChange={page => setStockPage(current => ({ ...current, page }))}
            onPageSizeChange={pageSize => setStockPage({ page: 1, pageSize })}
          />
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Cari produk, varian, color, size…"
                aria-label="Cari varian produk"
                className="h-8 pl-7 text-[12px]"
              />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
          <div data-testid="table-scroll" className="min-h-0 flex-1 overflow-auto rounded-t-md border border-b-0 [&>div]:overflow-visible">
            <Table className="w-full min-w-[1120px] text-[12px]">
              <TableHeader>
                <TableRow>
                  {PANCAKE_VARIANT_COLUMNS.map(column => (
                    <TableHead key={column} className={`${TABLE_TH} ${VARIANT_HEAD_CLASS[column]}`}>
                      {column}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={VARIANT_COLUMN_COUNT} className="py-8 text-center text-muted-foreground">
                      Memuat data produk…
                    </TableCell>
                  </TableRow>
                ) : counts.variants === 0 ? (
                  <TableRow>
                    <TableCell colSpan={VARIANT_COLUMN_COUNT} className="py-8 text-center text-muted-foreground">
                      {EMPTY_MESSAGE}
                      <span className="mt-1 block text-xs">
                        Tabel varian produk masih kosong. Data akan muncul setelah skrip sinkronisasi berjalan.
                      </span>
                    </TableCell>
                  </TableRow>
                ) : visibleVariants.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={VARIANT_COLUMN_COUNT} className="py-8 text-center text-muted-foreground">
                      Tidak ada varian yang cocok dengan pencarian “{query.trim()}”.
                      <span className="mt-1 block text-xs">
                        Ubah kata kunci untuk melihat varian lain.
                      </span>
                    </TableCell>
                  </TableRow>
                ) : visibleVariants.map(variant => (
                  <TableRow key={variant.id}>
                    <TableCell className={`${TABLE_TD}`} title={variant.productName}>{variant.productName}</TableCell>
                    <TableCell className={TABLE_TD}>
                      <span className="block whitespace-nowrap" title={variant.id}>
                        {variant.id}
                      </span>
                    </TableCell>
                    <TableCell className={`${TABLE_TD}`}>{formatVariantText(variant.colour)}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{formatVariantText(variant.size)}</TableCell>
                    <TableCell className={TABLE_TD}>{formatVariantNumber(variant.stock)}</TableCell>
                    <TableCell className={TABLE_TD}>{formatVariantNumber(variant.sellable)}</TableCell>
                    <TableCell className={TABLE_TD}>{formatVariantNumber(variant.totalReceived)}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{variant.brand ?? '—'}</TableCell>
                    <TableCell className={`${TABLE_TD}`}>{variant.source ?? '—'}</TableCell>
                    <TableCell className={TABLE_TD}>
                      <StatusBadge value={variant.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <PageFooter
            page={pages.products.page}
            pageSize={pages.products.pageSize}
            total={pages.products.total}
            loaded={pages.products.loaded}
            unit="varian"
            onPageChange={page => setProductPage(current => ({ ...current, page }))}
            onPageSizeChange={pageSize => setProductPage({ page: 1, pageSize })}
          />
          </div>
        </>
      )}
    </div>
  );
}
