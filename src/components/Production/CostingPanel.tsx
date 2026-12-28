import { fetchRestockPrices } from '@/services/costingRestock';
import { useEffect, useRef, useState } from 'react';
import { ListSkeleton } from '@/components/ListSkeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import * as service from '@/services/productionOrders';
import { PRODUCTION_LIFECYCLE_WRITE_ROLES, canApproveProductionCosting } from '@/lib/productionBoardLifecycle';
import { friendlyCostingError } from '@/lib/costingErrors';
import { useAuth } from '@/contexts/AuthContext';
import { ORDER_PRICE_COMPONENTS, type ProductionOrderVariation } from '@/types/pipeline';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';

import { breakdown, materialSubtotals } from '@/lib/costingSummary';
import './costing.css';

type ComponentRow = { key: string; label: string; value: number | null };

const EMPTY_ROWS: ComponentRow[] = ORDER_PRICE_COMPONENTS.map(component => ({
  key: component.key,
  label: component.label,
  value: null,
}));

/** Material Basic = sum of Konveksi Biaya/pcs; missing/incomplete rows count as 0. */
function materialBasicTotal(materials: service.MaterialSourcingRow[]): number {
  return materials.reduce((sum, material) => {
    if (material.providedBy !== 'KONVEKSI') return sum;
    const rates = material.sizeRates?.length
      ? material.sizeRates
      : [{ size: '', qtyPerPiece: material.qtyPerPiece ?? null }];
    for (const rate of rates) {
      if (material.unitPrice == null || rate.qtyPerPiece == null) continue;
      sum += Math.round(material.unitPrice * rate.qtyPerPiece);
    }
    return sum;
  }, 0);
}

/**
 * Step Costing: komponen harga diisi dan disimpan di sini (Request hanya
 * memuat identitas order, variasi, dan sumber material). Owner tetap yang
 * meng-ACC lewat tombol di header, sesuai gate server.
 */
export function CostingPanel({ orderId, onSaved, onSubmitted, onApprove, stage = 'COSTING', readOnly = false }: { readOnly?: boolean; orderId: string; onSaved?: () => void; onSubmitted?: () => void; onApprove?: () => Promise<void> | void; stage?: string }) {
  const { profile } = useAuth();
  const canWrite = stage === 'COSTING' && !readOnly && PRODUCTION_LIFECYCLE_WRITE_ROLES.includes(profile.role);
  const canApprove = !readOnly && canApproveProductionCosting(stage, profile.role);
  const [loaded, setLoaded] = useState<{ orderId: string | null; error: string | null }>({ orderId: null, error: null });
  const lookup = useRef<AbortController | null>(null);
  const [rows, setRows] = useState<ComponentRow[]>(EMPTY_ROWS);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [identity, setIdentity] = useState({ product: '', brand: '', code: '' });
  const [baseline, setBaseline] = useState(EMPTY_ROWS);
  const [materialError, setMaterialError] = useState(false);
  const [materialOrder, setMaterialOrder] = useState('');
  const [plans, setPlans] = useState<ProductionOrderVariation[]>([]);
  const [materials, setMaterials] = useState<service.MaterialSourcingRow[]>([]);

  useEffect(() => {
    let active = true;
    const request = new AbortController();
    lookup.current = request;
    void service.fetchById(orderId).then((result) => {
      if (!active) return;
      if (result.error || !result.data) {
        setLoaded({ orderId, error: result.error?.message ?? 'Harga order tidak tersedia.' });
        return;
      }
      const stored = result.data.pricing?.components ?? [];
      setPlans(result.data.variations ?? []);
      setIdentity({ product:result.data.product, brand:result.data.brand, code:result.data.clientProductionCode || result.data.productionCode });
      const initial = ORDER_PRICE_COMPONENTS.map(component => {
        const match = stored.find(item => item.key === component.key);
        return { key: component.key, label: component.label, value: match?.value ?? null };
      });
      setRows(initial);
      setBaseline(initial);
      setSavedAt(null);
      setSaveError(null);
      setLoaded({ orderId, error: null });
      if (!canWrite || !initial.some(row => row.key !== 'material_basic' && row.value == null)) return;
      void fetchRestockPrices(result.data, request.signal).then(values => {
        if (!active || request.signal.aborted || !values) return;
        // Editing replaces a row even when the user clears it again. Keep the saved baseline intact.
        setRows(current => current.map((row, i) => row === initial[i] && row.value == null && values.has(row.key)
          ? { ...row, value: values.get(row.key) ?? null } : row));
      }).catch(() => { /* History is optional; the current order stays editable. */ });
    });
    return () => { active = false; request.abort(); };
  }, [orderId, canWrite]);

  useEffect(() => {
    let active = true;
    void service.fetchMaterialSourcing(orderId).then((result) => {
      if (!active) return;
      setMaterialError(!!result.error);
      setMaterialOrder(orderId);
      setMaterials(result.data?.rows ?? []);
    });
    return () => { active = false; };
  }, [orderId]);

  // Material Basic is derived, never an editable stored override. While the
  // material projection is still loading, keep the saved value visible.
  const materialBasic = materialOrder === orderId ? materialBasicTotal(materials) : null;
  const pricedRows = rows.map(row => row.key === 'material_basic' && materialBasic != null
    ? { ...row, value: materialBasic } : row);

  async function persistCosting(): Promise<boolean> {
    lookup.current?.abort();
    setSaveError(null);
    const result = await service.saveOrderPrice(orderId, pricedRows.map(row => ({ key: row.key, value: row.value })));
    if (result.error) {
      setSaveError(friendlyCostingError(result.error.message, Object.fromEntries(rows.map(row => [row.key, row.label]))));
      return false;
    }
    setBaseline(pricedRows);
    setSavedAt(new Date().toISOString());
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('costing-queue-changed'));
    onSaved?.();
    return true;
  }

  async function submitCosting() {
    if (busy || !canWrite) return;
    setBusy(true);
    setSaveError(null);
    const ok = await persistCosting();
    setBusy(false);
    if (ok) onSubmitted?.();
  }

  async function approveCosting() {
    if (busy || !canWrite || !canApprove) return;
    setBusy(true);
    setSaveError(null);
    const ok = await persistCosting();
    if (!ok) { setBusy(false); return; }
    await onApprove?.();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('costing-queue-changed'));
    setBusy(false);
  }

  if (loaded.orderId !== orderId) {
    return <ListSkeleton rows={6} rowClassName="h-12" className="p-4" />;
  }
  if (loaded.error) return <Alert variant="destructive"><AlertDescription>{loaded.error}</AlertDescription></Alert>;

  const total = pricedRows.reduce((sum, row) => sum + (row.value ?? 0), 0);

  const groups = breakdown(pricedRows);
  const orderedRows = pricedRows.map((row,index) => ({row,index}));
  const kancing = orderedRows.findIndex(({row}) => row.key === 'jasa_pasang_kancing');
  if (kancing >= 0) orderedRows.splice(4, 0, ...orderedRows.splice(kancing, 1));
  const changed = pricedRows.some((row,i) => row.value !== baseline[i]?.value);
  return <section aria-label="Komponen harga" className="costing-view space-y-4">
    <header className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="costing-heading text-[20px] font-semibold leading-tight tracking-tight">{identity.product} <span className="font-normal text-muted-foreground">/</span> {identity.brand}</h2>
        <p className="mt-1 break-all text-muted-foreground">{identity.code}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-muted-foreground">Total biaya per pcs</p>
        <output className="costing-total text-[25px] font-semibold leading-tight tracking-tight text-[#176651] dark:text-emerald-300">Rp {total.toLocaleString('id-ID')}</output>
      </div>
    </header>
    <div className="costing-layout">
    <Card className={`${BOM_TABLE_CARD} costing-material`}>
      <CardHeader className="flex-row items-center justify-between space-y-0 px-4 py-4">
        <CardTitle className="text-sm font-semibold tracking-tight">Material <span className="ml-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">{materials.length}</span></CardTitle>
        <span className="text-muted-foreground">Per 1 pcs</span>
      </CardHeader>
      <CardContent className={BOM_TABLE_CONTENT}>
        {materialOrder !== orderId ? <ListSkeleton rows={4} className="p-4" /> : materialError ? <Alert variant="destructive"><AlertDescription>Material gagal dimuat.</AlertDescription></Alert> : <>
        <Table className={BOM_TABLE}>
          <TableHeader><TableRow>
            <TableHead>Material</TableHead>
            <TableHead className="w-24">Penyedia</TableHead>
            <TableHead className="w-20 !text-right">Qty/pcs</TableHead>
            <TableHead className="w-16">Satuan</TableHead>
            <TableHead className="w-28 !text-right">Harga satuan</TableHead>
            <TableHead className="w-28 !text-right">Biaya/pcs</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {materials.flatMap(material => (material.sizeRates ?? [{ size: '', qtyPerPiece: material.qtyPerPiece }]).map(rate => {
              const [name, ...variant] = material.materialId.split('|').map(text => text.trim());
              const priced = material.unitPrice != null;
              const complete = priced && rate.qtyPerPiece != null;
              const cost = complete ? (rate.qtyPerPiece as number) * (material.unitPrice as number) : 0;
              const provider = material.providedBy === 'CLIENT' ? 'Client' : material.providedBy === 'KONVEKSI' ? 'Konveksi' : '—';
              return <TableRow key={JSON.stringify([material.materialId, rate.size])}>
                <TableCell><span className="font-medium">{name}{material.variationColor && ` · ${material.variationColor}`}{rate.size && ` · ${rate.size}`}</span>
                  {variant.length > 0 && <span className="block text-[11px] text-muted-foreground">{variant.join(' | ')}</span>}
                </TableCell>
                <TableCell><span className={`rounded-md px-1.5 py-0.5 text-[11px] ${material.providedBy === 'CLIENT' ? 'bg-blue-100 text-blue-800' : material.providedBy === 'KONVEKSI' ? 'bg-green-100 text-green-800' : 'bg-muted text-muted-foreground'}`}>{provider}</span></TableCell>
                <TableCell className="text-right tabular-nums">{rate.qtyPerPiece == null ? '—' : rate.qtyPerPiece.toLocaleString('id-ID', { maximumFractionDigits: 15 })}</TableCell>
                <TableCell className="text-[12px]">{material.unit}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {material.providedBy === 'CLIENT' ? 'Rp 0' : material.providedBy == null ? '—' : priced ? `Rp ${(material.unitPrice ?? 0).toLocaleString('id-ID')}` : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {material.providedBy === 'CLIENT' ? 'Rp 0' : material.providedBy == null || rate.qtyPerPiece == null ? 'Belum lengkap' : complete ? `Rp ${Math.round(cost).toLocaleString('id-ID')}` : 'Belum ada harga'}
                </TableCell>
              </TableRow>;
            }))}
            {materials.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-[12px] text-slate-500">Belum ada material di Request.</TableCell></TableRow>}
          </TableBody>
        </Table>
        {materials.length > 0 && materialSubtotals(materials, plans).map(({size,value}) => <div key={size} className="flex justify-between border-t bg-muted/40 px-4 py-3 font-semibold">
          <span>Subtotal material{size && ` · ${size}`}</span><span>{value == null ? '—' : `Rp ${value.toLocaleString('id-ID')}`}</span>
        </div>)}
        </>}
      </CardContent>
    </Card>

    <Card className="min-w-0 rounded-[13px] shadow-none">
      <CardHeader className="flex-row items-center justify-between space-y-0 px-4 py-4">
        <CardTitle className="text-sm font-semibold tracking-tight">Komponen biaya</CardTitle>
        <span className="text-muted-foreground">Rp / pcs</span>
      </CardHeader>
      <CardContent className="px-4 pb-4">
      <div className="costing-inputs">
      {orderedRows.map(({row,index}) => (
        <label key={row.key} className="costing-field">
          <span className="text-xs text-foreground">{row.key === 'operational' ? 'Operasional' : row.key === 'jasa_pasang_kancing' ? 'Jasa pasang kancing' : row.key === 'material_basic' ? 'Material basic' : row.label}</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">Rp</span>
            <Input
              type="text"
              inputMode="numeric"
              aria-label={`${row.label} per pcs`}
              value={row.value == null ? '' : row.value.toLocaleString('id-ID')}
              disabled={!canWrite || busy || row.key === 'material_basic'}
              onChange={(event) => {
                // Rupiah selalu bilangan bulat: titik/spasi dibuang supaya "26.667"
                // dibaca 26667, bukan 26,667 yang ditolak server sebagai desimal.
                const digits = event.target.value.replace(/[^\d]/g, '');
                const next = digits === '' ? null : Math.min(2147483647, Number(digits));
                setSavedAt(null); setSaveError(null);
                setRows(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, value: next } : item));
              }}
              className="h-[33px] pl-7 pr-2 text-right text-xs font-medium tabular-nums shadow-none md:text-xs"
            />
          </div>
        </label>
      ))}
    </div>

      {total > 0 && <div className="mt-4">
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          {groups.map(g => <span key={g.label} style={{background:g.color,flex:g.amount}} />)}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {groups.map(g => <span key={g.label} title={`Rp ${g.amount.toLocaleString('id-ID')}`}><span className="mr-1 inline-block size-2 rounded-sm" style={{background:g.color}} />{g.label} {Math.round(g.amount * 100 / total)}%</span>)}
        </div>
      </div>}
      </CardContent>
    </Card>
    </div>
    {saveError && <Alert variant="destructive"><AlertDescription>{saveError}</AlertDescription></Alert>}
    {savedAt && !saveError && <p role="status" className="text-[11px] text-muted-foreground">Costing tersimpan.</p>}

    {canWrite && <div className="flex items-center justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={busy || !changed} onClick={() => {lookup.current?.abort();setRows(baseline);setSaveError(null);setSavedAt(null);}}>Atur ulang</Button>
      {canApprove && <Button type="button" variant="secondary" size="sm" className="h-8 text-[12px]" disabled={busy} onClick={() => void approveCosting()}>
        ACC Costing
      </Button>}
      <Button type="button" size="sm" className="h-8 text-[12px]" disabled={busy} onClick={() => void submitCosting()}>
        {busy ? 'Menyimpan…' : 'Submit'}
      </Button>
    </div>}
  </section>;
}
