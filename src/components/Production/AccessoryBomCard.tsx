import { useEffect, useMemo, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SamplingMediaField } from '@/components/Sampling/SamplingMediaField';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { uploadAccessoryPhoto } from '@/services/productPhotos';
import { sizedRequirement } from '@/lib/materialRequirement';
import { fetchMaterialSourcing, fetchAccessoryPhotos, saveAccessoryPhotos } from '@/services/productionOrders';

/** Satu baris BOM snapshot; hanya yang non-fabric yang tampil di tabel ini. */
export interface AccessoryBomLine {
  id: string;
  category?: string;
  materialId: string;
  quantity: number;
  sizeRates?: { size: string; qtyPerPiece: number }[];
  unit: string;
}

function AccessoryPhoto({ path, alt }: { path: string | null; alt: string }) {
  const url = useProductPhotoUrl(path);
  return url ? <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-[11px] font-medium text-primary hover:underline">
    <img src={url} alt={alt} className="size-10 rounded-md border border-border bg-background object-cover" />
    Lihat foto
  </a> : null;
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
 * Tabel "Bill of material (aksesoris)" pada stage Prepare, mengikuti sheet:
 * Jenis aksesoris · Detail · Berlaku untuk · Qty / pcs · Total qty · Unit ·
 * Foto aksesoris. Kolom TTD dan Convert Yard sengaja tidak dirender.
 *
 * Satu foto per material; path disimpan lewat
 * `production_accessory_photos_save` (server menjaga gate sampai PREPARE).
 */
export function AccessoryBomCard({ orderId, lines, totalPcs, plans, locked, onBusyChange }: Props) {
  const [saved, setSaved] = useState<{ id: string; lines: AccessoryBomLine[] } | null>(null);
  const rows = useMemo(() => saved?.id === orderId ? saved.lines.filter(isAccessoryLine) : lines.filter(isAccessoryLine), [saved, orderId, lines]);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = orderId.trim();
    if (!id) return;
    let active = true;
    void fetchMaterialSourcing(id).then(result => {
      if (!active) return;
      if (result.error) setError(result.error.message);
      if (result.data?.saved) setSaved({ id, lines: result.data.rows.map(row => ({ ...row, id: row.materialId, quantity: row.qtyPerPiece })) });
    });
    void fetchAccessoryPhotos(id).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Foto aksesoris gagal dimuat');
        return;
      }
      setPhotos(result.data.photos);
      setLoadedId(id);
    });
    return () => { active = false; };
  }, [orderId]);

  function selectPhoto(line: AccessoryBomLine, file: File) {
    if (locked || busyId || loadedId !== orderId) return;
    onBusyChange?.(true);
    setError('');
    setBusyId(line.materialId);
    void (async () => {
      const upload = await uploadAccessoryPhoto(orderId, line.materialId, file);
      if (upload.error) throw upload.error;
      const next = { ...photos, [line.materialId]: upload.filePath };
      const saved = await saveAccessoryPhotos({ orderId, photos: next });
      if (saved.error) throw saved.error;
      if (saved.data?.photos[line.materialId] !== upload.filePath) throw new Error('Foto aksesoris belum tersimpan.');
      setPhotos(saved.data.photos);
    })()
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload foto aksesoris gagal'))
      .finally(() => { setBusyId(null); onBusyChange?.(false); });
  }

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
          <TableHead>Foto aksesoris</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {rows.length === 0
            ? <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Belum ada aksesoris pada BOM.</TableCell></TableRow>
            : rows.map(line => {
              const total = line.sizeRates || totalPcs == null ? null : line.quantity * totalPcs;
              const path = photos[line.materialId] ?? null;
              return <TableRow key={line.id} data-material-id={line.materialId}>
                <TableCell>{line.category?.trim() || '—'}</TableCell>
                <TableCell>{line.materialId}</TableCell>
                <TableCell className="whitespace-nowrap">{line.sizeRates?.map(rate => rate.size).join(', ') ?? 'Semua variasi'}</TableCell>
                <TableCell className="text-right tabular-nums">{line.sizeRates?.map(rate => <div key={rate.size}>{rate.size}: {formatQty(rate.qtyPerPiece)}</div>) ?? formatQty(line.quantity)}</TableCell>
                <TableCell className="text-right tabular-nums">{line.sizeRates ? sizedRequirement(line.sizeRates, plans) : total == null ? '—' : formatQty(total)}</TableCell>
                <TableCell>{line.unit}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-2">
                    <AccessoryPhoto path={path} alt={`Foto ${line.category ?? line.materialId}`} />
                    <SamplingMediaField id={`accessory-photo-${orderId}-${line.materialId}`} label={`Foto ${line.materialId}`}
                      title={`Foto aksesoris ${line.category ?? line.materialId}`} photosOnly compact
                      disabled={locked || loadedId !== orderId || busyId !== null}
                      onChange={event => {
                        const file = event.target.files?.[0];
                        if (file) selectPhoto(line, file);
                      }} />
                    {busyId === line.materialId && <span className="text-[11px] text-muted-foreground">Mengunggah…</span>}
                  </div>
                </TableCell>
              </TableRow>;
            })}
        </TableBody>
      </Table></CardContent></Card>
    </CardContent>
  </Card>;
}