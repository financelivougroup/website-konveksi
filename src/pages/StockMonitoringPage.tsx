import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { ListFilter, RefreshCw, Search } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { toOptions } from '@/components/selectOptions';
import { PageFooter } from '@/components/Table/PageFooter';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildLowStock, filterLowStockRows, LOW_STOCK_LIMIT } from '@/lib/lowStock';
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
          <div className="relative min-w-0 max-w-56">
            <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
            <Input type="search" aria-label={`Cari produk atau variasi ${brand}`} className="h-8 pl-8 text-xs" placeholder="Cari produk, variasi…"
              value={filters.search ?? ''} onChange={event => change({ ...filters, search: event.target.value })} />
          </div>
        </div>
        <div className={pageSize > 10 ? '[&>div]:max-h-96' : undefined}>
          <Table className="whitespace-nowrap text-xs [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-8 [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted [&_th]:px-2 [&_th]:text-xs">
            <TableHeader><TableRow>
              <TableHead>Urutan</TableHead><TableHead>Nama Produk</TableHead><TableHead>Variasi</TableHead>
              <TableHead aria-sort="ascending" className="text-right">Stok jual ↑</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {paginate(filtered, current, pageSize).map((row, i) => (
                <TableRow key={row.id}>
                  <TableCell className="tabular-nums text-muted-foreground">{(current - 1) * pageSize + i + 1}</TableCell>
                  <TableCell title={row.productId ?? undefined}>{row.product}</TableCell>
                  <TableCell title={row.variationId ?? undefined}>
                    <Badge variant="secondary" className="mr-1 bg-sky-100 font-normal text-sky-900">Color: {row.color ?? '—'}</Badge>
                    <Badge variant="secondary" className="bg-violet-100 font-normal text-violet-900">Size: {row.size ?? '—'}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{row.sellable}</TableCell>
                </TableRow>
              ))}
              {!filtered.length && <TableRow><TableCell colSpan={4} className="h-20 text-center text-muted-foreground">Tidak ada variasi yang sesuai.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
        <PageFooter page={current} pageSize={pageSize} total={filtered.length} unit="variasi" className="border-0 border-t"
          pageSizes={[10, 20, 50]} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
      </Card>
    </article>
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
      if (request === generation.current) setError(err instanceof Error ? err.message : 'Gagal memuat monitoring stok.');
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const gen = generation;
    return () => { gen.current++; };
  }, [load]);
  const result = useMemo(() => snapshot && buildLowStock(snapshot), [snapshot]);

  return (
    <div className="min-h-full shrink-0 space-y-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold"><MobilePageTitle>Low Stock Monitoring</MobilePageTitle> <Badge variant="secondary">Stok jual &lt; {LOW_STOCK_LIMIT} pcs</Badge></h1>
        <Button variant="outline" size="sm" disabled={loading} onClick={load}><RefreshCw className={loading ? 'animate-spin' : ''} />Muat ulang</Button>
        <ActivityLogButton />
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{result && 'Menampilkan data sebelumnya. '}{error}</AlertDescription></Alert>}
      {loading && !result && <Skeleton className="h-72 w-full" />}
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
