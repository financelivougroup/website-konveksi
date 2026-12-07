import { useId, useRef, useState } from 'react';
import { calculateManualMarker } from '@/lib/marker';
import type { ManualMarkerInput, ManualMarkerResult } from '@/lib/marker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';

export interface MarkerEditorProps {
  /** Controlled draft. Blank numeric fields emit NaN; only a valid finalization is JSON-safe. */
  value: ManualMarkerInput;
  onChange: (value: ManualMarkerInput) => void;
  /** Parent owns permissions, revision checks, persistence/readback; never starts production here. */
  onFinalize: (input: ManualMarkerInput, result: ManualMarkerResult) => void | Promise<void>;
  pending?: boolean;
  readOnly?: boolean;
  error?: string;
}

const format = (value: number) => value.toLocaleString('id-ID', { maximumSignificantDigits: 7 });

/** Manual estimate, not a nesting tool, readiness flag or production transition. */
export function MarkerEditor({ value, onChange, onFinalize, pending = false, readOnly = false, error }: MarkerEditorProps) {
  const id = useId();
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [localError, setLocalError] = useState('');
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const busy = pending || working;
  const locked = readOnly || busy;
  let result: ManualMarkerResult | null = null;
  let validationError = '';
  try { result = calculateManualMarker(value); }
  catch (failure) { validationError = failure instanceof Error ? failure.message : 'Marker tidak valid.'; }
  const fingerprint = JSON.stringify(value);
  const accepted = confirmed === fingerprint;

  function update(next: ManualMarkerInput) {
    setConfirmed(null);
    setLocalError('');
    onChange(next);
  }

  async function finalize() {
    if (locked || inFlight.current || !result || !accepted) return;
    inFlight.current = true;
    setWorking(true);
    setLocalError('');
    // Detach payload from controlled state; callback success is not proof of persistence.
    const snapshot = { ...value, composition: value.composition.map(line => ({ ...line })) };
    try { await onFinalize(snapshot, calculateManualMarker(snapshot)); setConfirmed(null); }
    catch (failure) { setLocalError(failure instanceof Error ? failure.message : 'Finalisasi marker gagal.'); }
    finally { inFlight.current = false; setWorking(false); }
  }

  const fields = [
    ['lengthMetres', 'Panjang marker (m)', 'any', 0],
    ['widthMetres', 'Lebar kain (m)', 'any', 0],
    ['layers', 'Jumlah layer', '1', 1],
    ['allowanceMetresPerLayer', 'Allowance ekstra panjang per layer (m)', 'any', 0],
    ['wastePercent', 'Waste / loss (%) — kurang dari 100', 'any', 0],
  ] as const;

  return <Card aria-label="Marker manual" aria-busy={busy}>
    <CardHeader><CardTitle>Marker manual</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {(error || localError) && <Alert variant="destructive"><AlertDescription>{[error, localError].filter(Boolean).join(' · ')}</AlertDescription></Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(([field, label, step, min]) => <div key={field} className="space-y-2">
          <Label htmlFor={`${id}-${field}`}>{label}</Label>
          <Input id={`${id}-${field}`} type="number" step={step} min={min} max={field === 'wastePercent' ? 100 : undefined}
            disabled={locked} value={Number.isFinite(value[field]) ? value[field] : ''}
            onChange={event => update({ ...value, [field]: event.target.value === '' ? NaN : Number(event.target.value) })} />
        </div>)}
      </div>
      <section aria-label="Komposisi pcs per layer" className="space-y-2">
        <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}><Table className={BOM_TABLE}><TableHeader><TableRow><TableHead>Variation ID</TableHead><TableHead className="!text-right">Pcs per layer</TableHead><TableHead className="!text-right">Aksi</TableHead></TableRow></TableHeader>
          <TableBody>{value.composition.map((line, index) => <TableRow key={index}>
            <TableCell><Input aria-label={`Variation ID baris ${index + 1}`} disabled={locked} value={line.variationId}
              onChange={event => update({ ...value, composition: value.composition.map((item, i) => i === index ? { ...item, variationId: event.target.value } : item) })} /></TableCell>
            <TableCell><Input aria-label={`Pcs per layer baris ${index + 1}`} type="number" min={1} step={1} disabled={locked}
              value={Number.isFinite(line.piecesPerLayer) ? line.piecesPerLayer : ''}
              onChange={event => update({ ...value, composition: value.composition.map((item, i) => i === index ? { ...item, piecesPerLayer: event.target.value === '' ? NaN : Number(event.target.value) } : item) })} /></TableCell>
            <TableCell className="text-right"><Button type="button" variant="ghost" size="sm" className="h-7 px-2" disabled={locked} aria-label={`Hapus variasi baris ${index + 1}`}
              onClick={() => update({ ...value, composition: value.composition.filter((_, i) => i !== index) })}>Hapus</Button></TableCell>
          </TableRow>)}</TableBody>
        </Table></CardContent></Card>
        <Button type="button" variant="outline" disabled={locked} onClick={() => update({ ...value, composition: [...value.composition, { variationId: '', piecesPerLayer: 1 }] })}>Tambah variasi</Button>
      </section>
      {validationError && <p role="status" className="text-sm text-destructive">{validationError}</p>}
      {result && <section aria-label="Hasil estimasi marker" className="space-y-2">
        <p className="text-sm">Total: {format(result.grossLengthMetres)} m · {format(result.grossAreaSquareMetres)} m² · {format(result.producedPieces)} pcs · {format(result.lengthMetresPerPiece)} m/pcs</p>
        <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}><Table className={BOM_TABLE}><TableHeader><TableRow><TableHead>Variasi</TableHead><TableHead className="!text-right">Pcs dihasilkan</TableHead><TableHead className="!text-right">Alokasi kain (m)</TableHead><TableHead className="!text-right">Alokasi luas (m²)</TableHead></TableRow></TableHeader>
          <TableBody>{result.variations.map(line => <TableRow key={line.variationId}><TableCell>{line.variationId}</TableCell><TableCell className="text-right tabular-nums">{format(line.producedPieces)}</TableCell><TableCell className="text-right tabular-nums">{format(line.allocatedLengthMetres)}</TableCell><TableCell className="text-right tabular-nums">{format(line.allocatedAreaSquareMetres)}</TableCell></TableRow>)}</TableBody>
        </Table></CardContent></Card>
        <p className="text-xs text-muted-foreground">Angka tampilan dibulatkan; payload perhitungan tidak dibulatkan. Estimasi bukan realisasi Cutting.</p>
      </section>}
      <div className="flex items-start gap-2"><Checkbox id={`${id}-confirm`} checked={accepted} disabled={locked || !result} onCheckedChange={checked => setConfirmed(checked === true ? fingerprint : null)} />
        <Label htmlFor={`${id}-confirm`}>Saya telah memeriksa input, aturan loss, dan alokasi sama per pcs untuk marker ini.</Label></div>
      <Button type="button" disabled={locked || !result || !accepted} onClick={() => { void finalize(); }}>{busy ? 'Memproses…' : 'Finalisasi marker secara manual'}</Button>
    </CardContent>
  </Card>;
}
