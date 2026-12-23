import { useEffect, useMemo, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { sizedRequirement } from '@/lib/materialRequirement';
import { fetchMaterialSourcing } from '@/services/productionOrders';

/** Satu baris BOM snapshot; hanya yang non-fabric yang tampil di tabel ini. */
export interface AccessoryBomLine {
  id: string;
  category?: string;
  materialId: string;
  /** Sampling BOM may be names-only: a missing rate is unknown, not zero. */
  quantity?: number | null;
  sizeRates?: { size: string; qtyPerPiece: number }[];
  unit: string;
}

interface Props {
  orderId: string;
  lines: readonly AccessoryBomLine[];
  /** Jumlah pcs rencana; null bila rencana variasi belum lengkap. */
  totalPcs: number | null;
  plans: readonly { size?: string | null; plannedQuantity?: number | null }[];
  locked: boolean;
  onBusyChange?: (busy: boolean) => void;
}

/**
 * Baris kain bukan aksesoris: tabel ini khusus non-fabric, sedangkan kain
 * sudah dicatat di blok gelar/output.
 */
function isAccessoryLine(line: { category?: string }): boolean {
  return !(line.category ?? '').toLowerCase().includes('fabric');
}

/** Angka kebutuhan; desimal tetap tampil (mis. benang 0,3 per pcs). */
function formatQty(value: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 15 }).format(value);
}

/**
 * Tabel "Bill of material (aksesoris)" pada stage Prepare:
 * Jenis aksesoris · Detail · Berlaku untuk · Qty / pcs · Total qty · Unit.
 * Kolom TTD, Convert Yard dan Foto aksesoris sengaja tidak dirender.
 */
export function AccessoryBomCard({ orderId, lines, totalPcs, plans }: Props) {
  const [saved, setSaved] = useState<{ id: string; lines: AccessoryBomLine[] } | null>(null);
  const rows = useMemo(() => saved?.id === orderId ? saved.lines.filter(isAccessoryLine) : lines.filter(isAccessoryLine), [saved, orderId, lines]);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = orderId.trim();
    if (!id) return;
    let active = true;
    void fetchMaterialSourcing(id).then(result => {
      if (!active) return;
      if (result.error) setError(result.error.message);
      if (result.data?.saved) setSaved({ id, lines: result.data.rows.map(row => ({ id: row.materialId, category: row.category, materialId: row.materialId, quantity: row.qtyPerPiece, ...(row.sizeRates ? { sizeRates: row.sizeRates } : {}), unit: row.unit })) });
    });
    return () => { active = false; };
  }, [orderId]);

  return <Card aria-label="Bill of material (aksesoris)">
    <CardHeader className="pb-2"><CardTitle className="text-[13px]">Bill of material (aksesoris)</CardTitle></CardHeader>
    <CardContent className="space-y-2">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}><Table className={BOM_TABLE}>
        <TableHeader><TableRow>
          <TableHead>Jenis aksesoris</TableHead>
          <TableHead>Detail</TableHead>
          <TableHead>Berlaku untuk</TableHead>
          <TableHead className="!text-right">Qty / pcs</TableHead>
          <TableHead className="!text-right">Total qty</TableHead>
          <TableHead>Unit</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {rows.length === 0
            ? <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Belum ada aksesoris pada BOM.</TableCell></TableRow>
            : rows.map(line => {
              const total = line.sizeRates || totalPcs == null || line.quantity == null ? null : line.quantity * totalPcs;
              return <TableRow key={line.id} data-material-id={line.materialId}>
                <TableCell>{line.category?.trim() || '—'}</TableCell>
                <TableCell>{line.materialId}</TableCell>
                <TableCell className="whitespace-nowrap">{line.sizeRates?.map(rate => rate.size).join(', ') ?? 'Semua variasi'}</TableCell>
                <TableCell className="text-right tabular-nums">{line.sizeRates?.map(rate => <div key={rate.size}>{rate.size}: {formatQty(rate.qtyPerPiece)}</div>) ?? (line.quantity == null ? '—' : formatQty(line.quantity))}</TableCell>
                <TableCell className="text-right tabular-nums">{line.sizeRates ? sizedRequirement(line.sizeRates, plans) : total == null ? '—' : formatQty(total)}</TableCell>
                <TableCell>{line.unit}</TableCell>
              </TableRow>;
            })}
        </TableBody>
      </Table></CardContent></Card>
    </CardContent>
  </Card>;
}
