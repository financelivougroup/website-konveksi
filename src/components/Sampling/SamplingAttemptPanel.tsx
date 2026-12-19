import { useEffect, useId, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { AppDatePicker } from '@/components/AppDatePicker';
import './samplingSettings.css';
import type { AppRole } from '@/types/pipeline';
import type { SamplingProgressMediaRef, SamplingAudit, SamplingBomLine, SamplingMaterialSource, SamplingDecision, SamplingRequest, SamplingStage } from '@/types/sampling';
import { uploadSamplingMedia, resolveSamplingMediaUrl } from '@/services/samplingMedia';
import { uploadProofPola, resolveProofPola } from '@/services/samplingProofPola';
import * as materialCatalog from '@/services/materialCatalog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandItem } from '@/components/ui/command';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { canConfirmSamplingBom, canRecordSamplingDecision, samplingAttemptNumber } from '@/lib/sampling';
import { createDraftDiscussionId } from '@/lib/draftDiscussion';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { SamplingMediaField, SamplingMediaPreview } from './SamplingMediaField';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';

const BOM_CATEGORIES = ['FABRIC', 'LABEL BRAND', 'BENANG JAHIT', 'BENANG OBRAS', 'RESLETING', 'KANCING', 'RENDA', 'PITA', 'KAIN KERAS', 'HAK KAIT', 'KARET'];

function defaultUnit(category: string) {
  return ['FABRIC', 'BENANG JAHIT', 'BENANG OBRAS', 'RENDA', 'PITA', 'KARET'].includes(category.toUpperCase()) ? 'm' : 'pcs';
}

function blankLine(): SamplingBomLine {
  return { id: createDraftDiscussionId(), category: '', materialId: '', quantity: NaN, unit: 'pcs' };
}

function hasEntry(line: SamplingBomLine) {
  return Boolean(line.category || line.materialId || !Number.isNaN(line.quantity) || line.unit !== 'pcs');
}

type SamplingAction = void | Promise<void>;

export interface WaitingBundle {
  proofPola: string | null;
  polaMaster: string | null;
  lines: SamplingBomLine[] | null;
  materialSource: SamplingMaterialSource | null;
  decision: SamplingDecision['value'] | null;
  note: string;
}

/** Parent handlers capture request/attempt revisions and perform authoritative writes/readback.
 * Role is a display guard only; the backend must derive authenticated actor and role.
 * Resolved callbacks do not imply a saved revision: refresh `request` after persistence.
 */
export interface SamplingAttemptPanelProps {
  request: SamplingRequest;
  viewStage?: SamplingStage;
  role: AppRole;
  readOnly?: boolean;
  pending: boolean;
  error?: string;
  onStartAttempt: () => SamplingAction;
  onUploadPendingChange?: (pending: boolean) => void;
  onSaveProgress?: (note: string, mediaRefs: readonly SamplingProgressMediaRef[], completionDate: string) => SamplingAction;
  onSaveWaitingBundle?: (input: WaitingBundle) => SamplingAction;
  onSaveWaitingDetails?: (proofPola: string | null, polaMaster: string | null) => SamplingAction;
  onDecision?: (decision: SamplingDecision['value'], note: string, clientReportedDate: null, evidenceRef: string | null) => SamplingAction;
  onSaveBom: (lines: readonly (SamplingBomLine & { category: string })[], materialSource: SamplingMaterialSource) => SamplingAction;
  onConfirmBom: (bomRevision: number, note: string, clientReportedDate: string, evidenceRef: string | null) => SamplingAction;
}

function AuditDetails({ audit }: { audit: SamplingAudit<string | null> }) {
  return <dl className="space-y-1 text-xs text-muted-foreground">
    {audit.note && <div><dt className="inline">Catatan: </dt><dd className="inline whitespace-pre-wrap break-words">{audit.note}</dd></div>}
    {audit.evidenceRef && <div><dt className="inline">Referensi bukti: </dt><dd className="inline break-all">{audit.evidenceRef}</dd></div>}
  </dl>;
}

function evidencePreview(src: string, video: boolean) {
  return <SamplingMediaPreview src={src} alt={video ? 'Video bukti pengerjaan' : 'Foto bukti pengerjaan'} video={video} />;
}

/** Keyed by path so a late private URL cannot appear on another attachment. */
function SavedEvidence({ media }: { media: SamplingProgressMediaRef }) {
  const { path, mediaType } = media;
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let cancelled = false;
    void resolveSamplingMediaUrl(path).catch(() => null).then(url => {
      if (!cancelled) setSrc(url);
    });
    return () => { cancelled = true; };
  }, [path]);
  return src ? evidencePreview(src, mediaType === 'VIDEO') : <span className="text-xs text-muted-foreground">
    {src === undefined ? 'Memuat bukti…' : 'Pratinjau bukti tidak tersedia.'}
  </span>;
}

/** New authoritative revision resets transient fields; no request data is persisted locally. */
export function SamplingAttemptPanel(props: SamplingAttemptPanelProps) {
  if (props.viewStage === 'REQUEST') return null;
  return <SamplingAttemptEditor key={`${props.request.id}:${props.request.revision}`} {...props} />;
}

function SamplingAttemptEditor({ request, viewStage = request.stage, role, readOnly = false, pending, error, onStartAttempt, onUploadPendingChange, onSaveProgress, onSaveWaitingBundle, onSaveWaitingDetails, onDecision, onSaveBom, onConfirmBom }: SamplingAttemptPanelProps) {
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
  const savedProof = active?.proofPola ?? null;
  const [proof, setProof] = useState<{ file: File; src: string; path: string | null } | null>(null);
  const [savedPreview, setSavedPreview] = useState<string | null>();
  const proofSrc = proof?.src ?? savedPreview;
  const proofPola = proof ? proof.path : savedProof;
  const proofPending = !!proof && !proof.path;
  const waitingDirty = polaMaster !== (active?.polaMaster ?? '') || proofPola !== savedProof;
  const localSrc = proof?.src;
  useEffect(() => {
    if (localSrc) return () => URL.revokeObjectURL(localSrc);
  }, [localSrc]);
  useEffect(() => {
    if (!showBom || !savedProof) return;
    let cancelled = false;
    void resolveProofPola(savedProof).catch(() => null).then(url => {
      if (!cancelled) setSavedPreview(url);
    });
    return () => { cancelled = true; };
  }, [showBom, savedProof]);
  const [reason, setReason] = useState('');
  const [editVersion, setEditVersion] = useState(0);
  const latestEdit = useRef(0);
  function markEdited() {
    setEditVersion(++latestEdit.current);
  }
  const bom = active?.bomRevisions.at(-1);
  const [workNote, setWorkNote] = useState(active?.workNote ?? '');
  const [mediaRefs, setMediaRefs] = useState<readonly SamplingProgressMediaRef[]>(active?.mediaRefs ?? []);
  const [selection, setSelection] = useState<{ file: File; src: string } | null>(null);
  const unsentFile = useRef<File | null>(null);
  useEffect(() => {
    if (selection) return () => URL.revokeObjectURL(selection.src);
  }, [selection]);
  // A saved revision owns its source, even if an old revision has none.
  const initialSource = bom ? bom.materialSource ?? null : request.requestDetails?.materialSource ?? null;
  const [rows, setRows] = useState<readonly SamplingBomLine[]>(() => bom?.lines.length ? bom.lines : [blankLine()]);
  const [materialSource, setMaterialSource] = useState<SamplingMaterialSource | null>(initialSource);
  const bomEdits = useRef(false);
  const [nextSource, setNextSource] = useState<SamplingMaterialSource | null>(null);
  const [catalog, setCatalog] = useState<materialCatalog.MaterialCatalogRow[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [openPicker, setOpenPicker] = useState<string | null>(null);
  useEffect(() => {
    if (!showBom || materialSource !== 'KONVEKSI') return;
    let cancelled = false;
    void materialCatalog.list({ includeInactive: false }).then(result => {
      if (cancelled) return;
      setCatalogLoading(false);
      if (result.error) { setCatalogError(result.error.message); setCatalog([]); }
      else { setCatalog(result.data); setCatalogError(''); }
    });
    return () => { cancelled = true; };
  }, [showBom, materialSource, catalogRetry]);
  const [decision, setDecision] = useState<SamplingDecision['value']>('APPROVED');
  const [clientReportedDate, setClientReportedDate] = useState('');
  const [localError, setLocalError] = useState('');
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const busy = pending || working;
  const aligned = currentView && Boolean(active && active.stage === request.stage);
  const canStart = currentView && (!readOnly && canRecordSamplingDecision(role)) && ((request.stage === 'REQUEST' && !request.activeAttemptId && request.attempts.length === 0) ||
    (aligned && request.stage === 'COMPLETED' && active?.decision?.value === 'REJECTED'));
  const canEditProgress = aligned && active?.stage === 'PROGRESS' && !active.decision && (!readOnly && canRecordSamplingDecision(role));
  const validCompletion = /^\d{4}-\d{2}-\d{2}$/.test(completionDate) && Number.isFinite(Date.parse(completionDate)) &&
    new Date(completionDate).toISOString().slice(0, 10) === completionDate;
  const canSubmitProgress = canEditProgress && !busy && !selection && validCompletion && !!onSaveProgress && mediaRefs.length > 0;
  const canDecide = aligned && active?.stage === 'WAITING_CONFIRMATION' && !active.decision && (!readOnly && canRecordSamplingDecision(role));
  // Owner, Inventory and Finance share Sampling start/decision/draft permissions only.
  const approved = active?.decision?.value === 'APPROVED';
  const canEditBom = canDecide || (aligned && active?.stage === 'WAITING_CONFIRMATION' && approved && (!readOnly && canRecordSamplingDecision(role)));
  const lines = rows.filter(hasEntry);
  const dirty = bomChanged(lines, materialSource);
  const validLines = lines.length > 0 && new Set(lines.map(line => line.id)).size === lines.length &&
    lines.every(line => line.id.trim() && line.materialId.trim() && line.unit.trim() && Number.isFinite(line.quantity) && line.quantity > 0);
  const canConfirm = approved && canEditBom && canConfirmSamplingBom(role) && Boolean(bom && !bom.confirmation) && !dirty && validLines;
  const validDraft = validLines && materialSource !== null && lines.every(line => line.category?.trim()) &&
    (materialSource !== 'KONVEKSI' || (!catalogLoading && !catalogError && lines.every(line =>
      catalog.some(row => row.active && row.materialId === line.materialId && row.category === line.category && row.unit === line.unit))));

  function bomChanged(entries: readonly SamplingBomLine[], source: SamplingMaterialSource | null) {
    return (entries.length > 0 && source !== initialSource) || JSON.stringify(entries) !== JSON.stringify(bom?.lines ?? []);
  }

  function editRows(next: readonly SamplingBomLine[], source = materialSource) {
    // Also guard handlers captured before React commits the next render.
    markEdited();
    bomEdits.current = bomChanged(next.filter(hasEntry), source);
    setRows(next.length ? next : [blankLine()]);
    if (source !== materialSource) {
      setCatalogError('');
      setCatalogLoading(source === 'KONVEKSI');
    }
    setMaterialSource(source);
  }

  function changeSource(source: SamplingMaterialSource) {
    if (busy || !canEditBom || source === materialSource) return;
    if (lines.length && (materialSource || (source === 'KONVEKSI' && lines.some(line => line.materialId)))) {
      setNextSource(source);
      return;
    }
    editRows(rows, source);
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
      setLocalError('Isi tanggal konfirmasi dari client yang valid.');
      return false;
    }
    return true;
  }

  const draftChanged = waitingDirty || dirty;
  const invalidDraft = dirty && !validDraft;
  const missingReason = decision === 'REJECTED' && !reason.trim();
  const canSaveWaiting = canDecide && !busy && !proofPending && draftChanged && !invalidDraft &&
    Boolean(onSaveWaitingBundle || (waitingDirty ? !dirty && onSaveWaitingDetails : onSaveBom));
  const canSubmitWaiting = canDecide && !busy && !proofPending && !invalidDraft && !missingReason &&
    Boolean(onSaveWaitingBundle || (!draftChanged && onDecision));

  function draftLines() {
    return lines.map(line => ({ ...line, category: line.category!.trim(), materialId: line.materialId.trim(), unit: line.unit.trim() }));
  }

  function saveWaiting(submit: boolean) {
    if (latestEdit.current !== editVersion || !(submit ? canSubmitWaiting : canSaveWaiting)) return;
    const note = submit && decision === 'REJECTED' ? reason.trim() : '';
    if (onSaveWaitingBundle) {
      void run(() => onSaveWaitingBundle({
        proofPola, polaMaster: polaMaster || null,
        lines: dirty ? draftLines() : null, materialSource: dirty ? materialSource : null,
        decision: submit ? decision : null, note,
      }));
    } else if (submit && onDecision) {
      void run(() => onDecision(decision, note, null, null));
    } else if (waitingDirty && onSaveWaitingDetails) {
      void run(() => onSaveWaitingDetails(proofPola, polaMaster || null));
    } else if (dirty && materialSource) {
      void run(() => onSaveBom(draftLines(), materialSource));
    }
  }

  function uploadPattern(file: File) {
    if (!canDecide || !active || busy || inFlight.current) return;
    markEdited();
    const src = proof?.file === file ? proof.src : URL.createObjectURL(file);
    setProof({ file, src, path: null });
    void run(async () => {
      onUploadPendingChange?.(true);
      try {
        const path = await uploadProofPola(request.id, active.id, file);
        setProof({ file, src, path });
      } finally { onUploadPendingChange?.(false); }
    });
  }

  function uploadWorkFile(file: File) {
    if (!canEditProgress || !active || busy || inFlight.current) return;
    if (unsentFile.current !== file) {
      setSelection({ file, src: URL.createObjectURL(file) });
      unsentFile.current = file;
    }
    void run(async () => {
      onUploadPendingChange?.(true);
      try {
        const { data, error } = await uploadSamplingMedia({ requestId: request.id, attemptId: active.id, file });
        if (error || !data) throw error ?? new Error('Unggah bukti gagal.');
        setMediaRefs(current => [...current, data]);
        unsentFile.current = null;
        setSelection(null);
      } finally { onUploadPendingChange?.(false); }
    });
  }

  function updateLine(id: string, change: Partial<SamplingBomLine>) {
    editRows(rows.map(line => line.id === id ? { ...line, ...change } : line));
  }

  return <Card className="sampling-settings mx-auto w-full min-w-0 max-w-[650px] border-0 text-sm shadow-none" aria-label={`Sampling ${request.sampleCode}`} aria-busy={busy}>
    <CardContent className="space-y-7 p-0">

      {(error || localError) && <Alert variant="destructive"><AlertDescription>{[error, localError].filter(Boolean).join(' · ')}</AlertDescription></Alert>}
      {busy && <p role="status" className="text-sm text-muted-foreground">Memproses sampling…</p>}

      {stage === 'REQUEST' && <section aria-label="Identitas request" className="space-y-3">
        <h3 className="text-sm font-semibold">Request Sampling</h3>
        <dl className="space-y-2 text-sm"><div><dt>Kode sample</dt><dd>{request.sampleCode}</dd></div><div><dt>Client ID</dt><dd>{request.clientId}</dd></div><div><dt>Produk</dt><dd>{request.product}</dd></div></dl>
        {canStart && <div className="sampling-actions"><Button type="button" disabled={busy} onClick={() => { void run(onStartAttempt); }}>Mulai attempt baru</Button></div>}
      </section>}
      {(stage === 'PROGRESS' || stage === 'COMPLETED') && <section aria-label="Review attempt sebelumnya">
        <h3 className="text-sm font-semibold">Review attempt sebelumnya</h3>
        <div className="sampling-row"><Label className="text-sm" htmlFor={`${fieldId}-review-attempt`}>Attempt</Label><Input id={`${fieldId}-review-attempt`} readOnly value={previous ? samplingAttemptNumber(previous, request.sampleCode, request.attempts) : 'Belum ada attempt sebelumnya'} /></div>
        <div className="sampling-row"><Label className="text-sm" htmlFor={`${fieldId}-review-version`}>Version</Label><Input id={`${fieldId}-review-version`} readOnly value={String(previous?.designVersion ?? '—')} /></div>
        <div className="sampling-row"><Label className="text-sm">Foto/Video Review</Label>
          {reviewPhoto ? <img src={reviewMediaUrl!} alt="Foto review attempt sebelumnya" className="aspect-[3/4] w-full rounded-xl border object-contain" /> : reviewVideo ? <video src={reviewMediaUrl!} controls preload="metadata" className="aspect-[3/4] w-full rounded-xl border object-contain" /> : <p className="break-all text-sm text-muted-foreground">{reviewEvidence || 'Belum ada bukti review'}</p>}
        </div>
        <div className="sampling-row"><Label className="text-sm" htmlFor={`${fieldId}-review-note`}>Catatan Penerimaan Sampel</Label><Textarea id={`${fieldId}-review-note`} readOnly className="text-sm" value={previous?.decision?.audit.note || ''} placeholder="Belum ada catatan penerimaan" /></div>
      </section>}

      {(stage === 'PROGRESS' || stage === 'COMPLETED') && active && <section aria-label="Pengerjaan Sampel">
        <h3 className="text-sm font-semibold">Pengerjaan Sampel</h3>
        {stage === 'PROGRESS' && active.polaMaster && <div className="sampling-row"><Label htmlFor={`${fieldId}-pola-master`}>Pola Master</Label><Input id={`${fieldId}-pola-master`} readOnly value={active.polaMaster} /></div>}
        <div className="sampling-row"><Label className="text-sm" htmlFor={`${fieldId}-work-note`}>Catatan Pengerjaan</Label>
        <Textarea id={`${fieldId}-work-note`} className="text-sm" value={workNote} readOnly={!canEditProgress} disabled={busy} onChange={event => setWorkNote(event.target.value)} /></div>
        {!canEditProgress && active.evidenceWaivedForTesting && <Badge variant="secondary">Tanpa bukti (testing)</Badge>}
        <SamplingMediaField settingsRow id={`${fieldId}-work-media`} cameraId={`${fieldId}-work-camera`} label="Bukti Pengerjaan Sampel (Foto/Video)" disabled={!canEditProgress || busy} title={canEditProgress ? undefined : 'Bukti pengerjaan hanya dapat diubah pada Progress aktif'} onChange={canEditProgress ? event => {
            const file = event.target.files?.[0];
            if (file) uploadWorkFile(file);
          } : undefined} attachments={selection || mediaRefs.length ? <>
          {selection && <div className="space-y-2 pt-2">
            {evidencePreview(selection.src, selection.file.type.startsWith('video/'))}
            <div className="flex items-center gap-2 text-xs">
              <span className="min-w-0 truncate">{selection.file.name}</span>
              {busy ? <span role="status">Mengunggah…</span> : <>
                <Button type="button" variant="outline" size="sm" onClick={() => uploadWorkFile(selection.file)}>Coba lagi</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => {
                  if (inFlight.current) return;
                  unsentFile.current = null;
                  setSelection(null);
                  setLocalError('');
                }}>Batal</Button>
              </>}
            </div>
          </div>}
          {mediaRefs.map(ref => <SavedEvidence key={ref.path} media={ref} />)}
        </> : null} />

        <div className="sampling-row"><Label className="text-sm" htmlFor={`${fieldId}-completion-date`}>Tanggal Selesai</Label>{canEditProgress ? <AppDatePicker required id={`${fieldId}-completion-date`} value={completionDate} disabled={busy} onChange={setCompletionDate} /> : <Input id={`${fieldId}-completion-date`} readOnly value={completionDate || '—'} />}</div>
        {canEditProgress && <div data-sampling-progress-footer className="sampling-actions">
          <Button type="button" disabled={!canSubmitProgress} onClick={() => {
            if (canSubmitProgress && !unsentFile.current) void run(() => onSaveProgress(workNote, mediaRefs, completionDate));
          }}>Submit</Button>
        </div>}
      </section>}

      {showBom && active && <section aria-label="Detail Waiting Confirmation">
        <h3 className="text-sm font-semibold">Detail Waiting Confirmation</h3>

        <SamplingMediaField settingsRow id={`${fieldId}-pola-file`} cameraId={`${fieldId}-pola-camera`}
          label="Proof Pola" photosOnly disabled={!canDecide || busy}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) uploadPattern(file);
          }}
          preview={proofSrc ? {
            src: proofSrc, alt: 'Proof Pola', removeLabel: 'Batalkan foto pola',
            onRemove: proof && canDecide && !busy ? () => { markEdited(); setProof(null); setLocalError(''); } : undefined,
          } : null}
        />
        {!proof && savedProof && !savedPreview && <p role="status">{savedPreview === undefined ? 'Memuat bukti…' : 'Pratinjau bukti tidak tersedia.'}</p>}
        {proof && proofPending && !busy && canDecide && <Button type="button" variant="outline" onClick={() => uploadPattern(proof.file)}>Coba lagi</Button>}
        <div className="sampling-row"><Label htmlFor={`${fieldId}-pola-master`}>Pola Master</Label>{canDecide ? <Textarea id={`${fieldId}-pola-master`} value={polaMaster} disabled={busy} onChange={event => { markEdited(); setPolaMaster(event.target.value); }} /> : <Input id={`${fieldId}-pola-master`} readOnly value={active.polaMaster || '—'} />}</div>
        <div className="sampling-row">
          <Label htmlFor={`${fieldId}-decision`}>Keputusan client</Label>
          {canDecide ? <Select value={decision} disabled={busy} onValueChange={value => { if (value === 'APPROVED' || value === 'REJECTED') { markEdited(); setDecision(value); } }}><SelectTrigger id={`${fieldId}-decision`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="APPROVED">Approved</SelectItem><SelectItem value="REJECTED">Rejected</SelectItem></SelectContent></Select> : <Input id={`${fieldId}-decision`} readOnly value={active.decision?.value === 'REJECTED' ? 'Rejected' : active.decision?.value === 'APPROVED' ? 'Approved' : '—'} />}
        </div>
        {canDecide && decision === 'REJECTED' && <div className="sampling-row">
          <Label htmlFor={`${fieldId}-reason`}>Alasan penolakan (wajib)</Label>
          <Textarea id={`${fieldId}-reason`} required aria-invalid={missingReason} value={reason} disabled={busy} onChange={event => { markEdited(); setReason(event.target.value); }} />
        </div>}
        {active.decision && <AuditDetails audit={active.decision.audit} />}
        {canStart && <div className="sampling-actions"><Button type="button" disabled={busy} onClick={() => { void run(onStartAttempt); }}>Mulai attempt baru</Button></div>}
      </section>}

      {showBom && active && active.decision?.value !== 'REJECTED' && <section aria-label="BOM per pcs" className="space-y-3">
        <h3 className="text-sm font-semibold">BOM</h3>
        <div className="sampling-row">
        <Label htmlFor={`${fieldId}-source`}>Sumber material</Label>
        {canEditBom ? <Select value={materialSource ?? ''} disabled={busy} onValueChange={value => { if (value === 'CLIENT' || value === 'KONVEKSI') changeSource(value); }}>
          <SelectTrigger id={`${fieldId}-source`}><SelectValue placeholder="Pilih sumber material" /></SelectTrigger>
          <SelectContent><SelectItem value="CLIENT">Client</SelectItem><SelectItem value="KONVEKSI">Konveksi</SelectItem></SelectContent>
        </Select> : <Input id={`${fieldId}-source`} readOnly value={materialSource === 'CLIENT' ? 'Client' : materialSource === 'KONVEKSI' ? 'Konveksi' : '—'} />}
        </div>
        {canEditBom && materialSource === 'KONVEKSI' && <>
          {catalogLoading && <p role="status">Memuat material…</p>}
          {catalogError && <Alert variant="destructive"><AlertDescription>{catalogError}<Button type="button" variant="outline" disabled={busy} onClick={() => { setCatalogLoading(true); setCatalogRetry(value => value + 1); }}>Muat ulang material</Button></AlertDescription></Alert>}
        </>}
        {(canEditBom || lines.length > 0) && <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
          <Table className={`${BOM_TABLE} sampling-bom`}>
            <TableHeader><TableRow><TableHead>CATEGORY</TableHead><TableHead>NAME</TableHead><TableHead>QTY</TableHead></TableRow></TableHeader>
            <TableBody>{(canEditBom ? rows : lines).map((line, index) => {
              const category = line.category ?? '';
              const master = materialSource === 'KONVEKSI';
              const name = master ? catalog.find(row => row.materialId === line.materialId)?.name ?? line.materialId : line.materialId;
              const label = `baris ${index + 1}`;
              return <TableRow key={line.id}>
                <TableCell>{canEditBom ? <Select value={category} disabled={busy} onValueChange={value => {
                  if (value === category) return;
                  updateLine(line.id, master ? { category: value, materialId: '', unit: '' } : {
                    category: value, unit: line.unit === defaultUnit(category) ? defaultUnit(value) : line.unit,
                  });
                }}>
                  <SelectTrigger aria-label={`Kategori ${label}`} title={category}><SelectValue placeholder="Pilih">{category || undefined}</SelectValue></SelectTrigger>
                  <SelectContent>{BOM_CATEGORIES.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
                </Select> : category || '—'}</TableCell>
                <TableCell>{!canEditBom ? name : master ? <Popover open={openPicker === line.id} onOpenChange={open => setOpenPicker(open ? line.id : null)}>
                  <PopoverTrigger asChild><Button type="button" variant="outline" className="w-full min-w-0 justify-start" role="combobox" aria-label={`Nama ${label}`} title={name} disabled={busy || catalogLoading || !!catalogError || !category}>
                    <span className="truncate">{name || 'Pilih material'}</span>
                  </Button></PopoverTrigger>
                  <PopoverContent className="w-80 max-w-[90vw] p-0"><Command>
                    <CommandInput aria-label={`Cari material ${label}`} placeholder="Cari ID, nama…" className="h-9 py-1 outline-none focus-visible:ring-1 focus-visible:ring-inset" />
                    <CommandList><CommandEmpty>Material tidak ditemukan.</CommandEmpty>
                      {catalog.filter(row => row.active && row.category.toUpperCase() === category.toUpperCase()).map(row =>
                        <CommandItem key={row.id} value={`${row.materialId} ${row.name}`} disabled={busy} onSelect={() => {
                          if (busy) return;
                          updateLine(line.id, { materialId: row.materialId, category: row.category, unit: row.unit });
                          setOpenPicker(null);
                        }}>{row.name} · {row.materialId}</CommandItem>)}
                    </CommandList>
                  </Command></PopoverContent>
                </Popover> : <Input aria-label={`Nama ${label}`} value={line.materialId} disabled={busy} onChange={event => updateLine(line.id, { materialId: event.target.value })} />}</TableCell>
                <TableCell>{canEditBom ? <div className="sampling-bom-qty">
                  <Input aria-label={`Qty per pcs ${label}`} type="number" inputMode="decimal" min="0" step="any" value={Number.isFinite(line.quantity) ? line.quantity : ''} aria-invalid={Number.isFinite(line.quantity) && line.quantity <= 0} disabled={busy} onChange={event => updateLine(line.id, { quantity: event.target.value === '' ? NaN : Number(event.target.value) })} />
                  {master ? <span className="truncate" title={line.unit}>{line.materialId && line.unit}</span> : <Input aria-label={`Unit ${label}`} value={line.unit} disabled={busy} onChange={event => updateLine(line.id, { unit: event.target.value })} />}
                  <Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={`Hapus BOM ${label}`} onClick={() => editRows(rows.filter(item => item.id !== line.id))}><Trash2 className="size-4" /></Button>
                </div> : `${line.quantity} ${line.unit}`}</TableCell>
              </TableRow>;
            })}</TableBody>
          </Table>
        </CardContent></Card>}
        {stage !== 'WAITING_CONFIRMATION' && lines.length === 0 && <p className="text-sm text-muted-foreground">Belum ada material BOM.</p>}
        {canEditBom && <div className="sampling-actions">
          {dirty && <Button type="button" variant="ghost" disabled={busy} onClick={() => editRows(bom?.lines ?? [], initialSource)}>Batalkan perubahan BOM</Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={() => editRows([...rows, blankLine()])}>Tambah material</Button>
          {approved && <Button type="button" disabled={busy || !dirty || !validDraft} onClick={() => {
            if (!busy && latestEdit.current === editVersion && validDraft && dirty && materialSource) void run(() => onSaveBom(draftLines(), materialSource));
          }}>Simpan revisi BOM</Button>}
        </div>}
        {dirty && canEditBom && <p className="text-xs text-muted-foreground">{!materialSource ? 'Pilih sumber material.' : invalidDraft ? 'Lengkapi kategori, nama, jumlah positif, dan satuan BOM.' : 'Perubahan belum tersimpan.'}</p>}
        {bom?.confirmation && <AuditDetails audit={bom.confirmation} />}
      </section>}

      {canDecide && <div className="sampling-actions">
        <Button type="button" variant="outline" disabled={!canSaveWaiting} onClick={() => saveWaiting(false)}>Simpan draft Waiting</Button>
        <Button type="button" disabled={!canSubmitWaiting} onClick={() => saveWaiting(true)}>Submit</Button>
      </div>}
      {approved && canEditBom && <section aria-label="Konfirmasi BOM" className="space-y-3">
        <h3 className="text-sm font-semibold">Konfirmasi BOM</h3>
        <div className="sampling-row"><Label htmlFor={`${fieldId}-date`}>Tanggal dari client (wajib)</Label><AppDatePicker id={`${fieldId}-date`} value={clientReportedDate} disabled={busy} required onChange={setClientReportedDate} /></div>
        <div className="sampling-actions"><Button type="button" disabled={busy || !canConfirm} onClick={() => { if (canConfirm && !bomEdits.current && bom && !busy && auditValid()) void run(() => onConfirmBom(bom.revision, '', clientReportedDate, null)); }}>Konfirmasi BOM revisi {bom?.revision ?? '—'}</Button></div>
      </section>}

      <AlertDialog open={nextSource !== null} onOpenChange={open => { if (!open && !busy) setNextSource(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Ganti sumber material?</AlertDialogTitle><AlertDialogDescription>Seluruh baris BOM pada editor akan dikosongkan. Revisi tersimpan tidak berubah. Pilih ulang material untuk sumber baru.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={() => {
        if (busy || !nextSource) return;
        editRows([], nextSource); setNextSource(null);
      }}>Ganti dan kosongkan baris</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </CardContent>
  </Card>;
}