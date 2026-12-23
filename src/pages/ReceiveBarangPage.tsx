import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DataTable } from '@/components/Table/DataTable';
import { useClientPagination } from '@/hooks/useClientPagination';
import { T_SUB_LABEL, TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';
import { fetchReceiptHistory, fetchReceiveQueue, fetchReceiveStage, formatReceiveDate, type ReceiptHistoryLine, type ReceiveFormData } from '@/services/receiveForm';
import { useAuth } from '@/contexts/AuthContext';
import { PageFooter } from '@/components/Table/PageFooter';
import { ReceiveProof } from '@/components/Production/ReceiveProof';
import PublicReceiveForm from './PublicReceiveForm';

export default function ReceiveBarangPage({ initialOrderId = null, readOnly = false }: { readOnly?: boolean; initialOrderId?: string | null } = {}) {
  const [queue, setQueue] = useState<ReceiveFormData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const { profile } = useAuth();
  const canWrite = !readOnly && ['owner', 'finance', 'inventory'].includes(profile.role);
  const [entry, setEntry] = useState<ReceiveFormData | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [historyOrder, setHistoryOrder] = useState<string | null>(null);
  const [history, setHistory] = useState<ReceiptHistoryLine[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entries, receipts] = await Promise.all([fetchReceiveQueue(), fetchReceiptHistory()]);
      setHistory(receipts);
      setQueue(entries);
      if (initialOrderId && entries.some(entry => entry.order.id === initialOrderId)) setHistoryOrder(initialOrderId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Daftar order belum dapat dimuat.');
      setQueue([]); setHistory([]);
    } finally {
      setLoading(false);
    }
  }, [initialOrderId]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const openEntry = useCallback(async (orderId: string) => {
    setOpening(orderId);
    setError(null);
    try {
      // Form gudang selalu memuat data segar: karyawan aktif, PIC dan tanggal tersimpan.
      const stage = await fetchReceiveStage(orderId);
      if (stage.order.stage !== 'RECEIVE') { await load(); return; }
      setEntry(stage);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Penerimaan order tidak dapat dimuat.');
    } finally { setOpening(null); }
  }, [load]);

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
      <button type="button" className="text-left text-[12px] enabled:underline underline-offset-2"
        disabled={!canWrite || (row as unknown as ReceiveFormData).final}
        onClick={event => { event.stopPropagation(); void openEntry((row as unknown as ReceiveFormData).order.id); }}>
        {(row as unknown as ReceiveFormData).order.productionCode || '—'}
      </button>
    ) },
    { key: 'brand', label: 'Client', width: '130px', render: (row: Record<string, unknown>) => (row as unknown as ReceiveFormData).order.brand || '—' },
    { key: 'product', label: 'Product', width: '190px', render: (row: Record<string, unknown>) => {
      const entry = row as unknown as ReceiveFormData;
      return <div className="min-w-32"><div className="font-medium">{entry.order.product || '—'}</div><div className={T_SUB_LABEL}>{entry.order.productId || 'ID belum tersedia'}</div></div>;
    } },
    { key: 'totalQuantity', label: 'Total qty', width: '100px', align: 'right' as const, render: (row: Record<string, unknown>) => (
      <span className="tabular-nums">{((row as unknown as ReceiveFormData).order.totalQuantity ?? 0).toLocaleString('id-ID')}</span>
    ) },
    { key: 'lastReceivedDate', label: 'Tanggal diterima terakhir', width: '190px', render: (row: Record<string, unknown>) => {
      const entry = row as unknown as ReceiveFormData;
      return entry.lastReceivedDate
        ? <span className="tabular-nums">{formatReceiveDate(entry.lastReceivedDate)}</span>
        : <span className={T_SUB_LABEL}>Belum ada</span>;
    } },
    { key: 'status', label: 'Status', width: '265px', render: (row: Record<string, unknown>) => {
      const item = row as unknown as ReceiveFormData;
      return <div className="flex items-center gap-2">
        <Badge variant="secondary">{item.final ? 'Lengkap' : item.complete ? 'Menunggu konfirmasi' : item.revision ? 'Sebagian' : 'Belum diterima'}</Badge>
        {canWrite && !item.final && <Button size="sm" variant="outline" disabled={opening === item.order.id} onClick={event => { event.stopPropagation(); void openEntry(item.order.id); }}>{opening === item.order.id ? 'Memuat…' : 'Terima'}</Button>}
      </div>;
    } },
  ], [canWrite, opening, openEntry]);

  function selectOrder(orderId: string) {
    receipts.setPage(1);
    setHistoryOrder(orderId);
    setNotice(null);
    // Baris antrean langsung membuka riwayat order tersebut.
    document.getElementById('receive-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const historyRows = historyOrder ? history.filter(line => line.orderId === historyOrder) : history;

  const receipts = useClientPagination(historyRows);
  async function copyWarehouseLink() {
    const url = `${window.location.origin}/terima`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link gudang disalin.');
    } catch { setNotice(url); }
  }

  if (entry) return <PublicReceiveForm key={entry.order.id} entry={entry} onBack={() => {
    setEntry(null); setHistoryOrder(entry.order.id); receipts.setPage(1); void load();
  }} />;

  return (
    <div className="min-h-full min-w-0 shrink-0 space-y-5 px-4 pb-6 pt-3 md:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight"><MobilePageTitle>Inbound · Penerimaan Material</MobilePageTitle></h1>
        </div>
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => void copyWarehouseLink()}>Salin link gudang</Button>
        <ActivityLogButton />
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
              onChange={event => { setSearch(event.target.value); pagination.setPage(1); }}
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
              onRowClick={row => selectOrder((row as unknown as ReceiveFormData).order.id)}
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
          <CardTitle className="text-[14px]">Riwayat Inbound</CardTitle>
          {historyOrder && <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>Menampilkan order {queue.find(item => item.order.id === historyOrder)?.order.productionCode || historyOrder}</span>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={() => { setHistoryOrder(null); receipts.setPage(1); }}>Tampilkan semua</Button>
          </div>}
        </CardHeader>
        <CardContent className="min-w-0 px-3">
          <div className="rounded-lg overflow-hidden">
            <Table className="w-full min-w-[960px] border-collapse text-[12px] font-normal text-neutral-950 dark:text-foreground">
              <TableHeader><TableRow className="border-b border-[#F0F0F0] dark:border-border hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Tanggal</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">No. Inbound</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Kode Produksi Konveksi</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Client</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Order</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Material</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-24 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-right text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Qty</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-20 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Satuan</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-24 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Bukti Foto</TableHead>
                <TableHead className="sticky top-0 z-10 h-10 w-28 whitespace-nowrap bg-[#F2F4F7] px-3 py-2 text-[12px] font-medium text-[#101828] dark:bg-card dark:text-foreground">Diterima Oleh</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {historyRows.length === 0 && <TableRow className="border-b border-[#F0F0F0] bg-[#FFFFFF] dark:border-border dark:bg-card hover:bg-[#F2F4F7] dark:hover:bg-muted"><TableCell colSpan={10} className="px-3 py-2 text-center text-[12px] font-normal text-neutral-950 dark:text-foreground">
                  Belum ada penerimaan tersimpan. Catat lewat form atau pilih order di antrean.
                </TableCell></TableRow>}
                {receipts.pageRows.map((line, index) => <TableRow key={`${line.orderId}-${line.material}-${index}`} className={index % 2 === 1 ? 'border-b border-[#F0F0F0] bg-[#F9FAFA] dark:border-border dark:bg-muted/40 hover:bg-[#F2F4F7] dark:hover:bg-muted' : 'border-b border-[#F0F0F0] bg-[#FFFFFF] dark:border-border dark:bg-card hover:bg-[#F2F4F7] dark:hover:bg-muted'}>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 tabular-nums dark:text-foreground">{formatReceiveDate(line.date ?? (line.updatedAt ? line.updatedAt.slice(0, 10) : null))}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.receiptNo || '—'}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.productionCode || '—'}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.brand || '—'}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.product || '—'}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.material}</TableCell>
                  <TableCell className="px-3 py-2 text-right text-[12px] font-normal text-neutral-950 tabular-nums dark:text-foreground">{line.qty.toLocaleString('id-ID', { maximumFractionDigits: 15 })}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.unit}</TableCell>
                  <TableCell className="px-3 py-2">{line.photoPath ? <ReceiveProof path={line.photoPath} /> : <span className="text-[11px] text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="px-3 py-2 text-[12px] font-normal text-neutral-950 dark:text-foreground">{line.picId || '—'}</TableCell>
                </TableRow>)}
              </TableBody>
            </Table>
          </div>
          <PageFooter page={receipts.page} pageSize={receipts.pageSize} total={historyRows.length} onPageChange={receipts.setPage} onPageSizeChange={receipts.onPageSizeChange} />
        </CardContent>
      </Card>
    </div>
  );
}