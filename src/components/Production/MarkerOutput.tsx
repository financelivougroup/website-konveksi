import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import {
  markerOutputRowsByColor,
  markerOutputTotals,
  remnantColors,
  type MarkerOutputPlan,
} from '@/lib/markerOutput';
import { SamplingMediaField } from '@/components/Sampling/SamplingMediaField';
import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { uploadMarkerRemnantPhoto } from '@/services/productPhotos';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';
import * as orders from '@/services/productionOrders';

export interface MarkerOutputProps {
  orderId: string;
  /** Rencana per variasi; warna unik dipakai untuk blok sisa kain. */
  plans: readonly MarkerOutputPlan[];
  /** Baris marker tersimpan; m/pcs per warna diambil dari sini. */
  markerRows: readonly orders.MarkerGelarRow[];
  /** Total panjang seluruh baris gelar (meter). */
  totalPanjang: number;
  /** Total lembar seluruh baris gelar. */
  totalLembar: number;
  /** Daftar people untuk pilihan PIC sisa kain. */
  people: readonly RegisterPenjahitRow[];
  /** Read-only saat panel Prepare terkunci (stage lewat / bukan role tulis). */
  locked?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onSaved?: (value: orders.MarkerRemnants) => void;
}

function RemnantPhoto({ path, color }: { path?: string | null; color: string }) {
  const preview = useProductPhotoUrl(path);
  return <div className="flex min-h-[120px] items-center justify-center rounded bg-slate-100">
    {preview
      ? <img src={preview} alt={`Sisa kain ${color}`} className="max-h-[80vh] max-w-full h-auto object-contain" />
      : <span className="text-[11px] text-slate-500">Belum ada foto</span>}
  </div>;
}

interface RemnantDraft {
  quantityM: string;
  status: '' | 'RETURNED' | 'KEPT';
  photoPath: string | null;
  picId: string;
  date: string;
  notes: string;
}

const blankDraft = (): RemnantDraft => ({
  quantityM: '', status: '', photoPath: null, picId: '', date: '', notes: '',
});

const decimal = (value: number) => value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function draftFromRows(rows: readonly orders.MarkerRemnantRow[]): Record<string, RemnantDraft> {
  const next: Record<string, RemnantDraft> = {};
  for (const row of rows) {
    next[row.markerId] = {
      quantityM: row.status == null && row.quantityM === 0 ? '' : String(row.quantityM),
      status: row.status === 'RETURNED' || row.status === 'KEPT' ? row.status : '',
      photoPath: row.photoPath,
      picId: row.picId ?? '',
      date: row.date ?? '',
      notes: row.notes ?? '',
    };
  }
  return next;
}

function ownerLabel(marker: orders.MarkerRemnantRow, markerRows: readonly orders.MarkerGelarRow[]): string {
  const gelar = markerRows.find(row => row.markerId === marker.markerId);
  const owner = gelar?.members.find(member => member.orderId === marker.ownerOrderId);
  return owner?.product?.trim() || marker.ownerOrderId;
}

/**
 * Output marker mengikuti sheet "OUTPUT DETAILS PER DESIGN":
 * tabel pcs + konsumsi kain (m/yard) per warna × size memakai m/pcs per warna
 * dari marker, lalu blok sisa kain per marker dengan status, PIC, tanggal,
 * catatan, dan foto.
 */
export function MarkerOutput({
  orderId, plans, markerRows, people, locked = false, onPendingChange, onSaved,
}: MarkerOutputProps) {
  const colors = useMemo(() => remnantColors(plans), [plans]);
  const markerByColor = useMemo(() => {
    const map = new Map<string, orders.MarkerGelarRow>();
    for (const row of markerRows) {
      const key = row.color.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, row);
    }
    return map;
  }, [markerRows]);
  const mppByColor = useMemo(() => {
    const record: Record<string, number | null> = {};
    for (const [color, row] of markerByColor) record[color] = row.metresPerPiece;
    return record;
  }, [markerByColor]);
  const rows = useMemo(() => markerOutputRowsByColor(plans, mppByColor), [plans, mppByColor]);
  const totals = useMemo(() => markerOutputTotals(rows), [rows]);
  const markerSignature = markerRows
    .map(row => `${row.markerId}:${row.color}:${row.workCode ?? ''}:${row.metresPerPiece ?? ''}:${row.pcsPerGelar}:${row.totalPcsPerGelar ?? ''}`)
    .join('|');
  const loadKey = `${orderId}|${markerSignature}`;

  const [markers, setMarkers] = useState<orders.MarkerRemnantRow[]>([]);
  const [draft, setDraft] = useState<Record<string, RemnantDraft>>({});
  const [loaded, setLoaded] = useState<{ key: string | null; error: string | null }>({ key: null, error: null });
  const [busy, setBusy] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const statusPending = useRef(false);
  const [saved, setSaved] = useState(false);
  const loading = loaded.key !== loadKey || !!loaded.error;

  function emitPending() {
    onPendingChange?.(dirty.current || statusPending.current);
  }

  useEffect(() => {
    if (!orderId.trim()) return;
    let active = true;
    statusPending.current = true;
    emitPending();
    void orders.fetchMarkerRemnants(orderId).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        statusPending.current = true;
        emitPending();
        setLoaded({ key: loadKey, error: result.error?.message ?? 'Sisa kain gagal dimuat' });
        return;
      }
      const list = result.data.rows;
      setMarkers(list);
      setDraft(draftFromRows(list));
      dirty.current = false;
      statusPending.current = list.some(row => row.isOwner && row.status !== 'RETURNED' && row.status !== 'KEPT');
      emitPending();
      setLoaded({ key: loadKey, error: null });
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, loadKey]);

  if (markerRows.length === 0 && rows.length === 0 && markers.length === 0 && colors.length === 0) return null;

  function update(markerId: string, patch: Partial<RemnantDraft>) {
    dirty.current = true;
    emitPending();
    setSaved(false);
    setDraft(previous => ({
      ...previous,
      [markerId]: { ...(previous[markerId] ?? blankDraft()), ...patch },
    }));
  }

  function upload(markerId: string, color: string, file: File) {
    setError('');
    dirty.current = true;
    emitPending();
    setUploadingId(markerId);
    void uploadMarkerRemnantPhoto(orderId, color, file)
      .then(result => {
        if (result.error) throw result.error;
        update(markerId, { photoPath: result.filePath });
      })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload foto sisa kain gagal'))
      .finally(() => {
        setUploadingId(null);
        emitPending();
      });
  }

  async function save() {
    if (locked || loading || busy || uploadingId !== null) return;
    setError('');
    setSaved(false);
    const payload: orders.MarkerRemnantSaveRowInput[] = [];
    for (const marker of markers) {
      if (!marker.isOwner) continue;
      const entry = draft[marker.markerId] ?? blankDraft();
      const raw = entry.quantityM.trim();
      const quantityM = raw === '' ? Number.NaN : Number(raw);
      if (!Number.isFinite(quantityM) || quantityM < 0) {
        setError(`Sisa kain ${marker.color} harus angka 0 atau lebih`);
        return;
      }
      if (entry.status !== 'RETURNED' && entry.status !== 'KEPT') {
        setError(`Pilih status sisa kain ${marker.color}`);
        return;
      }
      payload.push({
        markerId: marker.markerId,
        quantityM,
        status: entry.status,
        photoPath: entry.photoPath,
        picId: entry.picId.trim() || null,
        date: entry.date.trim() || null,
        notes: entry.notes.trim() || null,
      });
    }
    if (payload.length === 0) return;
    setBusy(true);
    try {
      const result = await orders.saveMarkerRemnants({ orderId, rows: payload });
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Sisa kain gagal disimpan');
        return;
      }
      const list = result.data.rows;
      setMarkers(list);
      setDraft(draftFromRows(list));
      dirty.current = false;
      statusPending.current = list.some(row => row.isOwner && row.status !== 'RETURNED' && row.status !== 'KEPT');
      emitPending();
      setSaved(true);
      onSaved?.(result.data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sisa kain gagal disimpan');
    } finally {
      setBusy(false);
    }
  }

  const ownerRows = markers.filter(marker => marker.isOwner);
  const formDisabled = locked || busy || loading;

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
              {rows.map(row => {
                const marker = markerByColor.get(row.color.trim().toLowerCase());
                const shared = !!marker && (marker.totalPcsPerGelar ?? 0) > marker.pcsPerGelar;
                return <TableRow key={row.variationId}>
                  <TableCell className="text-[13px]">
                    {row.color}
                    {shared && <Badge variant="outline" className="ml-1 h-4 px-1 align-middle text-[9px] font-normal">Bersama</Badge>}
                  </TableCell>
                  <TableCell className="text-[13px]">{row.size}</TableCell>
                  <TableCell className="text-right tabular-nums text-[12px]">{row.pcs}</TableCell>
                  <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.metresPerPiece)}</TableCell>
                  <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.yardsPerPiece)}</TableCell>
                  <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.metres)}</TableCell>
                  <TableCell className="text-right tabular-nums text-[12px]">{decimal(row.yards)}</TableCell>
                  <TableCell className="text-[12px] text-slate-400">—</TableCell>
                </TableRow>;
              })}
            </TableBody>
            {rows.length > 0 && <tfoot><TableRow>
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

    <Card aria-label="Sisa kain">
      <CardHeader className="pb-2"><CardTitle className="text-[13px]">Sisa kain</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {(loaded.error || error) && <Alert variant="destructive"><AlertDescription>{loaded.error || error}</AlertDescription></Alert>}
        <div className="space-y-3">
          {markers.map(marker => {
            const entry = draft[marker.markerId] ?? blankDraft();
            const rowDisabled = formDisabled || uploadingId !== null || !marker.isOwner;
            return <div key={marker.markerId} className="space-y-2 rounded-md border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13px] font-semibold leading-5 text-slate-800">{marker.color}</p>
                {marker.workCode && <span className="text-[11px] text-slate-500">{marker.workCode}</span>}
                {!marker.isOwner && <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                  Ikut marker {ownerLabel(marker, markerRows)}
                </Badge>}
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(120px,180px)_1fr]">
                <div className="space-y-2">
                  <RemnantPhoto path={entry.photoPath} color={marker.color} />
                  <SamplingMediaField id={`marker-remnant-${orderId}-${marker.markerId}`} label={`Foto sisa kain ${marker.color}`}
                    title={`Foto sisa kain ${marker.color}`} photosOnly compact
                    disabled={rowDisabled}
                    onChange={event => {
                      const file = event.target.files?.[0];
                      if (file) upload(marker.markerId, marker.color, file);
                    }} />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Sisa kain (m)</Label>
                    <Input type="number" min={0} step={0.01} inputMode="decimal"
                      aria-label={`Sisa kain ${marker.color} (meter)`}
                      className="h-8 text-right text-[12px] tabular-nums"
                      disabled={rowDisabled} value={entry.quantityM}
                      onChange={event => update(marker.markerId, { quantityM: event.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Status</Label>
                    <Select value={entry.status || undefined} disabled={rowDisabled}
                      onValueChange={value => update(marker.markerId, { status: value as RemnantDraft['status'] })}>
                      <SelectTrigger aria-label={`Status sisa kain ${marker.color}`} className="h-8 text-[12px]">
                        <SelectValue placeholder="Pilih status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="RETURNED">Dikembalikan ke client</SelectItem>
                        <SelectItem value="KEPT">Disimpan di konveksi</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">PIC</Label>
                    <Select value={entry.picId || undefined} disabled={rowDisabled}
                      onValueChange={value => update(marker.markerId, { picId: value })}>
                      <SelectTrigger aria-label={`PIC sisa kain ${marker.color}`} className="h-8 text-[12px]">
                        <SelectValue placeholder="Pilih PIC" />
                      </SelectTrigger>
                      <SelectContent>
                        {people.map(person => <SelectItem key={person.id} value={String(person.id)}>{person.picPenjahit}</SelectItem>)}
                        {entry.picId && !people.some(person => String(person.id) === entry.picId) && (
                          <SelectItem value={entry.picId}>{entry.picId} (tersimpan)</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Tanggal</Label>
                    <AppDatePicker id={`remnant-date-${marker.markerId}`} aria-label={`Tanggal sisa kain ${marker.color}`}
                      className="h-8 text-[12px] [&>input]:h-8 [&>input]:text-[12px] [&>button]:h-8"
                      disabled={rowDisabled} value={entry.date} onChange={day => update(marker.markerId, { date: day })} />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[11px]">Notes</Label>
                    <Input aria-label={`Notes sisa kain ${marker.color}`} disabled={rowDisabled} value={entry.notes}
                      onChange={event => update(marker.markerId, { notes: event.target.value })} />
                  </div>
                </div>
              </div>
            </div>;
          })}
          {markers.length === 0 && <p className="text-[12px] text-slate-500">Belum ada marker.</p>}
        </div>
        {!locked && ownerRows.length > 0 && <div className="flex items-center gap-3">
          <Button type="button" disabled={busy || loading || uploadingId !== null} onClick={() => { void save(); }}>
            {busy ? 'Menyimpan…' : 'Simpan sisa kain'}
          </Button>
          {saved && <span className="text-xs text-muted-foreground">Sisa kain tersimpan.</span>}
        </div>}
      </CardContent>
    </Card>
  </div>;
}
