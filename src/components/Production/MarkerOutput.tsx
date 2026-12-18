import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import {
  markerOutputRows,
  markerOutputTotals,
  remnantColors,
  type MarkerOutputPlan,
} from '@/lib/markerOutput';
import { SamplingMediaField } from '@/components/Sampling/SamplingMediaField';
import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { uploadMarkerRemnantPhoto } from '@/services/productPhotos';
import * as orders from '@/services/productionOrders';

export interface MarkerOutputProps {
  orderId: string;
  /** Rencana per variasi; warna unik dipakai untuk blok sisa kain. */
  plans: readonly MarkerOutputPlan[];
  /**
   * Konsumsi kain per pcs, diturunkan dari gelar
   * (total panjang semua baris ÷ total pcs semua variasi).
   * `null` berarti gelar belum tersimpan — tabel menampilkan ajakan mengisi,
   * bukan angka 0.
   */
  metresPerPiece: number | null;
  /** Total panjang seluruh baris gelar (meter). */
  totalPanjang: number;
  /** Total lembar seluruh baris gelar. */
  totalLembar: number;
  /** Read-only saat panel Prepare terkunci (stage lewat / bukan role tulis). */
  locked?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onSaved?: (value: orders.MarkerRemnants) => void;
}

function RemnantPhoto({ path, color }: { path?: string | null; color: string }) {
  const preview = useProductPhotoUrl(path);
  return <div className="flex min-h-[160px] items-center justify-center rounded bg-slate-100">
    {preview
      ? <img src={preview} alt={`Sisa kain ${color}`} className="max-h-[80vh] max-w-full h-auto object-contain" />
      : <span className="text-[11px] text-slate-500">Belum ada foto</span>}
  </div>;
}

interface RemnantDraft {
  yards: string;
  photoPath: string | null;
}

const decimal = (value: number) => value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Output marker mengikuti sheet "OUTPUT DETAILS PER DESIGN":
 * tabel pcs + konsumsi kain (m/yard) per warna × size, lalu blok sisa kain
 * per warna dengan foto.
 *
 * Konsumsi kain tidak lagi berasal dari marker manual: angkanya diturunkan
 * dari gelar (`metresPerPiece`), jadi tabel hanya berisi angka setelah gelar
 * tersimpan.
 */
export function MarkerOutput({ orderId, plans, metresPerPiece, locked = false, onPendingChange, onSaved }: MarkerOutputProps) {
  const hasGelar = typeof metresPerPiece === 'number' && Number.isFinite(metresPerPiece) && metresPerPiece > 0;
  const rows = useMemo(
    () => (hasGelar ? markerOutputRows(plans, metresPerPiece) : []),
    [hasGelar, metresPerPiece, plans],
  );
  const totals = useMemo(() => markerOutputTotals(rows), [rows]);
  const colors = useMemo(() => remnantColors(plans), [plans]);

  const [draft, setDraft] = useState<Record<string, RemnantDraft>>({});
  const [loaded, setLoaded] = useState<{ orderId: string | null; error: string | null }>({ orderId: null, error: null });
  const [busy, setBusy] = useState(false);
  const [uploadingColor, setUploadingColor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const [saved, setSaved] = useState(false);
  const loading = loaded.orderId !== orderId || !!loaded.error;

  useEffect(() => {
    if (!orderId.trim()) return;
    let active = true;
    void orders.fetchMarkerRemnants(orderId).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        setLoaded({ orderId, error: result.error?.message ?? 'Sisa kain gagal dimuat' });
        return;
      }
      const next: Record<string, RemnantDraft> = {};
      for (const row of result.data.rows) next[row.color] = { yards: String(row.yards), photoPath: row.photoPath };
      setDraft(next);
      setLoaded({ orderId, error: null });
    });
    return () => { active = false; };
  }, [orderId]);

  // Output pcs/konsumsi hanya masuk akal setelah gelar tersimpan, tetapi sisa
  // kain fisik tetap dicatat walau gelar belum diisi.
  if (!hasGelar && colors.length === 0) return null;

  function update(color: string, patch: Partial<RemnantDraft>) {
    dirty.current = true;
    onPendingChange?.(true);
    setSaved(false);
    setDraft(previous => ({
      ...previous,
      [color]: { ...(previous[color] ?? { yards: '', photoPath: null }), ...patch },
    }));
  }

  function upload(color: string, file: File) {
    setError('');
    onPendingChange?.(true);
    setUploadingColor(color);
    void uploadMarkerRemnantPhoto(orderId, color, file)
      .then(result => {
        if (result.error) throw result.error;
        update(color, { photoPath: result.filePath });
      })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload foto sisa kain gagal'))
      .finally(() => {
        setUploadingColor(null);
        onPendingChange?.(dirty.current);
      });
  }

  async function save() {
    if (locked || loading || busy || uploadingColor !== null) return;
    setError('');
    setSaved(false);
    const payload: orders.MarkerRemnantRow[] = [];
    for (const color of colors) {
      const raw = draft[color]?.yards ?? '';
      const yards = raw.trim() === '' ? Number.NaN : Number(raw);
      if (!Number.isFinite(yards) || yards < 0) {
        setError(`Sisa kain ${color} harus angka 0 atau lebih`);
        return;
      }
      payload.push({ color, yards, photoPath: draft[color]?.photoPath ?? null });
    }
    setBusy(true);
    try {
      const result = await orders.saveMarkerRemnants({ orderId, rows: payload });
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Sisa kain gagal disimpan');
        return;
      }
      dirty.current = false;
      onPendingChange?.(false);
      setSaved(true);
      onSaved?.(result.data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sisa kain gagal disimpan');
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    <Card aria-label="Output per design">
      <CardHeader className="pb-2"><CardTitle className="text-[13px]">Output per design</CardTitle></CardHeader>
      <CardContent>
        <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
          <Table className={BOM_TABLE}>
            <TableHeader><TableRow>
              <TableHead>Warna</TableHead>
              <TableHead>Size</TableHead>
              <TableHead className="!text-right">Pcs</TableHead>
              <TableHead className="!text-right">Konsumsi kain / pcs (meter)</TableHead>
              <TableHead className="!text-right">Konsumsi kain / pcs (yard)</TableHead>
              <TableHead className="!text-right">Konsumsi kain (meter)</TableHead>
              <TableHead className="!text-right">Konsumsi kain (yard)</TableHead>
              <TableHead>Notes</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map(row => <TableRow key={row.variationId}>
                <TableCell className="text-[13px]">{row.color}</TableCell>
                <TableCell className="text-[13px]">{row.size}</TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{row.pcs}</TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.metresPerPiece)}</TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.yardsPerPiece)}</TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.metres)}</TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.yards)}</TableCell>
                <TableCell className="text-[12px] text-slate-400">—</TableCell>
              </TableRow>)}
            </TableBody>
            {hasGelar && <tfoot><TableRow>
              <TableCell colSpan={2} className="text-[12px] font-semibold">Total</TableCell>
              <TableCell className="text-right font-semibold tabular-nums text-[12px]">{totals.pcs}</TableCell>
              <TableCell colSpan={2} />
              <TableCell className="text-right font-semibold tabular-nums text-[12px]">{decimal(totals.metres)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums text-[12px]">{decimal(totals.yards)}</TableCell>
              <TableCell />
            </TableRow></tfoot>}
          </Table>
        </CardContent></Card>
      </CardContent>
    </Card>

    <Card aria-label="Foto sisa kain">
      <CardHeader className="pb-2"><CardTitle className="text-[13px]">Foto | Sisa kain</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {(loaded.error || error) && <Alert variant="destructive"><AlertDescription>{loaded.error || error}</AlertDescription></Alert>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {colors.map(color => {
            const entry = draft[color];
            return <div key={color} className="space-y-1.5 rounded-md border p-2">
              <RemnantPhoto path={entry?.photoPath} color={color} />
              <p className="text-[13px] font-semibold leading-5 text-slate-800">{color}</p>
              <div className="flex items-center gap-2">
                <Input type="number" min={0} step={0.01} inputMode="decimal"
                  aria-label={`Sisa kain ${color} (yard)`}
                  className="h-8 w-24 text-right text-[12px] tabular-nums"
                  disabled={locked || busy || loading} value={entry?.yards ?? ''}
                  onChange={event => update(color, { yards: event.target.value })} />
                <span className="text-[11px] text-slate-500">yard</span>
                <SamplingMediaField id={`marker-remnant-${orderId}-${color}`} label={`Foto sisa kain ${color}`}
                  title={`Foto sisa kain ${color}`} photosOnly compact
                  disabled={locked || busy || loading || uploadingColor !== null}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) upload(color, file);
                  }} />
              </div>
            </div>;
          })}
          {colors.length === 0 && <p className="text-[12px] text-slate-500">Belum ada warna dari rencana variasi.</p>}
        </div>
        {!locked && colors.length > 0 && <div className="flex items-center gap-3">
          <Button type="button" disabled={busy || loading || uploadingColor !== null} onClick={() => { void save(); }}>
            {busy ? 'Menyimpan…' : 'Simpan sisa kain'}
          </Button>
          {saved && <span className="text-xs text-muted-foreground">Sisa kain tersimpan.</span>}
        </div>}
      </CardContent>
    </Card>
  </div>;
}