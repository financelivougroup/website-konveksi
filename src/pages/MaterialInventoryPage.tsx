import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { Check, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { AppSelect } from '@/components/AppSelect';
import { LoadError } from '@/components/LoadError';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { notify } from '@/lib/notify';
import { ProductionListGrid as Grid } from '@/components/Table/ProductionListGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  deliveryProofFor, formatDateDMY, loadInventory, lotRows, permissions, physicalCount, qty,
  type Count, type DeliveryProof, type LotRow,
} from '@/components/MaterialInventory/inventory';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { randomUuid } from '@/lib/utils';
import { receiptEvidence, readDelivery, type DeliverySnapshot } from '@/services/delivery';
import { countStock, decideCount, read, type MaterialInventory } from '@/services/materialInventory';
import { fetchAll as fetchOrders } from '@/services/productionOrders';

const statuses: Record<Count['status'], string> = { PENDING: 'Menunggu', APPROVED: 'Disetujui', REJECTED: 'Ditolak' };
const headers = ['Client', 'Order', 'Material', 'Satuan', 'Diterima', 'Terpakai', 'Sisa', 'Fisik', 'Bukti Keluar'];

export function MaterialInventoryPage({ access, initialCount }: { access: AccessLevel; initialCount?: string }) {
  const { profile } = useAuth();
  if (access === 'none') return <p role="alert" className="p-4 text-sm">Akses stok material tidak tersedia.</p>;
  return <Inventory initialCount={initialCount} key={`${profile.id}:${profile.role}:${access}`} rights={permissions(profile.role, access)} />;
}

function Inventory({ rights, initialCount }: { initialCount?: string; rights: ReturnType<typeof permissions> }) {
  const [client, setClient] = useState('');
  const [data, setData] = useState<MaterialInventory | null>(null);
  const [delivery, setDelivery] = useState<DeliverySnapshot | null>(null);
  /** Kode Produksi Konveksi per id order, termasuk order yang belum sampai Delivery. `null` selama dimuat. */
  const [orderCodes, setOrderCodes] = useState<ReadonlyMap<string, string> | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const jumped = useRef(false);
  const loading = !failure && !data;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadInventory(read, true, signal).then(result => {
      if (signal.aborted) return;
      // Jumps from an approval item scope the table to the client owning that count's lot.
      if (!jumped.current && initialCount) {
        jumped.current = true;
        const count = result.counts.find(value => value.id === initialCount);
        const lot = count && result.balances.find(value => value.lotId === count.lotId);
        if (lot) setClient(lot.owner);
      }
      setData(result);
    }, error => { if (!signal.aborted) setFailure(error ?? new Error('Stok gagal dimuat.')); });
    void (async () => {
      try {
        const snapshot = await readDelivery();
        if (!signal.aborted) setDelivery(snapshot);
      } catch {
        if (!signal.aborted) setDelivery(null);
      }
    })();
    void fetchOrders().catch(() => ({ data: null })).then(({ data: orders }) => {
      if (!signal.aborted) setOrderCodes(new Map((orders ?? []).map(order => [order.id, order.productionCode])));
    });
    return () => controller.abort();
  }, [revision, initialCount]);

  function reload(notice = '') {
    if (notice) notify.success(notice);
    setFailure(null);
    setData(null);
    setRevision(value => value + 1);
  }

  const clients = [...new Set(data?.balances.map(lot => lot.owner))].sort();
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-3 pb-4 pt-3">
    <PageHeader title="Material Inventory" filters={
      <AppSelect bare id="stock-client" key={client} placeholder="Semua Client" triggerClassName="h-8 w-44 text-xs"
        value={client} disabled={loading} onValueChange={setClient} options={clients.map(value => ({ value, label: value }))} />
    }>
      <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang stok" title="Muat ulang" disabled={loading} onClick={() => reload()}>
        <RefreshCw className="size-4" />
      </Button>
    </PageHeader>
    {failure !== null && <LoadError error={failure} onRetry={() => reload()} />}
    {loading && <TableSkeleton columns={headers.length} />}
    {data && <div className="flex min-h-0 flex-1 flex-col">
      <InventoryTable key={client} data={data} client={client} delivery={delivery} orderCodes={orderCodes} rights={rights} saved={reload} />
    </div>}
  </div>;
}

interface TableProps {
  data: MaterialInventory;
  client: string;
  delivery: DeliverySnapshot | null;
  orderCodes: ReadonlyMap<string, string> | null;
  rights: ReturnType<typeof permissions>;
  saved: (notice?: string) => void;
}

function InventoryTable({ data, client, delivery, orderCodes, rights, saved }: TableProps) {
  const rows = lotRows(data, client);
  return <Grid rows={rows} headers={headers} cells={row => [
    row.lot.owner,
    // Id internal hanya jalan terakhir, jangan sampai berkedip sebelum kodenya datang.
    !row.lot.orderId ? '—' : orderCodes ? orderCodes.get(row.lot.orderId) || row.lot.orderId : <Skeleton key="order" className="h-4 w-44" />,
    row.lot.material,
    row.lot.unit,
    qty(row.received),
    qty(row.terpakai),
    <span key="sisa" className={row.sisa < 0 ? 'text-destructive' : undefined}>{qty(row.sisa)}</span>,
    <PhysicalCell key="fisik" row={row} rights={rights} saved={saved} />,
    <ProofCell key="bukti" proof={delivery ? deliveryProofFor(row.lot.orderId, delivery) : null} />,
  ]} />;
}

function PhysicalCell({ row, rights, saved }: { row: LotRow; rights: ReturnType<typeof permissions>; saved: (notice: string) => void }) {
  const { lot, count } = row;
  const [raw, setRaw] = useState(count ? String(count.actual) : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<'count' | 'decision' | null>(null);
  const check = physicalCount(lot, raw);
  const problem = 'error' in check ? check.error : '';
  const canDecide = count ? rights.decide(count) : false;
  const pending = count?.status === 'PENDING';

  async function save() {
    if (saving || !('input' in check)) return;
    setSaving('count');
    setError('');
    try {
      const result = await countStock({ id: randomUuid(), ...check.input });
      if (result.data !== true) throw result.error;
      saved('Hitung fisik diajukan.');
    } catch {
      setError('Hitung fisik belum terkonfirmasi. Coba lagi.');
      setSaving(null);
    }
  }

  async function decide(approve: boolean) {
    if (saving || !count) return;
    setSaving('decision');
    setError('');
    try {
      const result = await decideCount({ id: count.id, approve });
      if (result.data !== true) throw result.error;
      saved(approve ? 'Hitung fisik disetujui.' : 'Hitung fisik ditolak.');
    } catch {
      setError('Keputusan belum terkonfirmasi. Coba lagi.');
      setSaving(null);
    }
  }

  return <div className="flex min-w-0 flex-col gap-1">
    <div className="flex items-center gap-0.5">
      <Input value={raw} inputMode="decimal" disabled={!rights.write || saving !== null}
        aria-label={`Fisik ${lot.material} lot ${lot.lot}`} aria-invalid={raw.trim() !== '' && !!problem}
        className="h-7 w-14 px-1.5 text-xs" onChange={event => { setRaw(event.target.value); setError(''); }} />
      {rights.write && <Button type="button" size="sm" variant="outline" className="h-7 w-6 shrink-0 p-0"
        aria-label={`Simpan hitung fisik ${lot.material} lot ${lot.lot}`} disabled={saving !== null || !!problem}
        onClick={() => void save()}><Check className="size-3" /></Button>}
    </div>
    {pending && <div className="flex flex-wrap items-center gap-1">
      <Badge variant="secondary" className="text-[11px]">{statuses.PENDING}</Badge>
      {canDecide && <>
        <Button type="button" size="sm" className="h-6 px-1.5 text-[11px]" disabled={saving !== null} onClick={() => void decide(true)}>Setujui</Button>
        <Button type="button" size="sm" variant="outline" className="h-6 px-1.5 text-[11px]" disabled={saving !== null} onClick={() => void decide(false)}>Tolak</Button>
      </>}
    </div>}
    {count && !pending && <Badge variant="outline" className="w-fit text-[11px]">{statuses[count.status]}</Badge>}
    {raw.trim() !== '' && problem && <p className="text-[11px] leading-tight text-destructive">{problem}</p>}
    {error && <p role="alert" className="text-[11px] leading-tight text-destructive">{error}</p>}
  </div>;
}

function ProofCell({ proof }: { proof: DeliveryProof | null }) {
  const [shown, setShown] = useState<{ key: string; source: string } | null>(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  if (!proof) return <span className="text-xs">—</span>;
  if (proof.status === 'none') return <span className="text-xs">Belum dikirim</span>;
  if (proof.status === 'sent') return <span className="text-xs">Dikirim, belum diterima</span>;
  const received = proof;
  const photoKey = `${received.receipt.id}:photo`;
  const signatureKey = `${received.receipt.id}:signature`;

  async function open(kind: 'photo' | 'signature') {
    const key = `${received.receipt.id}:${kind}`;
    if (loading) return;
    setLoading(key);
    setError('');
    try {
      setShown({ key, source: await receiptEvidence(received.receipt.id, kind) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bukti tidak tersedia.');
    } finally {
      setLoading('');
    }
  }

  const label = shown?.key === photoKey ? 'Foto penerimaan' : shown?.key === signatureKey ? 'Tanda tangan penerima' : '';
  return <div className="flex min-w-0 flex-col items-start gap-1 text-xs">
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span className="font-medium">{formatDateDMY(received.date)}</span>
      <span>{received.receipt.receiver}</span>
    </div>
    {(received.photo || received.signature) && <div className="flex flex-wrap gap-3">
      {received.photo && <Button type="button" variant="link" size="sm" className="h-auto w-fit p-0 text-xs" disabled={!!loading}
        onClick={() => void open('photo')}>{loading === photoKey ? 'Memuat…' : 'Foto penerimaan'}</Button>}
      {received.signature && <Button type="button" variant="link" size="sm" className="h-auto w-fit p-0 text-xs" disabled={!!loading}
        onClick={() => void open('signature')}>{loading === signatureKey ? 'Memuat…' : 'Tanda tangan penerima'}</Button>}
    </div>}
    {shown && label && <figure className="grid gap-1">
      <img className="h-auto max-h-44 max-w-full object-contain" src={shown.source}
        alt={`${label} ${received.receipt.receiver}`} />
      <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
    </figure>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}