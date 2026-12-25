import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListFilter, RefreshCw, Search } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { toOptions } from '@/components/selectOptions';
import { PageFooter } from '@/components/Table/PageFooter';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildLowStock, filterLowStockRows, LOW_STOCK_LIMIT } from '@/lib/lowStock';
import { notify } from '@/lib/notify';
import { clampPage, paginate } from '@/lib/pagination';
import { fetchLowStock } from '@/services/lowStock';
import type { LowStockFilters, LowStockRow, LowStockSnapshot, StockBrand } from '@/types/lowStock';

const brands = ['LIVOU', 'CASSCA'] as const;
const dimensions = [['product', 'Produk'], ['color', 'Color'], ['size', 'Size']] as const;

function BrandTable({ brand, rows }: { brand: StockBrand; rows: LowStockRow[] }) {
  const [filters, setFilters] = useState<LowStockFilters>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const filtered = filterLowStockRows(rows, filters);
  const current = clampPage(page, filtered.length, pageSize);
  const count = Object.entries(filters).filter(([key, value]) => key !== 'search' && value).length;
  const change = (next: LowStockFilters) => { setFilters(next); setPage(1); };

  return (
    <article className="min-w-0 space-y-2">
      <h3 className={`text-lg font-bold ${brand === 'LIVOU' ? 'text-blue-600 dark:text-blue-400' : 'text-purple-600 dark:text-purple-400'}`}>
        {brand} <span className="text-sm font-medium tabular-nums text-muted-foreground">{filtered.length}</span>
      </h3>
      <Card className="gap-0 overflow-hidden py-0 shadow-none">
        <div className="flex items-center justify-end gap-2 border-b p-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant={count ? 'secondary' : 'ghost'}><ListFilter />Filter{count ? ` (${count})` : ''}</Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="space-y-3">
              {dimensions.map(([key, label]) => (
                <AppSelect key={key} label={label} value={filters[key] ?? ''} placeholder={`Semua ${label}`}
                  options={toOptions([...new Set(rows.map(r => r[key]).filter((v): v is string => !!v))].sort())}
                  onValueChange={value => change({ ...filters, [key]: value })} />
              ))}
              <AppSelect label="Stok jual" value={filters.stock ?? ''} placeholder="Semua stok" options={toOptions(['Habis', 'Rendah'])}
                onValueChange={stock => change({ ...filters, stock })} />
              <Button size="sm" variant="outline" onClick={() => change({ search: filters.search })}>Reset filter</Button>
            </PopoverContent>
          </Popover>
          <div className="relative min-w-0 max-w-56 max-sm:max-w-none max-sm:flex-1">
            <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
            <Input type="search" aria-label={`Cari produk atau variasi ${brand}`} className="h-8 pl-8 text-xs" placeholder="Cari produk, variasi…"
              value={filters.search ?? ''} onChange={event => change({ ...filters, search: event.target.value })} />
          </div>
        </div>
        <div className={pageSize > 10 ? '[&>div]:max-h-96' : undefined}>
          <Table className="whitespace-nowrap text-xs [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-8 [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted [&_th]:px-2 [&_th]:text-xs">
            <TableHeader><TableRow>
              <TableHead className="w-10 text-right">No</TableHead><TableHead>Nama Produk</TableHead>
              <TableHead aria-sort="ascending" className="text-right">Stok jual ↑</TableHead><TableHead>Variasi</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {paginate(filtered, current, pageSize).map((row, i) => (
                <TableRow key={row.id}>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{(current - 1) * pageSize + i + 1}</TableCell>
                  <TableCell title={[row.product, row.productId].filter(Boolean).join(' · ')} className="max-w-[260px] truncate max-sm:max-w-[190px]">{row.product}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{row.sellable}</TableCell>
                  <TableCell title={row.variationId ?? undefined}>
                    <Badge variant="secondary" className="mr-1 bg-sky-100 font-normal text-sky-900">Color: {row.color ?? '—'}</Badge>
                    <Badge variant="secondary" className="bg-violet-100 font-normal text-violet-900">Size: {row.size ?? '—'}</Badge>
                  </TableCell>
                </TableRow>
              ))}
              {!filtered.length && <TableRow><TableCell colSpan={4} className="h-20 text-center text-muted-foreground">Tidak ada variasi yang sesuai</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
        <PageFooter page={current} pageSize={pageSize} total={filtered.length} unit="variasi"
          pageSizes={[10, 20, 50]} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
      </Card>
    </article>
  );
}

function StockSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <span className="sr-only">Memuat stok</span>
      <Skeleton className="h-11 w-full rounded-lg" />
      <div className="grid gap-4 md:grid-cols-2">
        {brands.map(brand => <div key={brand} className="space-y-2"><Skeleton className="h-6 w-24" /><Skeleton className="h-[430px] w-full rounded-lg" /></div>)}
      </div>
    </div>
  );
}

export default function StockMonitoringPage() {
  const [snapshot, setSnapshot] = useState<LowStockSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchLowStock();
      if (request === generation.current) setSnapshot(next);
    } catch (err) {
      if (request !== generation.current) return;
      setError(err instanceof Error ? err.message : 'Gagal memuat stok.');
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const gen = generation;
    return () => { gen.current++; };
  }, [load]);
  // Data lama tetap tampil bila muat ulang gagal; kegagalannya cukup lewat notifikasi.
  useEffect(() => { if (error && snapshot) notify.error(error, 'Stok gagal dimuat ulang.'); }, [error, snapshot]);
  const refresh = () => { void load(); };
  const result = useMemo(() => snapshot && buildLowStock(snapshot), [snapshot]);

  return (
    <div className="min-h-full shrink-0 space-y-4 px-3 pb-4 pt-3">
      <PageHeader title="Stock Monitoring" badge={<Badge variant="secondary" className="whitespace-nowrap"><span className="max-sm:hidden">Stok jual&nbsp;</span>&lt; {LOW_STOCK_LIMIT} pcs</Badge>}>
        <Button variant="outline" size="icon" className="size-8 shadow-none" aria-label="Muat ulang stok" title="Muat ulang" disabled={loading} onClick={refresh}><RefreshCw className={loading ? 'animate-spin' : ''} /></Button>
      </PageHeader>
      {error && !result && <LoadError error={error} onRetry={load} />}
      {loading && !result && <StockSkeleton />}
      {result && (['inProduction', 'waitingProduction'] as const).map(key => {
        const active = key === 'inProduction';
        return (
          <section key={key} className="space-y-3">
            <div className={`rounded-lg border py-2 text-center ${active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              <h2 className="font-bold uppercase">{active ? 'Sudah Proses Produksi' : 'Belum Proses Produksi'}</h2>
              {active && <p className="text-xs italic">Sudah potong &amp; dalam antrean jahit</p>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {brands.map(brand => <BrandTable key={brand} brand={brand} rows={result[key].filter(row => row.brand === brand)} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
