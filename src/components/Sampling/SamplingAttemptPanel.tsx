import { useEffect, useId, useRef, useState } from 'react';
import { History } from 'lucide-react';
import type { AppRole } from '@/types/pipeline';
import type { SamplingProgressMediaRef, SamplingAudit, SamplingBomLine, SamplingMaterialSource, SamplingDecision, SamplingRequest, SamplingStage } from '@/types/sampling';
import { uploadSamplingMedia, samplingMediaUrl } from '@/services/samplingMedia';
import * as materialCatalog from '@/services/materialCatalog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandItem } from '@/components/ui/command';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { canConfirmSamplingBom, canRecordSamplingDecision, samplingAttemptVersion } from '@/lib/sampling';
import { createDraftDiscussionId } from '@/lib/draftDiscussion';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { SamplingMediaField } from './SamplingMediaField';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';

type SamplingAction = void | Promise<void>;

/** Parent handlers capture request/attempt revisions and perform authoritative writes/readback.
 * Role is a display guard only; the backend must derive authenticated actor and role.
 * Resolved callbacks do not imply a saved revision: refresh `request` after persistence.
 */
export interface SamplingAttemptPanelProps {
  request: SamplingRequest;
  viewStage?: SamplingStage;
  role: AppRole;
  pending: boolean;
  error?: string;
  onStartAttempt: () => SamplingAction;
  onUploadPendingChange?: (pending: boolean) => void;
  onSaveProgress?: (note: string, mediaRefs: readonly SamplingProgressMediaRef[], completionDate: string | null) => SamplingAction;
  onSubmitProgress?: (note: string, mediaRefs: readonly SamplingProgressMediaRef[], completionDate: string, allowMissingEvidenceForTesting: boolean) => SamplingAction;
  onSaveWaitingDetails?: (proofPola: string | null, polaMaster: string | null) => SamplingAction;
  onDecision: (decision: SamplingDecision['value'], note: string, clientReportedDate: string, evidenceRef: string | null) => SamplingAction;
  onSaveBom: (lines: readonly (SamplingBomLine & { category: string })[], materialSource: SamplingMaterialSource) => SamplingAction;
  onConfirmBom: (bomRevision: number, note: string, clientReportedDate: string, evidenceRef: string | null) => SamplingAction;
}

function AuditDetails({ audit }: { audit: SamplingAudit }) {
  return <dl className="space-y-1 text-xs text-muted-foreground">
    {audit.note && <div><dt className="inline">Catatan: </dt><dd className="inline whitespace-pre-wrap break-words">{audit.note}</dd></div>}
    {audit.evidenceRef && <div><dt className="inline">Referensi bukti: </dt><dd className="inline break-all">{audit.evidenceRef}</dd></div>}
  </dl>;
}

/** New authoritative revision resets transient fields; no request data is persisted locally. */
export function SamplingAttemptPanel(props: SamplingAttemptPanelProps) {
  if (props.viewStage === 'REQUEST') return null;
  return <SamplingAttemptEditor key={`${props.request.id}:${props.request.revision}`} {...props} />;
}

function SamplingAttemptEditor({ request, viewStage = request.stage, role, pending, error, onStartAttempt, onUploadPendingChange, onSaveProgress, onSubmitProgress, onSaveWaitingDetails, onDecision, onSaveBom, onConfirmBom }: SamplingAttemptPanelProps) {
  const stages: SamplingStage[] = ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'];
  const stage = stages.indexOf(viewStage) <= stages.indexOf(request.stage) ? viewStage : request.stage;
  const currentView = stage === request.stage;
  const showBom = stage === 'WAITING_CONFIRMATION' || stage === 'COMPLETED';
  const fieldId = useId();
  const active = request.attempts.find(attempt => attempt.id === request.activeAttemptId);
  const previous = request.attempts.filter(attempt => active && attempt.sequence < active.sequence).at(-1);
  const reviewEvidence = previous?.decision?.audit.evidenceRef ?? '';
  const reviewMediaUrl = /^https:\/\//i.test(reviewEvidence) ? reviewEvidence : null;
  const reviewPhoto = reviewMediaUrl && /\.(jpe?g|png|webp)(?:[?#]|$)/i.test(reviewMediaUrl);
  const reviewVideo = reviewMediaUrl && /\.(mp4|webm)(?:[?#]|$)/i.test(reviewMediaUrl);
  const [completionDate, setCompletionDate] = useState(active?.completionDate ?? '');
  const [polaMaster, setPolaMaster] = useState(active?.polaMaster ?? '');
  const waitingDirty = polaMaster !== (active?.polaMaster ?? '');
  const waitingEdits = useRef(false);
  const bom = active?.bomRevisions.at(-1);
  const [workNote, setWorkNote] = useState(active?.workNote ?? '');
  const [allowMissingEvidenceForTesting, setAllowMissingEvidenceForTesting] = useState(false);
  const [mediaRefs, setMediaRefs] = useState<readonly SamplingProgressMediaRef[]>(active?.mediaRefs ?? []);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [lines, setLines] = useState<SamplingBomLine[]>(() => bom?.lines.map(line => ({ ...line })) ?? []);
  const [materialSource, setMaterialSource] = useState<SamplingMaterialSource | null>(bom?.materialSource ?? null);
  const [nextSource, setNextSource] = useState<SamplingMaterialSource | null>(null);
  const [catalog, setCatalog] = useState<materialCatalog.MaterialCatalogRow[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [selectedCatalogLines, setSelectedCatalogLines] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (materialSource !== 'KONVEKSI') return;
    let cancelled = false;
    void materialCatalog.list({ includeInactive: false }).then(result => {
      if (cancelled) return;
      setCatalogLoading(false);
      if (result.error) { setCatalogError(result.error.message); setCatalog([]); }
      else { setCatalog(result.data); setCatalogError(''); }
    });
    return () => { cancelled = true; };
  }, [materialSource, catalogRetry]);
  const [decision, setDecision] = useState<SamplingDecision['value']>('APPROVED');
  // The client decision form collects only the client-reported date; note/evidence stay empty.
  const [clientReportedDate, setClientReportedDate] = useState('');
  const [localError, setLocalError] = useState('');
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const busy = pending || working;
  const aligned = currentView && Boolean(active && active.stage === request.stage);
  const canStart = currentView && canRecordSamplingDecision(role) && ((request.stage === 'REQUEST' && !request.activeAttemptId && request.attempts.length === 0) ||
    (aligned && request.stage === 'COMPLETED' && active?.decision?.value === 'REJECTED'));
  const canEditProgress = aligned && active?.stage === 'PROGRESS' && !active.decision && canRecordSamplingDecision(role);
  const canDecide = aligned && active?.stage === 'WAITING_CONFIRMATION' && !active.decision && canRecordSamplingDecision(role);
  // Owner, Inventory and Finance share Sampling start/decision/draft permissions only.
  const canEditBom = aligned && active?.stage === 'WAITING_CONFIRMATION' && active.decision?.value === 'APPROVED' && canRecordSamplingDecision(role);
  const dirty = materialSource !== (bom?.materialSource ?? null) || JSON.stringify(lines) !== JSON.stringify(bom?.lines ?? []);
  const validLines = lines.length > 0 && new Set(lines.map(line => line.id)).size === lines.length &&
    lines.every(line => line.id.trim() && line.materialId.trim() && line.unit.trim() && Number.isFinite(line.quantity) && line.quantity > 0);
  const canConfirm = canEditBom && canConfirmSamplingBom(role) && Boolean(bom && !bom.confirmation) && !dirty && validLines;
  const validDraft = validLines && materialSource !== null && lines.every(line => line.category?.trim()) &&
    (materialSource !== 'KONVEKSI' || (!catalogLoading && !catalogError && lines.every(line =>
      catalog.some(row => row.active && row.materialId === line.materialId && row.category === line.category && row.unit === line.unit) &&
      (bom?.materialSource === 'KONVEKSI' || selectedCatalogLines.has(line.id)))));

  function changeSource(source: SamplingMaterialSource) {
    if (busy || !canEditBom || source === materialSource) return;
    if (lines.length > 0) { setNextSource(source); return; }
    setMaterialSource(source);
    if (source === 'KONVEKSI') setCatalogLoading(true);
  }

  async function run(action: () => SamplingAction) {
    if (pending || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setLocalError('');
    try { await action(); }
    catch (failure) { setLocalError(failure instanceof Error ? failure.message : 'Tindakan sampling gagal. Silakan coba lagi.'); }
    finally { inFlight.current = false; setWorking(false); }
  }

  function auditValid(): boolean {
    const timestamp = Date.parse(clientReportedDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clientReportedDate) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== clientReportedDate) {
      setLocalError('Isi tanggal keputusan/konfirmasi dari client yang valid.');
      return false;
    }
    return true;
  }

  function recordDecision() {
    if (!canDecide || busy || waitingEdits.current || waitingDirty || !auditValid()) return;
    // A rejection is recorded even without a reason; the audit keys stay present but empty.
    // TODO(server rule to relax): public.sampling_mutate still raises
    // 'INVALID_INPUT: rejection reason' for blank note + evidenceRef on REJECTED.
    void run(() => onDecision(decision, '', clientReportedDate, null));
  }

  function pickWorkFile(event: { target: { files: FileList | null } }) {
    setPickedFile(event.target.files?.[0] ?? null);
  }

  function updateLine(id: string, change: Partial<SamplingBomLine>) {
    setLines(current => current.map(line => line.id === id ? { ...line, ...change } : line));
  }

  return <Card className="border-0 shadow-none" aria-label={`Sampling ${request.sampleCode}`} aria-busy={busy}>
    <CardContent className={stage === 'PROGRESS' ? 'space-y-7 p-0' : 'space-y-4 p-0'}>

      {(error || localError) && <Alert variant="destructive"><AlertDescription>{[error, localError].filter(Boolean).join(' · ')}</AlertDescription></Alert>}
      {busy && <p role="status" className="text-sm text-muted-foreground">Memproses sampling…</p>}

      {stage === 'REQUEST' && <section aria-label="Identitas request" className="space-y-3">
        <h3 className="text-sm font-semibold">Request Sampling</h3>
        <dl className="space-y-2 text-sm"><div><dt>Kode sample</dt><dd>{request.sampleCode}</dd></div><div><dt>Client ID</dt><dd>{request.clientId}</dd></div><div><dt>Produk</dt><dd>{request.product}</dd></div></dl>
        {canStart && <Button type="button" disabled={busy} onClick={() => { void run(onStartAttempt); }}>Mulai attempt baru</Button>}
      </section>}
      {(stage === 'PROGRESS' || stage === 'COMPLETED') && <section aria-label="Review attempt sebelumnya" className="border-b pb-6">
        <Card className="overflow-hidden rounded-2xl shadow-none">
          <CardHeader className="h-[53px] flex-row items-center gap-2 space-y-0 border-b px-4 py-0"><History aria-hidden="true" className="size-[18px]" /><CardTitle className="text-base font-semibold">Review attempt sebelumnya</CardTitle></CardHeader>
          <CardContent className="space-y-7 p-4">
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="space-y-2"><Label className="text-sm" htmlFor={`${fieldId}-review-attempt`}>Attempt</Label><Input id={`${fieldId}-review-attempt`} readOnly value={previous ? `Attempt #${previous.sequence}` : 'Belum ada attempt sebelumnya'} /></div>
              <div className="space-y-2"><Label className="text-sm" htmlFor={`${fieldId}-review-version`}>Version</Label><Input id={`${fieldId}-review-version`} readOnly value={previous ? samplingAttemptVersion(previous) : '—'} /></div>
            </div>
            <div className="w-[375px] max-w-full space-y-2"><Label className="text-sm">Foto/Video Review</Label>
              {reviewPhoto ? <img src={reviewMediaUrl!} alt="Foto review attempt sebelumnya" className="aspect-[3/4] w-full rounded-xl border object-contain" /> : reviewVideo ? <video src={reviewMediaUrl!} controls preload="metadata" className="aspect-[3/4] w-full rounded-xl border object-contain" /> : <p className="break-all text-sm text-muted-foreground">{reviewEvidence || 'Belum ada bukti review'}</p>}
            </div>
            <div className="space-y-2"><Label className="text-sm" htmlFor={`${fieldId}-review-note`}>Catatan Penerimaan Sampel</Label><Textarea id={`${fieldId}-review-note`} readOnly className="h-[175px] min-h-[175px] resize-none rounded-[14px] text-sm" value={previous?.decision?.audit.note || ''} placeholder="Belum ada catatan penerimaan" /></div>
          </CardContent>
        </Card>
      </section>}

      {(stage === 'PROGRESS' || stage === 'COMPLETED') && active && <section aria-label="Pengerjaan Sampel" className="space-y-7">
        <div className="space-y-2"><Label className="text-sm" htmlFor={`${fieldId}-work-note`}>Catatan Pengerjaan</Label>
        <Textarea id={`${fieldId}-work-note`} className="h-[140px] min-h-[140px] rounded-[14px] text-sm" value={workNote} readOnly={!canEditProgress} disabled={busy} onChange={event => setWorkNote(event.target.value)} /></div>
        {!canEditProgress && <div className="space-y-2"><SamplingMediaField id={`${fieldId}-work-media`} cameraId={`${fieldId}-work-camera`} label="Bukti Pengerjaan Sampel (Foto/Video)" disabled title="Bukti pengerjaan hanya dapat diubah pada Progress aktif" />{active.evidenceWaivedForTesting && <Badge variant="secondary">Tanpa bukti (testing)</Badge>}</div>}
        {canEditProgress && <>
          <SamplingMediaField id={`${fieldId}-work-media`} cameraId={`${fieldId}-work-camera`} label="Bukti Pengerjaan Sampel (Foto/Video)" disabled={busy} onChange={pickWorkFile} />
          {pickedFile && <p className="text-xs">Belum diunggah: {pickedFile.name}</p>}
          {pickedFile && <Button type="button" variant="outline" disabled={busy} onClick={() => { if (!canEditProgress || !pickedFile) return; const file = pickedFile; void run(async () => {
            onUploadPendingChange?.(true);
            try {
            const result = await uploadSamplingMedia({ requestId: request.id, attemptId: active.id, file });
            if (result.error || !result.data) throw new Error(`${result.error?.message ?? 'Unggah gagal'}. File tetap dipilih. Ulangi unggah; tahap belum berubah.`);
            setMediaRefs(current => [...current, result.data!]); setPickedFile(null);
            } finally { onUploadPendingChange?.(false); }
          }); }}>Unggah bukti</Button>}
        </>}

        {mediaRefs.length > 0 && <ul className="space-y-2">{mediaRefs.map(ref => <li key={ref.path} className="break-all text-xs">{samplingMediaUrl(ref.path) ? <a href={samplingMediaUrl(ref.path)!} target="_blank" rel="noreferrer">{ref.mediaType === 'PHOTO' ? 'Foto' : 'Video'} · {ref.path}</a> : ref.path}</li>)}</ul>}

        <div className="grid gap-6 pt-3 sm:grid-cols-2"><div className="space-y-2"><Label className="text-sm" htmlFor={`${fieldId}-completion-date`}>Tanggal Selesai</Label>{canEditProgress ? <Input id={`${fieldId}-completion-date`} type="date" value={completionDate} disabled={busy} onChange={event => setCompletionDate(event.target.value)} /> : <Input id={`${fieldId}-completion-date`} readOnly value={completionDate || '—'} />}</div></div>
        {canEditProgress && <div data-sampling-progress-footer className="sticky -bottom-4 -mx-4 flex min-h-[72px] flex-wrap items-center justify-end gap-2 border-t bg-background px-4 py-[11px] sm:-bottom-8 sm:-mx-8 sm:px-8">
          <Button type="button" className="h-[50px] min-w-[109px]" variant="outline" disabled={busy || !onSaveProgress || !!pickedFile} onClick={() => { if (onSaveProgress) void run(() => onSaveProgress(workNote, mediaRefs, completionDate || null)); }}>Simpan draft Progress</Button>
          {mediaRefs.length === 0 && <div className="flex items-center gap-2 text-xs"><Checkbox id={`${fieldId}-testing-waiver`} checked={allowMissingEvidenceForTesting} disabled={busy} onCheckedChange={value => setAllowMissingEvidenceForTesting(value === true)} /><Label htmlFor={`${fieldId}-testing-waiver`}>Testing: lanjut tanpa bukti foto/video</Label></div>}
          <Button type="button" className="h-[50px]" disabled={busy || !onSubmitProgress || !completionDate || !workNote.trim() || (mediaRefs.length === 0 && !allowMissingEvidenceForTesting) || !!pickedFile} onClick={() => { if (onSubmitProgress && completionDate && workNote.trim() && (mediaRefs.length > 0 || allowMissingEvidenceForTesting) && !pickedFile) void run(() => onSubmitProgress(workNote, mediaRefs, completionDate, mediaRefs.length === 0 && allowMissingEvidenceForTesting)); }}>Kirim ke Waiting Confirmation</Button>
        </div>}
      </section>}

      {showBom && active && <section aria-label="Detail Waiting Confirmation" className="space-y-4">

        <div className="space-y-2">{canDecide ? <SamplingMediaField id={`${fieldId}-pola-file`} cameraId={`${fieldId}-pola-camera`} label="Proof Pola" photosOnly disabled title="Upload Proof Pola ditunda sampai integrasi Cloudflare" /> : <Label>Proof Pola</Label>}<p className="break-all text-sm">{active.proofPola || 'Belum ada bukti pola tersimpan.'}</p></div>
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor={`${fieldId}-pola-master`}>Pola Master</Label>{canDecide ? <Textarea id={`${fieldId}-pola-master`} value={polaMaster} disabled={busy} onChange={event => { waitingEdits.current = event.target.value !== (active.polaMaster ?? ''); setPolaMaster(event.target.value); }} /> : <Input id={`${fieldId}-pola-master`} readOnly value={polaMaster.trim() ? polaMaster : '—'} />}</div><div className="space-y-2">
          <Label htmlFor={`${fieldId}-decision`}>Keputusan client</Label>
          {canDecide ? <Select value={decision} disabled={busy} onValueChange={value => { if (value === 'APPROVED' || value === 'REJECTED') setDecision(value); }}><SelectTrigger id={`${fieldId}-decision`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="APPROVED">Approved</SelectItem><SelectItem value="REJECTED">Rejected</SelectItem></SelectContent></Select> : <Input id={`${fieldId}-decision`} readOnly value={active.decision?.value === 'REJECTED' ? 'Rejected' : active.decision?.value === 'APPROVED' ? 'Approved' : '—'} />}
        </div></div>
        {canDecide && <Button type="button" variant="outline" disabled={busy || !onSaveWaitingDetails || !waitingDirty} onClick={() => { if (onSaveWaitingDetails && waitingDirty) void run(() => onSaveWaitingDetails(active.proofPola ?? null, polaMaster || null)); }}>Simpan detail Waiting</Button>}
        {active.decision && <AuditDetails audit={active.decision.audit} />}
        {canStart && <Button type="button" disabled={busy} onClick={() => { void run(onStartAttempt); }}>Mulai attempt baru</Button>}
      </section>}

      {showBom && active && active.decision?.value !== 'REJECTED' && <section aria-label="BOM per pcs" className="space-y-3">
        <h3 className="text-sm font-semibold">BOM</h3>
        <Label htmlFor={`${fieldId}-source`}>Sumber material</Label>
        {canEditBom ? <Select value={materialSource ?? ''} disabled={busy} onValueChange={value => { if (value === 'CLIENT' || value === 'KONVEKSI') changeSource(value); }}>
          <SelectTrigger id={`${fieldId}-source`}><SelectValue placeholder="Pilih sumber material" /></SelectTrigger>
          <SelectContent><SelectItem value="CLIENT">Client</SelectItem><SelectItem value="KONVEKSI">Konveksi</SelectItem></SelectContent>
        </Select> : <Input id={`${fieldId}-source`} readOnly value={materialSource === 'CLIENT' ? 'Client' : materialSource === 'KONVEKSI' ? 'Konveksi' : '—'} />}
        {canEditBom && materialSource === 'KONVEKSI' && <>
          {catalogLoading && <p role="status">Memuat material…</p>}
          {catalogError && <Alert variant="destructive"><AlertDescription>{catalogError}<Button type="button" variant="outline" disabled={busy} onClick={() => { setCatalogLoading(true); setCatalogRetry(value => value + 1); }}>Muat ulang material</Button></AlertDescription></Alert>}
        </>}
        {(canEditBom || lines.length > 0) && <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}><Table className={BOM_TABLE}>
          <TableHeader><TableRow><TableHead className="w-40">Kategori</TableHead><TableHead className="min-w-[200px]">Material</TableHead><TableHead className="w-28 !text-right">Qty</TableHead><TableHead className="w-28">Satuan</TableHead>{canEditBom && <TableHead className="w-20 !text-right">Aksi</TableHead>}</TableRow></TableHeader>
          <TableBody>{canEditBom && lines.length === 0 && <TableRow><TableCell colSpan={5} className="text-muted-foreground">{materialSource ? 'Tambah material untuk mengisi BOM.' : 'Pilih sumber material, lalu tambah material.'}</TableCell></TableRow>}{lines.map((line, index) => <TableRow key={line.id}>
            <TableCell>{canEditBom && materialSource === 'CLIENT' ? <Input aria-label={`Kategori baris ${index + 1}`} value={line.category ?? ''} disabled={busy} onChange={event => updateLine(line.id, { category: event.target.value })} /> : line.category ?? '—'}</TableCell>
            <TableCell>{canEditBom && materialSource === 'KONVEKSI' ? <Popover><PopoverTrigger asChild><Button type="button" variant="outline" className="h-8 w-full min-w-0 justify-start truncate" role="combobox" aria-label={`Material ID baris ${index + 1}`} disabled={busy || catalogLoading || !!catalogError}>{line.materialId || 'Pilih material'}</Button></PopoverTrigger><PopoverContent className="w-80 p-0"><Command><CommandInput aria-label={`Cari material baris ${index + 1}`} placeholder="Cari ID, nama, kategori…" className="h-9 py-1 outline-none focus-visible:ring-1 focus-visible:ring-inset" /><CommandList><CommandEmpty>Material tidak ditemukan.</CommandEmpty>{catalog.filter(row => row.active).map(row => <CommandItem key={row.id} value={`${row.materialId} ${row.name} ${row.category}`} disabled={busy} onSelect={() => {
              if (busy) return;
              updateLine(line.id, { materialId: row.materialId, category: row.category, unit: row.unit });
              setSelectedCatalogLines(current => new Set([...current, line.id]));
            }}>{row.materialId} · {row.name} · {row.category}</CommandItem>)}</CommandList></Command></PopoverContent></Popover> : canEditBom && materialSource === 'CLIENT' ? <Input aria-label={`Material ID baris ${index + 1}`} value={line.materialId} disabled={busy} onChange={event => updateLine(line.id, { materialId: event.target.value })} /> : line.materialId}</TableCell>
            <TableCell className="text-right tabular-nums">{canEditBom ? <Input aria-label={`Qty per pcs baris ${index + 1}`} type="number" min="0" step="any" value={Number.isFinite(line.quantity) ? line.quantity : ''} disabled={busy} onChange={event => updateLine(line.id, { quantity: event.target.value === '' ? NaN : Number(event.target.value) })} /> : line.quantity}</TableCell>
            <TableCell>{canEditBom && materialSource === 'CLIENT' ? <Input aria-label={`Unit baris ${index + 1}`} value={line.unit} disabled={busy} onChange={event => updateLine(line.id, { unit: event.target.value })} /> : line.unit}</TableCell>
            {canEditBom && <TableCell className="text-right"><Button type="button" variant="ghost" size="sm" className="h-7 px-2" disabled={busy} aria-label={`Hapus BOM baris ${index + 1}`} onClick={() => setLines(current => current.filter(item => item.id !== line.id))}>Hapus</Button></TableCell>}
          </TableRow>)}</TableBody>
        </Table></CardContent></Card>}
        {stage !== 'WAITING_CONFIRMATION' && lines.length === 0 && <p className="text-sm text-muted-foreground">Belum ada material BOM.</p>}
        {canEditBom && <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy || !materialSource} onClick={() => setLines(current => [...current, { id: createDraftDiscussionId(), category: '', materialId: '', quantity: NaN, unit: '' }])}>Tambah material</Button>
          <Button type="button" disabled={busy || !dirty || !validDraft} onClick={() => { if (canEditBom && validDraft && dirty && materialSource) void run(() => onSaveBom(lines.map(line => ({ ...line, category: line.category!.trim(), materialId: line.materialId.trim(), unit: line.unit.trim() })), materialSource)); }}>Simpan revisi BOM</Button>
        </div>}
        {dirty && canEditBom && <p className="text-xs text-muted-foreground">Perubahan belum tersimpan. Simpan revisi, lalu konfirmasi revisi yang dikembalikan oleh server.</p>}
        {bom?.confirmation && <AuditDetails audit={bom.confirmation} />}
      </section>}

      {(canDecide || canEditBom) && <section aria-label="Audit keputusan atau konfirmasi" className="space-y-3">
        {stage !== 'WAITING_CONFIRMATION' && <p className="text-xs text-muted-foreground">Dicatat secara internal. Identitas pencatat dan waktu rekam ditentukan oleh server.</p>}
        <div className="space-y-1"><Label htmlFor={`${fieldId}-date`}>Tanggal dari client (wajib)</Label><Input id={`${fieldId}-date`} type="date" value={clientReportedDate} disabled={busy} required aria-required="true" onChange={event => setClientReportedDate(event.target.value)} /></div>
        {canDecide && <Button type="button" disabled={busy || waitingDirty} title={waitingDirty ? 'Simpan detail Waiting terlebih dahulu' : undefined} onClick={recordDecision}>Catat keputusan client</Button>}
        {canEditBom && <Button type="button" disabled={busy || !canConfirm} onClick={() => { if (canConfirm && bom && !busy && auditValid()) void run(() => onConfirmBom(bom.revision, '', clientReportedDate, null)); }}>Konfirmasi BOM revisi {bom?.revision ?? '—'}</Button>}
      </section>}

      <AlertDialog open={nextSource !== null} onOpenChange={open => { if (!open && !busy) setNextSource(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Ganti sumber material?</AlertDialogTitle><AlertDialogDescription>Seluruh baris BOM pada editor akan dikosongkan. Revisi tersimpan tidak berubah. Pilih ulang material untuk sumber baru.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={() => {
        if (busy || !nextSource) return;
        setMaterialSource(nextSource); setLines([]); setSelectedCatalogLines(new Set()); setCatalogError('');
        setCatalogLoading(nextSource === 'KONVEKSI'); setNextSource(null);
      }}>Ganti dan kosongkan baris</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </CardContent>
  </Card>;
}
