import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AccessoryBomCard } from '@/components/Production/AccessoryBomCard';
import { blankGelarRow, gelarNumber, gelarTotals, type GelarDraftRow } from '@/lib/markerGelar';
import { GelarKainCard } from '@/components/Production/GelarKainCard';
import { MarkerOutput } from '@/components/Production/MarkerOutput';
import { MarkerPhotoCard } from '@/components/Production/MarkerPhotoCard';
import { MaterialClientSummaryCard } from '@/components/Production/MaterialClientSummaryCard';
import type { ProductionPreparation } from '@/services/productionPreparation';
import * as orders from '@/services/productionOrders';
import { uploadMarkerGelarPhoto } from '@/services/productPhotos';
import type { AppRole } from '@/types/pipeline';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';

interface Props {
  readOnly?: boolean;
  onSubmitCutting?: () => void;
  submitting?: boolean;
  value: ProductionPreparation;
  role: AppRole;
  people: RegisterPenjahitRow[];
  /** Dipanggil setelah sisa kain per marker tersimpan (bukan bagian save gelar). */
  onRemnantsSaved?: (value: orders.MarkerRemnants) => void;
}

const emptyPhotos = (): orders.MarkerGelarPhotos => ({ marker: null, onFabric: null, cutResult: null });

/** Warna unik dari rencana variasi, urut kemunculan pertama. */
function planColors(plans: ProductionPreparation['plans']): string[] {
  const seen = new Set<string>();
  const colors: string[] = [];
  for (const plan of plans) {
    const color = plan.color?.trim();
    if (!color || seen.has(color.toLowerCase())) continue;
    seen.add(color.toLowerCase());
    colors.push(color);
  }
  return colors;
}

/**
 * Gabungkan baris tersimpan dengan warna rencana.
 *
 * Baris tersimpan dipertahankan (termasuk warna yang sudah tidak ada di
 * rencana dan baris bersama milik order lain yang read-only) supaya menyimpan
 * ulang tidak menghapus data fisik yang sudah dicatat; warna rencana yang
 * belum punya baris ditambahkan kosong.
 */
function draftRows(saved: readonly orders.MarkerGelarRow[], colors: readonly string[], orderId: string): GelarDraftRow[] {
  const rows: GelarDraftRow[] = saved.map(row => ({
    color: row.color,
    workCode: row.workCode ?? '',
    panjangPerGelar: String(row.panjangPerGelar),
    jumlahGelar: String(row.jumlahGelar),
    notes: row.notes ?? '',
    markerId: row.markerId,
    isOwner: row.isOwner,
    ownerOrderId: row.ownerOrderId,
    pcsPerGelar: String(row.pcsPerGelar),
    totalPcsPerGelar: row.totalPcsPerGelar,
    metresPerPiece: row.metresPerPiece,
    members: row.members.map(member => ({
      orderId: member.orderId,
      product: member.product,
      pcsPerGelar: member.pcsPerGelar,
    })),
    sharedWith: row.isOwner
      ? row.members
        .filter(member => member.orderId !== orderId)
        .map(member => ({ orderId: member.orderId, pcsPerGelar: String(member.pcsPerGelar) }))
      : [],
  }));
  const known = new Set(rows.map(row => row.color.toLowerCase()));
  for (const color of colors) {
    if (!known.has(color.toLowerCase())) {
      rows.push(blankGelarRow(color));
      known.add(color.toLowerCase());
    }
  }
  return rows;
}

/**
 * Stage Prepare persis template sheet:
 * Foto Marker → Gelar Kain (PIC + tanggal + tabel) → Foto marker di atas kain
 * sudah gelar → Foto selesai potong → Sisa kain + Output details → BOM.
 *
 * Marker manual (panjang/lebar/layer/allowance/waste/komposisi), blok
 * readiness PIC/tanggal/bukti, dan perbandingan rencana dengan realisasi
 * cutting sudah dihapus: kesiapan Cutting sekarang dibuktikan baris gelar di server
 * (`MARKER_NOT_READY`), dan konsumsi kain diturunkan dari gelar.
 */
export function PreparationPanel({ value, role, people, onSubmitCutting, submitting = false, onRemnantsSaved, readOnly = false }: Props) {
  const orderId = value.orderId;
  const colors = useMemo(() => planColors(value.plans), [value.plans]);
  const [rows, setRows] = useState<GelarDraftRow[]>(() => colors.map(blankGelarRow));
  const [picId, setPicId] = useState('');
  const [date, setDate] = useState('');
  const [photos, setPhotos] = useState<orders.MarkerGelarPhotos>(emptyPhotos);
  const [savedGelar, setSavedGelar] = useState<{ rows: orders.MarkerGelarRow[]; date: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState<orders.MarkerGelarPhotoKey | null>(null);
  const [error, setError] = useState('');
  const [remnantsPending, setRemnantsPending] = useState(true);
  const [accessoryBusy, setAccessoryBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [summaryVersion, setSummaryVersion] = useState(0);
  const inFlight = useRef(false);
  // Rencana dibaca lewat ref agar effect hanya berjalan sekali per order:
  // identitas array dari parent bisa berubah tanpa isi berubah, dan memuat
  // ulang di tengah pengisian akan menghapus draft user.
  const plansRef = useRef(value.plans);
  plansRef.current = value.plans;

  useEffect(() => {
    if (!orderId.trim()) return;
    let active = true;
    setLoading(true);
    setLoadError('');
    void orders.fetchMarkerGelar(orderId).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        setLoadError(result.error?.message ?? 'Gelar kain gagal dimuat');
        setLoading(false);
        return;
      }
      const gelar = result.data;
      setPicId(gelar.picId ?? '');
      setDate(gelar.date ?? '');
      setPhotos(gelar.photos);
      setRows(draftRows(gelar.rows, planColors(plansRef.current), orderId));
      setSavedGelar(gelar.rows.length > 0 ? { rows: gelar.rows, date: gelar.date } : null);
      setLoading(false);
    });
    return () => { active = false; };
  }, [orderId]);

  const planComplete = value.plans.length > 0 && value.plans.every(plan => plan.color?.trim() && plan.size?.trim() && plan.plannedQuantity != null && plan.plannedQuantity > 0);
  const locked = readOnly || !planComplete || !['owner', 'inventory'].includes(role) || loading || !!loadError || busy || submitting;
  const gelarReady = !!savedGelar && !dirty && !!picId.trim() && !!date && colors.every(color =>
    savedGelar.rows.some(row => row.color.toLowerCase() === color.toLowerCase()
      && !!row.markerId && row.panjangPerGelar > 0 && row.jumlahGelar > 0));
  const canSubmit = !locked && gelarReady && !photoBusy && !remnantsPending && !accessoryBusy;
  const submitBlockReason = submitting ? '' : loading ? 'Memuat gelar kain…'
    : loadError ? 'Gelar kain gagal dimuat. Muat ulang halaman.'
      : busy ? 'Menyimpan gelar…'
        : photoBusy ? 'Menyimpan foto…'
          : accessoryBusy ? 'Menyimpan BOM aksesori…'
            : !planComplete ? 'Lengkapi Qty Planning setiap variasi.'
              : !savedGelar ? 'Simpan gelar kain terlebih dahulu.'
                : dirty ? 'Simpan perubahan gelar kain terlebih dahulu.'
                  : !picId.trim() ? 'Pilih person in charge gelar.'
                    : !date ? 'Isi tanggal gelar.'
                      : !gelarReady ? 'Lengkapi baris gelar untuk setiap warna lalu simpan.'
                        : remnantsPending ? 'Simpan sisa kain terlebih dahulu.'
                          : '';

  function markDirty() {
    setDirty(true);
    setSavedNote(false);
  }

  const totalPcs = value.plans.every(plan => plan.plannedQuantity != null)
    ? value.plans.reduce((total, plan) => total + (plan.plannedQuantity ?? 0), 0)
    : null;
  // Angka output hanya dari gelar yang SUDAH tersimpan, bukan dari draft.
  const savedTotals = gelarTotals((savedGelar?.rows ?? []).map(row => ({
    panjangPerGelar: row.panjangPerGelar,
    jumlahGelar: row.jumlahGelar,
  })));

  function updateRow(index: number, patch: Partial<GelarDraftRow>) {
    markDirty();
    setRows(previous => previous.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function selectPhoto(kind: orders.MarkerGelarPhotoKey, file: File) {
    setError('');
    if (locked || photoBusy) return;
    setPhotoBusy(kind);
    void uploadMarkerGelarPhoto(orderId, kind, file)
      .then(result => {
        if (result.error) throw result.error;
        setPhotos(previous => ({ ...previous, [kind]: result.filePath }));
        markDirty();
      })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload foto gagal'))
      .finally(() => setPhotoBusy(null));
  }

  async function saveGelar() {
    if (locked || photoBusy || inFlight.current) return;
    setError('');
    if (!picId.trim()) { setError('Pilih person in charge gelar.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError('Isi tanggal gelar.'); return; }
    const payloadRows: orders.MarkerGelarRowInput[] = [];
    for (const row of rows) {
      if (!row.isOwner) continue;
      const panjang = gelarNumber(row.panjangPerGelar);
      const jumlah = gelarNumber(row.jumlahGelar);
      if (panjang == null || panjang <= 0) { setError(`Panjang 1 gelar ${row.color} harus lebih dari 0`); return; }
      if (jumlah == null || jumlah <= 0) { setError(`Jumlah gelar ${row.color} harus lebih dari 0`); return; }
      const shared: orders.MarkerGelarSharedInput[] = [];
      let pcs: number | null = null;
      if (row.sharedWith.length > 0) {
        pcs = gelarNumber(row.pcsPerGelar);
        if (pcs == null || pcs <= 0) { setError(`Pcs/gelar ${row.color} harus lebih dari 0`); return; }
        for (const share of row.sharedWith) {
          const shareOrderId = share.orderId.trim();
          const sharePcs = gelarNumber(share.pcsPerGelar);
          if (!shareOrderId) { setError(`Order bersama ${row.color} wajib dipilih`); return; }
          if (shareOrderId === orderId) { setError(`Order bersama ${row.color} tidak valid`); return; }
          if (sharePcs == null || sharePcs <= 0) { setError(`Pcs/gelar order bersama ${row.color} harus lebih dari 0`); return; }
          if (shared.some(item => item.orderId === shareOrderId)) { setError(`Order bersama ${row.color} duplikat`); return; }
          shared.push({ orderId: shareOrderId, pcsPerGelar: sharePcs });
        }
      }
      const payloadRow: orders.MarkerGelarRowInput = {
        color: row.color,
        workCode: row.workCode.trim() || null,
        panjangPerGelar: panjang,
        jumlahGelar: jumlah,
        notes: row.notes.trim() || null,
        markerId: row.markerId,
      };
      if (shared.length > 0) {
        payloadRow.pcsPerGelar = pcs;
        payloadRow.sharedWith = shared;
      }
      payloadRows.push(payloadRow);
    }
    if (payloadRows.length === 0) { setError('Isi minimal satu baris gelar kain.'); return; }

    inFlight.current = true;
    setBusy(true);
    setSavedNote(false);
    try {
      const result = await orders.saveMarkerGelar({ orderId, picId, date, rows: payloadRows, photos });
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Gelar kain gagal disimpan');
        return;
      }
      const gelar = result.data;
      setPicId(gelar.picId ?? '');
      setDate(gelar.date ?? '');
      setPhotos(gelar.photos);
      setRows(draftRows(gelar.rows, planColors(plansRef.current), orderId));
      setSavedGelar(gelar.rows.length > 0 ? { rows: gelar.rows, date: gelar.date } : null);
      setDirty(false);
      setSavedNote(true);
      setSummaryVersion(previous => previous + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Gelar kain gagal disimpan');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  // Order hasil import tidak punya snapshot BOM sampling. Panel tetap dirender
  // supaya foto marker, gelar kain, dan output bisa diisi manual.
  return <section aria-label="Preparation produksi" className="space-y-4">
    {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}

    <MarkerPhotoCard id={`marker-photo-${orderId}`} title="Foto | Marker" path={photos.marker} alt="Foto marker"
      locked={locked || !!photoBusy} busy={photoBusy === 'marker'} onSelect={file => selectPhoto('marker', file)}
      onRemove={() => { markDirty(); setPhotos(previous => ({ ...previous, marker: null })); }} />

    <div className="space-y-2">
      <GelarKainCard orderId={orderId} rows={rows} picId={picId} date={date} people={people} locked={locked}
        onRowChange={updateRow} onPicChange={id => { markDirty(); setPicId(id); }} onDateChange={day => { markDirty(); setDate(day); }} />
    </div>

    <MarkerPhotoCard id={`marker-on-fabric-photo-${orderId}`} title="Foto | Marker di atas kain sudah gelar" path={photos.onFabric}
      alt="Foto marker di atas kain sudah gelar" locked={locked || !!photoBusy} busy={photoBusy === 'onFabric'}
      onSelect={file => selectPhoto('onFabric', file)}
      onRemove={() => { markDirty(); setPhotos(previous => ({ ...previous, onFabric: null })); }} />

    <MarkerPhotoCard id={`cut-result-photo-${orderId}`} title="Foto | Selesai potong" path={photos.cutResult}
      alt="Foto selesai potong" locked={locked || !!photoBusy} busy={photoBusy === 'cutResult'}
      onSelect={file => selectPhoto('cutResult', file)}
      onRemove={() => { markDirty(); setPhotos(previous => ({ ...previous, cutResult: null })); }} />

    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {(!locked || busy) && <div className="flex flex-wrap items-center gap-3">
      <Button type="button" disabled={busy || photoBusy !== null} onClick={() => { void saveGelar(); }}>
        {busy ? 'Menyimpan…' : 'Simpan gelar'}
      </Button>
      {savedNote && <span className="text-xs text-muted-foreground">Gelar kain tersimpan.</span>}
    </div>}

    <MarkerOutput orderId={orderId} plans={value.plans} markerRows={savedGelar?.rows ?? []} people={people}
      totalPanjang={savedTotals.meter} totalLembar={savedTotals.lembar}
      locked={locked} onPendingChange={setRemnantsPending}
      onSaved={savedRemnant => {
        setSummaryVersion(previous => previous + 1);
        onRemnantsSaved?.(savedRemnant);
      }} />

    <MaterialClientSummaryCard orderId={orderId} refreshKey={summaryVersion} />

    <AccessoryBomCard orderId={orderId} lines={value.snapshot?.lines ?? []} totalPcs={totalPcs} locked={locked} onBusyChange={setAccessoryBusy} plans={value.plans} />

    {onSubmitCutting && !readOnly && ['owner', 'inventory'].includes(role) && <div className="flex flex-wrap items-center justify-end gap-3">
      {!canSubmit && !submitting && <span role="status" className="text-xs text-muted-foreground">
        {submitBlockReason}
      </span>}
      <Button type="button" disabled={!canSubmit} onClick={() => { if (canSubmit) onSubmitCutting(); }}>
        {submitting ? 'Mengirim…' : 'Submit ke Cutting'}
      </Button>
    </div>}
  </section>;
}
