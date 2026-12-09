import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';
import * as service from '@/services/productionOrders';
import { PRODUCTION_LIFECYCLE_WRITE_ROLES } from '@/lib/productionBoardLifecycle';
import { friendlyCostingError } from '@/lib/costingErrors';
import { useAuth } from '@/contexts/AuthContext';
import { ORDER_PRICE_COMPONENTS } from '@/types/pipeline';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';

type ComponentRow = { key: string; label: string; value: number | null };

const EMPTY_ROWS: ComponentRow[] = ORDER_PRICE_COMPONENTS.map(component => ({
  key: component.key,
  label: component.label,
  value: null,
}));

/**
 * Step Costing: komponen harga diisi dan disimpan di sini (Request hanya
 * memuat identitas order, variasi, dan sumber material). Owner tetap yang
 * meng-ACC lewat tombol di header, sesuai gate server.
 */
export function CostingPanel({ orderId, onSaved }: { orderId: string; onSaved?: () => void }) {
  const { profile } = useAuth();
  const canWrite = PRODUCTION_LIFECYCLE_WRITE_ROLES.includes(profile.role);
  const [loaded, setLoaded] = useState<{ orderId: string | null; error: string | null }>({ orderId: null, error: null });
  const [rows, setRows] = useState<ComponentRow[]>(EMPTY_ROWS);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [materials, setMaterials] = useState<service.MaterialSourcingRow[]>([]);

  useEffect(() => {
    let active = true;
    void service.fetchById(orderId).then((result) => {
      if (!active) return;
      if (result.error || !result.data) {
        setLoaded({ orderId, error: result.error?.message ?? 'Harga order tidak tersedia.' });
        return;
      }
      const stored = result.data.pricing?.components ?? [];
      setRows(ORDER_PRICE_COMPONENTS.map(component => {
        const match = stored.find(item => item.key === component.key);
        return { key: component.key, label: component.label, value: match?.value ?? null };
      }));
      setLoaded({ orderId, error: null });
    });
    return () => { active = false; };
  }, [orderId]);

  useEffect(() => {
    let active = true;
    void service.fetchMaterialSourcing(orderId).then((result) => {
      if (!active) return;
      setMaterials(result.data?.rows ?? []);
    });
    return () => { active = false; };
  }, [orderId]);

  async function save() {
    if (busy || !canWrite) return;
    setBusy(true);
    setSaveError(null);
    const result = await service.saveOrderPrice(orderId, rows.map(row => ({ key: row.key, value: row.value })));
    setBusy(false);
    if (result.error) {
      setSaveError(friendlyCostingError(result.error.message, Object.fromEntries(rows.map(row => [row.key, row.label]))));
      return;
    }
    setSavedAt(new Date().toISOString());
    onSaved?.();
  }

  if (loaded.orderId !== orderId) {
    return <p role="status" className="text-sm"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Memuat komponen harga…</p>;
  }
  if (loaded.error) return <Alert variant="destructive"><AlertDescription>{loaded.error}</AlertDescription></Alert>;

  const total = rows.reduce((sum, row) => sum + (row.value ?? 0), 0);

  return <section aria-label="Komponen harga" className="space-y-3">
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-[13px]">Cost Per Pcs</CardTitle></CardHeader>
      <CardContent>
        <p className="text-lg font-semibold tabular-nums">Rp{total.toLocaleString('id-ID')}</p>
      </CardContent>
    </Card>

    <Card className={BOM_TABLE_CARD}>
      <CardHeader className="pb-2"><CardTitle className="text-[13px]">Material</CardTitle></CardHeader>
      <CardContent className={BOM_TABLE_CONTENT}>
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
            {materials.map(material => {
              const priced = material.unitPrice != null;
              const cost = priced ? material.qtyPerPiece * (material.unitPrice ?? 0) : 0;
              return <TableRow key={material.materialId}>
                <TableCell>{material.materialId}</TableCell>
                <TableCell className="text-[12px] text-muted-foreground">{material.providedBy === 'CLIENT' ? 'Client' : 'Konveksi'}</TableCell>
                <TableCell className="text-right tabular-nums">{material.qtyPerPiece.toLocaleString('id-ID')}</TableCell>
                <TableCell className="text-[12px]">{material.unit}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {material.providedBy === 'CLIENT' ? 'Rp0' : priced ? `Rp${(material.unitPrice ?? 0).toLocaleString('id-ID')}` : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {material.providedBy === 'CLIENT' ? 'Rp0' : priced ? `Rp${Math.round(cost).toLocaleString('id-ID')}` : 'Belum ada harga'}
                </TableCell>
              </TableRow>;
            })}
            {materials.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-[12px] text-slate-500">Belum ada material di Request.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {rows.map((row, index) => (
        <label key={row.key} className="space-y-1">
          <span className="text-[12px] font-medium text-foreground">{row.label}</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[12px] text-slate-400">Rp</span>
            <Input
              type="text"
              inputMode="numeric"
              aria-label={`${row.label} per pcs`}
              value={row.value == null ? '' : row.value.toLocaleString('id-ID')}
              disabled={!canWrite || busy}
              onChange={(event) => {
                // Rupiah selalu bilangan bulat: titik/spasi dibuang supaya "26.667"
                // dibaca 26667, bukan 26,667 yang ditolak server sebagai desimal.
                const digits = event.target.value.replace(/[^\d]/g, '');
                const next = digits === '' ? null : Math.min(2147483647, Number(digits));
                setRows(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, value: next } : item));
              }}
              className="h-8 pl-8 text-right text-[13px] tabular-nums"
            />
          </div>
        </label>
      ))}
    </div>

    {saveError && <Alert variant="destructive"><AlertDescription>{saveError}</AlertDescription></Alert>}
    {savedAt && !saveError && <p role="status" className="text-[11px] text-muted-foreground">Costing tersimpan.</p>}

    {canWrite && <div className="flex items-center gap-2">
      <Button type="button" size="sm" className="h-8 text-[12px]" disabled={busy} onClick={() => void save()}>
        {busy ? 'Menyimpan…' : 'Simpan costing'}
      </Button>
    </div>}
  </section>;
}
