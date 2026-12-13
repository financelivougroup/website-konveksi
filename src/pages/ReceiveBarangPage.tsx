import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DataTable } from '@/components/Table/DataTable';
import { useClientPagination } from '@/hooks/useClientPagination';
import { T_SUB_LABEL, TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';
import { fetchReceiptHistory, getReceiveFormLink, receiveFormUrl, receiveProofUrl, type ReceiptHistoryLine } from '@/services/receiveForm';
import * as service from '@/services/productionOrders';
import type {
  MaterialSourcingRow,
  ProductionMaterialReceipt,
} from '@/services/productionOrders';
import type { OrderEntryOverview } from '@/types/pipeline';

/**
 * Halaman gudang: mencatat material client yang datang tanpa membuka kartu
 * Production Order.
 *
 * Sumber kebenaran tetap service receipt yang sama dengan `ReceivePanel`
 * (`fetchMaterialSourcing` / `fetchMaterialReceipt` / `saveMaterialReceipt`),
 * jadi gate lifecycle dan validasi server tidak diduplikasi di sini — pesan
 * penolakan server ditampilkan apa adanya.
 */

type ReceiptStatus = 'BELUM' | 'SEBAGIAN' | 'SELESAI';

interface QueueEntry {
  order: OrderEntryOverview;
  sourcing: MaterialSourcingRow[];
  receipt: ProductionMaterialReceipt | null;
  /** null bila detail order gagal dimuat — status tidak boleh dikarang. */
  status: ReceiptStatus | null;
  lastReceivedDate: string | null;
  detailError: string | null;
}


const materialKey = (material: string) => material.trim().toLowerCase();

/**
 * Status dihitung dari jumlah material CLIENT yang sudah punya qty diterima,
 * bukan dari selisih qty: qty rencana bisa berubah dan tidak boleh membuat
 * penerimaan yang sudah dicatat terlihat "belum selesai" secara palsu.
 */
function receiptStatus(sourcing: readonly MaterialSourcingRow[], receipt: ProductionMaterialReceipt | null): ReceiptStatus {
  const clientMaterials = sourcing.filter(row => row.providedBy === 'CLIENT').map(row => materialKey(row.materialId));
  const received = new Set((receipt?.lines ?? []).filter(line => line.qty > 0).map(line => materialKey(line.material)));
  const done = clientMaterials.filter(material => received.has(material)).length;
  if (done === 0) return 'BELUM';
  if (clientMaterials.length > 0 && done >= clientMaterials.length) return 'SELESAI';
  return 'SEBAGIAN';
}

const STATUS_LABEL: Record<ReceiptStatus, string> = {
  BELUM: 'Belum',
  SEBAGIAN: 'Sebagian',
  SELESAI: 'Selesai',
};

const STATUS_VARIANT: Record<ReceiptStatus, 'outline' | 'secondary' | 'default'> = {
  BELUM: 'outline',
  SEBAGIAN: 'secondary',
  SELESAI: 'default',
};


/** Satu permintaan detail per order; jumlah order di tahap Receive biasanya kecil. */
async function loadEntry(order: OrderEntryOverview): Promise<QueueEntry> {
  const [sourcing, receipt] = await Promise.all([
    service.fetchMaterialSourcing(order.id),
    service.fetchMaterialReceipt(order.id),
  ]);
  const rows = sourcing.data?.rows ?? [];
  const saved = receipt.data;
  const detailError = sourcing.error?.message ?? receipt.error?.message ?? null;
  return {
    order,
    sourcing: rows,
    receipt: saved,
    status: detailError ? null : receiptStatus(rows, saved),
    lastReceivedDate: saved?.date ?? null,
    detailError,
  };
}

export default function ReceiveBarangPage({ initialOrderId = null }: { initialOrderId?: string | null } = {}) {
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [historyOrder, setHistoryOrder] = useState<string | null>(null);
  const [history, setHistory] = useState<ReceiptHistoryLine[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordersResult, stagesResult, historyResult] = await Promise.all([
        service.fetchAll(),
        service.fetchLifecycleStages(),
        fetchReceiptHistory(),
      ]);
      setHistory(historyResult.data ?? []);
      if (ordersResult.error || !ordersResult.data) {
        setError(ordersResult.error?.message ?? 'Daftar order belum dapat dimuat.');
        setQueue([]);
        return;
      }
      if (stagesResult.error || !stagesResult.data) {
        setError(stagesResult.error?.message ?? 'Tahap lifecycle order belum dapat dimuat.');
        setQueue([]);
        return;
      }
      const stages = stagesResult.data;
      const receiving = ordersResult.data.filter(order => stages[order.id] === 'RECEIVE');
      const entries = await Promise.all(receiving.map(loadEntry));
      setQueue(entries);
      if (initialOrderId && entries.some(entry => entry.order.id === initialOrderId)) setHistoryOrder(initialOrderId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Daftar order belum dapat dimuat.');
      setQueue([]);
    } finally {
      setLoading(false);
    }
  }, [initialOrderId]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return queue;
    return queue.filter(({ order }) => [order.productionCode, order.brand, order.product]
      .some(value => (value ?? '').toLowerCase().includes(needle)));
  }, [queue, search]);

  const queueRows = useMemo(() => filtered.map(entry => ({ ...entry })), [filtered]);

  const pagination = useClientPagination(queueRows);

  const queueColumns = useMemo(() => [
    { key: 'productionCode', label: 'Kode Produksi', width: '244px', render: (row: Record<string, unknown>) => (
      <span className="font-mono text-[12px]">{(row as unknown as QueueEntry).order.productionCode || '—'}</span>
    ) },
    { key: 'brand', label: 'Client', width: '130px', render: (row: Record<string, unknown>) => (row as unknown as QueueEntry).order.brand || '—' },
    { key: 'product', label: 'Product', width: '190px', render: (row: Record<string, unknown>) => {
      const entry = row as unknown as QueueEntry;
      return <div className="min-w-32"><div className="font-medium">{entry.order.product || '—'}</div><div className={T_SUB_LABEL}>{entry.order.productId || 'ID belum tersedia'}</div></div>;
    } },
    { key: 'totalQuantity', label: 'Total qty', width: '100px', align: 'right' as const, render: (row: Record<string, unknown>) => (
      <span className="tabular-nums">{((row as unknown as QueueEntry).order.totalQuantity ?? 0).toLocaleString('id-ID')}</span>
    ) },
    { key: 'lastReceivedDate', label: 'Tanggal diterima terakhir', width: '190px', render: (row: Record<string, unknown>) => {
      const entry = row as unknown as QueueEntry;
      if (entry.detailError) return <span className={T_SUB_LABEL}>—</span>;
      return entry.lastReceivedDate
        ? <span className="tabular-nums">{entry.lastReceivedDate}</span>
        : <span className={T_SUB_LABEL}>Belum ada</span>;
    } },
    { key: 'link', label: 'Link form', width: '110px', render: (row: Record<string, unknown>) => (
      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]"
        disabled={linkBusy}
        onClick={event => { event.stopPropagation(); void copyFormLink((row as unknown as QueueEntry).order.id); }}>
        Salin link
      </Button>
    ) },
    { key: 'status', label: 'Status', width: '120px', render: (row: Record<string, unknown>) => {
      const entry = row as unknown as QueueEntry;
      if (!entry.status) return <Badge variant="outline" className="whitespace-nowrap">Tidak diketahui</Badge>;
      return <Badge variant={STATUS_VARIANT[entry.status]} className="whitespace-nowrap">{STATUS_LABEL[entry.status]}</Badge>;
    } },
  ], [linkBusy]);

  function selectOrder(orderId: string) {
    setHistoryOrder(orderId);
    setNotice(null);
    // Baris antrean langsung membuka riwayat order tersebut.
    document.getElementById('receive-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const historyRows = historyOrder ? history.filter(line => line.orderId === historyOrder) : history;

  async function copyFormLink(orderId: string) {
    setLinkBusy(true);
    const result = await getReceiveFormLink(orderId);
    setLinkBusy(false);
    if (result.error || !result.data) {
      setNotice(result.error?.message ?? 'Gagal membuat link form.');
      return;
    }
    const url = receiveFormUrl(result.data.token);
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link form disalin. Buka di HP gudang untuk mengisi penerimaan.');
    } catch {
      setNotice(`Link form: ${url}`);
    }
  }

  return (
    <div className="min-h-full min-w-0 shrink-0 space-y-5 px-4 pb-6 pt-3 md:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">Receive Barang</h1>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />Refresh
        </Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      <Card className="min-w-0 overflow-hidden shadow-none">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-base">Antrean Receive</CardTitle>
            <Badge variant="secondary">{queue.length} order</Badge>
          </div>
        </CardHeader>
        <CardContent className="min-w-0 space-y-3 px-3">
          <div className="max-w-md">
            <label htmlFor="receive-barang-search" className="mb-2 block text-sm font-medium">Cari order</label>
            <Input
              id="receive-barang-search"
              placeholder="Kode produksi, client, atau produk…"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>
          {notice && <p role="status" className="mb-2 text-[12px] text-emerald-700">{notice}</p>}
          {loading ? (
            <div role="status" className="py-10 text-center text-[13px] text-muted-foreground">
              <Loader2 className="mr-2 inline h-3.5 w-3.5 animate-spin" /> Memuat order tahap Receive…
            </div>
          ) : (
            <div className={TABLE_TEMPLATE_WRAPPER}>
            <DataTable
              variant="plain"
              fillTemplate
              columns={queueColumns}
              data={pagination.pageRows as unknown as Record<string, unknown>[]}
              totalCount={queueRows.length}
              page={pagination.page}
              pageSize={pagination.pageSize}
              onPageChange={pagination.setPage}
              onPageSizeChange={pagination.onPageSizeChange}
              onRowClick={row => selectOrder((row as unknown as QueueEntry).order.id)}
              emptyMessage={search.trim()
                ? 'Tidak ada order Receive yang cocok dengan pencarian.'
                : 'Belum ada order di tahap Receive.'}
            />
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="receive-history">
        <CardHeader className="pb-2">
          <CardTitle className="text-[14px]">Riwayat penerimaan</CardTitle>
          {historyOrder && <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>Menampilkan order {historyOrder}</span>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => setHistoryOrder(null)}>Tampilkan semua</Button>
          </div>}
        </CardHeader>
        <CardContent className="min-w-0 px-3">
          <div className="rounded-lg overflow-hidden">
            <Table className="w-full min-w-[560px] border-collapse text-[12px] font-normal text-neutral-950 dark:text-foreground">
              <TableHeader><TableRow className="border-b border-[#F0F0F0] dark:border-border hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Tanggal</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Order</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Material</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-24 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-right text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Qty</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-20 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Satuan</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-24 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Foto</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-28 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Diterima oleh</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {historyRows.length === 0 && <TableRow className="border-b border-[#F0F0F0] bg-[#FFFFFF] dark:border-border dark:bg-card hover:bg-[#F2F4F7] dark:hover:bg-muted"><TableCell colSpan={7} className="px-3 py-2 text-center text-[12px] font-normal text-neutral-950 dark:text-foreground">
                  Belum ada penerimaan tersimpan. Catat lewat form atau pilih order di antrean.
                </TableCell></TableRow>}
                {historyRows.map((line, index) => <TableRow key={`${line.orderId}-${line.material}-${index}`} className={index % 2 === 1 ? 'border-b border-[#F0F0F0] bg-[#F9FAFA] dark:border-border dark:bg-muted/40 hover:bg-[#F2F4F7] dark:hover:bg-muted' : 'border-b border-[#F0F0F0] bg-[#FFFFFF] dark:border-border dark:bg-card hover:bg-[#F2F4F7] dark:hover:bg-muted'}>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 tabular-nums dark:text-foreground">{line.date ?? (line.updatedAt ? line.updatedAt.slice(0, 10) : '—')}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.product}{line.brand ? ` · ${line.brand}` : ''}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.material}</TableCell>
                  <TableCell className="px-3 py-2 text-right text-[12px] font-normal text-neutral-950 tabular-nums dark:text-foreground">{line.qty.toLocaleString('id-ID')}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.unit}</TableCell>
                  <TableCell className="px-3 py-2">{line.photoPath ? <a href={receiveProofUrl(line.photoPath)} target="_blank" rel="noreferrer" className="text-[12px] text-blue-600 underline">Lihat</a> : <span className="text-[11px] text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.picId || '—'}</TableCell>
                </TableRow>)}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
