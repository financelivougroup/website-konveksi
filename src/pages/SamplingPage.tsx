import { useEffect, useRef, useState } from 'react';
import { Check, Image as ImageIcon, ImageOff, LockKeyhole, Plus, RefreshCw, Search, X } from 'lucide-react';
import { formatDate } from '@/lib/dateFormat';
import {
  createEmptySamplingRequestDetails, normalizeRequestDetails, samplingErrorMessage,
  validateSamplingCreate, validateSamplingRequestDetails, type SamplingFormIssue,
} from '@/lib/samplingFormErrors';
import { useAuth } from '@/contexts/AuthContext';
import * as sampling from '@/services/sampling';
import { samplingRequestMediaUrl, uploadSamplingRequestMedia } from '@/services/samplingRequestMedia';
import { MAX_SAMPLING_UPLOAD_BYTES } from '@/lib/r2';
import { fetchAll, type RegisterClientRow } from '@/services/registerClient';
import { SamplingRequestDetailsForm } from '@/components/Sampling/SamplingRequestDetailsForm';
import type { SamplingRequestDetails, SamplingRequest, SamplingStage } from '@/types/sampling';
import { SamplingAttemptPanel } from '@/components/Sampling/SamplingAttemptPanel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';

const EMPTY_REQUEST_DETAILS: SamplingRequestDetails = { size: '', requestDate: '', materialSource: 'CLIENT', materials: [{ materialId: '', name: '', category: '', quantity: 0, unit: '' }], additionalItems: '' };

const lanes = [
  { stage: 'REQUEST', label: 'Request', dot: 'bg-slate-400' },
  { stage: 'PROGRESS', label: 'Progress', dot: 'bg-blue-500' },
  { stage: 'WAITING_CONFIRMATION', label: 'Waiting Confirmation', dot: 'bg-amber-500' },
  { stage: 'COMPLETED', label: 'Completed', dot: 'bg-emerald-500' },
] as const;

/** getRandomValues works on HTTP Tailscale origins too; no insecure random fallback. */
function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const overlayClass = 'flex h-[94dvh] min-h-0 max-h-[calc(100dvh-2rem)] w-[98vw] max-w-none flex-col gap-0 overflow-hidden border-0 bg-muted/90 p-3 shadow-none sm:max-w-none';
const layoutClass = 'grid min-h-0 flex-1 grid-cols-[minmax(120px,34fr)_minmax(0,66fr)] gap-3 sm:grid-cols-[minmax(170px,22fr)_minmax(0,78fr)] sm:gap-4';
/** Detail aside: relative so the photo and the identity overlay can fill it edge to edge. */
const sidebarClass = 'relative min-h-0 min-w-0 overflow-hidden rounded-xl bg-background';
/** Create aside keeps its own scroll container; its left panel is unchanged by the detail photo overlay. */
const createSidebarClass = 'min-h-0 min-w-0 overflow-y-auto rounded-xl bg-background';
const workspaceClass = 'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-background';
const photoPlaceholder = <div data-sampling-photo className="relative aspect-[9/16] w-full shrink-0 overflow-hidden rounded-lg border bg-slate-100"><div className="flex h-full flex-col items-center justify-center gap-2 p-2 text-center text-slate-400"><ImageOff className="h-8 w-8" aria-hidden="true" /><span className="text-xs">Foto sample belum tersedia</span></div></div>;
/** Sampling has no product photo column; the striped FOTO area is deliberately a placeholder. */
const cardPhotoStyle = { backgroundImage: 'repeating-linear-gradient(135deg, hsl(var(--muted)) 0 8px, hsl(var(--card)) 8px 16px)' };

/** Pre-flight issues rendered above the submit button; never a raw Zod dump. */
function samplingIssueList(id: string, issues: SamplingFormIssue[]) {
  return <div id={id} data-sampling-validation role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
    <p className="font-medium text-destructive">Periksa kembali isian berikut:</p>
    <ul className="list-disc space-y-0.5 pl-5 text-destructive">{issues.map(issue => <li key={issue.path}>{issue.message}</li>)}</ul>
  </div>;
}

type Operation = sampling.SamplingOperation & { actionKey: string; send: () => Promise<sampling.SamplingResult<sampling.SamplingMutationReadback>> };

const DESIGN_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Locally staged design photo for create (no request id exists until save). */
interface StagedDesignPhoto { file: File; previewUrl: string }

/** Mutable details shape accepted by the sampling service (zod-inferred input). */
type MutableSamplingRequestDetails = Omit<SamplingRequestDetails, 'materials' | 'designPhoto'> & {
  materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[];
  designPhoto?: SamplingRequestDetails['designPhoto'];
};

function stripDesignPhoto(details: SamplingRequestDetails): MutableSamplingRequestDetails {
  const rest = { ...details } as MutableSamplingRequestDetails;
  delete rest.designPhoto;
  return { ...rest, materials: rest.materials.map(line => ({ ...line })) };
}

export function SamplingPage({ onUnresolvedChange }: { onUnresolvedChange?: (unresolved: boolean) => void }) {
  const { profile } = useAuth();
  const canWrite = profile.role === 'owner' || profile.role === 'inventory' || profile.role === 'finance';
  const [clients, setClients] = useState<RegisterClientRow[]>([]);
  const [clientError, setClientError] = useState('');
  const [clientId, setClientId] = useState('');
  const [product, setProduct] = useState('');
  const [requestDetails, setRequestDetails] = useState<SamplingRequestDetails>(EMPTY_REQUEST_DETAILS);
  const [editDetails, setEditDetails] = useState<SamplingRequestDetails>(EMPTY_REQUEST_DETAILS);
  const [stagedDesignPhoto, setStagedDesignPhoto] = useState<StagedDesignPhoto | null>(null);
  const stagedDesignPhotoRef = useRef<StagedDesignPhoto | null>(null);
  const stagedDesignPhotoUrlOwned = useRef(false);
  const [editDesignPhotoError, setEditDesignPhotoError] = useState('');
  const [createDesignPhotoError, setCreateDesignPhotoError] = useState('');
  const requestDetailsDirty = useRef(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTouched, setCreateTouched] = useState(false);
  const [saveTouched, setSaveTouched] = useState(false);
  const [page, setPage] = useState<sampling.SamplingPage | null>(null);
  const [selected, setSelected] = useState<SamplingRequest | null>(null);
  const [viewStage, setViewStage] = useState<SamplingStage>('REQUEST');
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const held = useRef<Operation | null>(null);
  const running = useRef(false);
  const reading = useRef(false);
  /** Bumped when the user releases an ambiguous operation so late responses are ignored. */
  const operationGeneration = useRef(0);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteCode, setDeleteCode] = useState('');
  const [deleteOperation, setDeleteOperation] = useState<sampling.DeleteSamplingRequestInput | null>(null);
  const deleteHeld = useRef<sampling.DeleteSamplingRequestInput | null>(null);
  const listGeneration = useRef(0);
  const [searchDraft, setSearchDraft] = useState('');
  const activeSearch = useRef('');
  const canIssue = profile.role === 'owner' || profile.role === 'finance';
  const locked = pending || operation !== null || deleteOperation !== null;

  useEffect(() => {
    let alive = true;
    const generation = listGeneration.current;
    void Promise.all([
      sampling.list({ clientId: null, stage: null, afterRequestId: null, limit: 25 }),
      fetchAll(),
    ]).then(([requests, registered]) => {
      if (!alive) return;
      if (generation === listGeneration.current) { if (requests.error) setError(samplingErrorMessage(requests.error)); else setPage(requests.data); }
      if (registered.error) { setClientError(registered.error.message); return; }
      const values = registered.data ?? [];
      if (values.some(client => !Number.isSafeInteger(client.id))) {
        setClientError('Client ID tidak aman: data Register Client harus diperbaiki sebelum membuat request.');
        return;
      }
      setClients(values);
    }).catch(failure => { if (alive && generation === listGeneration.current) setError(samplingErrorMessage(failure)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    onUnresolvedChange?.(operation !== null || deleteOperation !== null);
    const warn = (event: BeforeUnloadEvent) => { if (held.current || deleteHeld.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [operation, deleteOperation, onUnresolvedChange]);

  function clearStagedDesignPhoto(revoke = true) {
    const staged = stagedDesignPhotoRef.current;
    if (revoke && staged && stagedDesignPhotoUrlOwned.current) URL.revokeObjectURL(staged.previewUrl);
    stagedDesignPhotoRef.current = null;
    stagedDesignPhotoUrlOwned.current = false;
    setStagedDesignPhoto(null);
    setCreateDesignPhotoError('');
  }

  function stageDesignPhotoFile(file: File | null | undefined) {
    if (!file) return;
    if (!DESIGN_PHOTO_TYPES.has(file.type) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_SAMPLING_UPLOAD_BYTES) {
      setCreateDesignPhotoError(file.type && !DESIGN_PHOTO_TYPES.has(file.type)
        ? 'Photo Design Sample harus JPEG/PNG/WebP.'
        : 'Photo Design Sample harus berukuran 1 byte hingga 20 MB.');
      return;
    }
    clearStagedDesignPhoto();
    const staged = { file, previewUrl: URL.createObjectURL(file) };
    stagedDesignPhotoRef.current = staged;
    stagedDesignPhotoUrlOwned.current = true;
    setStagedDesignPhoto(staged);
    setCreateDesignPhotoError('');
  }

  function handleCreateDesignPhotoChange(event: { target: { files?: FileList | null } }) {
    if (locked || loading || !canWrite || running.current || reading.current || held.current || deleteHeld.current) return;
    stageDesignPhotoFile(event.target.files?.[0] ?? null);
  }

  function handleEditDesignPhotoChange(event: { target: { files?: FileList | null } }) {
    if (locked || loading || !canWrite || !selected || selected.stage !== 'REQUEST' || viewStage !== 'REQUEST'
      || running.current || reading.current || held.current || deleteHeld.current) return;
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    if (!DESIGN_PHOTO_TYPES.has(file.type) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_SAMPLING_UPLOAD_BYTES) {
      setEditDesignPhotoError(file.type && !DESIGN_PHOTO_TYPES.has(file.type)
        ? 'Photo Design Sample harus JPEG/PNG/WebP.'
        : 'Photo Design Sample harus berukuran 1 byte hingga 20 MB.');
      return;
    }
    setEditDesignPhotoError('');
    void (async () => {
      try {
        const uploaded = await uploadSamplingRequestMedia({ requestId: selected.id, kind: 'design', file });
        if (held.current || running.current) return;
        requestDetailsDirty.current = true;
        setSaveTouched(true);
        setEditDetails(current => ({ ...current, designPhoto: { path: uploaded.path, fileName: uploaded.fileName, contentType: uploaded.contentType, sizeBytes: uploaded.sizeBytes } }));
      } catch (failure) {
        setEditDesignPhotoError(failure instanceof Error && failure.message ? failure.message : 'Unggah Photo Design Sample gagal.');
      }
    })();
  }

  function removeEditDesignPhoto() {
    if (locked || loading || !canWrite || !selected || selected.stage !== 'REQUEST' || viewStage !== 'REQUEST'
      || running.current || reading.current || held.current || deleteHeld.current) return;
    setEditDesignPhotoError('');
    requestDetailsDirty.current = true;
    setSaveTouched(true);
    setEditDetails(current => stripDesignPhoto(current) as SamplingRequestDetails);
  }

  async function load(afterRequestId: string | null) {
    if (held.current || deleteHeld.current || reading.current) return;
    reading.current = true;
    const generation = ++listGeneration.current;
    setLoading(true); setError('');
    try {
      const result = await sampling.list({ clientId: null, stage: null, afterRequestId, limit: 25, ...(activeSearch.current ? { search: activeSearch.current } : {}) });
      if (generation !== listGeneration.current) return;
      if (result.error) setError(samplingErrorMessage(result.error));
      else setPage(current => {
        if (!afterRequestId || !current) return result.data;
        const items = new Map(current.items.map(item => [item.id, item]));
        for (const item of result.data.items) {
          const existing = items.get(item.id);
          if (!existing || item.revision >= existing.revision) items.set(item.id, item);
        }
        return { ...result.data, items: [...items.values()] };
      });
    } catch (failure) { if (generation === listGeneration.current) setError(samplingErrorMessage(failure)); }
    finally { reading.current = false; setLoading(false); }
  }

  function search(value: string) {
    if (locked || running.current || reading.current || held.current || deleteHeld.current) return;
    activeSearch.current = value.trim();
    setSearchDraft(value);
    setPage(null);
    void load(null);
  }

  async function open(requestId: string) {
    if (held.current || deleteHeld.current || reading.current) return;
    reading.current = true;
    setLoading(true); setError('');
    try {
      const result = await sampling.get(requestId);
      if (result.error) setError(samplingErrorMessage(result.error));
      else {
        requestDetailsDirty.current = false;
        setEditDetails(result.data.requestDetails ?? EMPTY_REQUEST_DETAILS);
        setSelected(result.data); setViewStage(result.data.stage); setSaveTouched(false);
      }
    } catch (failure) { setError(samplingErrorMessage(failure)); }
    finally { reading.current = false; setLoading(false); }
  }

  async function execute(next: Operation) {
    if (!canWrite || deleteHeld.current || running.current || reading.current || (held.current && held.current !== next)) return;
    held.current = next; setOperation(next);
    running.current = true; setPending(true); setError('');
    const generation = operationGeneration.current;
    try {
      const result = await next.send();
      // The user released this operation; a late answer must not resurrect the alert or a detail overlay.
      if (generation !== operationGeneration.current) return;
      if (result.error) {
        // Includes SamplingReadbackError: keep closure, key, expected revision and all input.
        setError(`${samplingErrorMessage(result.error)}${result.error instanceof sampling.SamplingReadbackError ? ` · Receipt revisi ${result.error.receipt.appliedRevision} diterima; hasil terkini belum terverifikasi.` : ''}`);
        return;
      }
      complete(result.data);
    } catch (failure) { if (generation === operationGeneration.current) setError(samplingErrorMessage(failure)); }
    finally { running.current = false; setPending(false); }
  }

  function complete(result: sampling.SamplingMutationReadback) {
    const latest = result.latest;
    if (!selected || selected.id !== latest.id || (latest.revision >= selected.revision && latest.stage !== selected.stage)) setViewStage(latest.stage);
    setSelected(current => current?.id === latest.id && current.revision > latest.revision ? current : latest);
    setPage(current => activeSearch.current ? null : current ? { ...current, items: current.items.some(item => item.id === latest.id)
      ? current.items.map(item => item.id === latest.id && item.revision <= latest.revision ? latest : item)
      : [latest, ...current.items] } : current);

    requestDetailsDirty.current = false;
    setEditDetails(latest.requestDetails ?? EMPTY_REQUEST_DETAILS);
    setRequestDetails(EMPTY_REQUEST_DETAILS);
    clearStagedDesignPhoto(true);
    setEditDesignPhotoError('');
    held.current = null; setOperation(null);
    setCreateOpen(false); setCancelOpen(false); setProduct('');
    setCreateTouched(false); setSaveTouched(false); setError('');
    if (activeSearch.current) void load(null);
  }

  function submitCreate() {
    if (running.current || reading.current || held.current || deleteHeld.current || !canWrite || clientError) return;
    // Pre-flight: the service contract is strict, so never call it with an obviously invalid draft.
    // A create-time designPhoto can never be pre-verified (the request id is server-minted),
    // so the create payload strips it; the staged File is uploaded and attached right after.
    const details = stripDesignPhoto(normalizeRequestDetails(requestDetails));
    const issues = validateSamplingCreate({ product, clientId, details });
    if (issues.length) { setCreateTouched(true); setError(''); return; }
    const staged = stagedDesignPhotoRef.current;
    try {
      const input = { actionKey: uuid(), clientId, product: product.trim(), requestDetails: details };
      if (!staged) {
        void execute({ kind: 'createRequest', input, actionKey: input.actionKey, send: () => sampling.createRequest(input) });
        return;
      }
      // Two-step create: sampling first (existing retry machinery), then photo
      // upload + details attach. If step 2 fails, execute holds the CREATE
      // operation with its receipt, so the normal recovery notice offers
      // "Periksa / ulangi operasi yang sama": retry replays create by key
      // (returns the original), then re-uploads the retained staged File.
      void execute({
        kind: 'createRequest', input, actionKey: input.actionKey,
        send: async () => {
          const created = await sampling.createRequest(input);
          if (created.error) return created;
          const requestId = created.data.latest.id;
          try {
            const uploaded = await uploadSamplingRequestMedia({ requestId, kind: 'design', file: staged.file });
            const attachActionKey = uuid();
            const attached = await sampling.updateRequestDetails({
              actionKey: attachActionKey, requestId, expectedRevision: created.data.latest.revision,
              requestDetails: {
                ...details,
                designPhoto: { path: uploaded.path, fileName: uploaded.fileName, contentType: uploaded.contentType, sizeBytes: uploaded.sizeBytes },
              } as MutableSamplingRequestDetails,
            });
            if (attached.error) return attached;
            return attached;
          } catch (failure) {
            // Sampling exists but has no photo yet: surface a real error and
            // keep the staged file + create operation for retry, never fake it.
            return { data: null, error: failure instanceof Error ? failure : new Error('Unggah Photo Design Sample gagal.') };
          }
        },
      });
    } catch (failure) { setError(samplingErrorMessage(failure)); }
  }

  function saveRequestDetails() {
    if (!selected || selected.stage !== 'REQUEST' || viewStage !== 'REQUEST' || !canWrite || locked || loading || running.current || reading.current || held.current || deleteHeld.current) return;
    const details = normalizeRequestDetails(editDetails);
    const issues = validateSamplingRequestDetails(details);
    if (issues.length) { setSaveTouched(true); setError(''); return; }
    const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, requestDetails: details };
    void execute({ kind: 'updateRequestDetails', input, actionKey: input.actionKey, send: () => sampling.updateRequestDetails(input) });
  }

  function startAttempt() {
    if (!selected || viewStage !== selected.stage || !canWrite || locked || loading || running.current || reading.current || deleteHeld.current || held.current) return;
    // Request edits must be saved and read back before capturing a start intent.
    if (selected.stage === 'REQUEST' && (requestDetailsDirty.current || selected.activeAttemptId || selected.attempts.length !== 0)) return;
    const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: uuid() };
    return execute({ kind: 'startAttempt', input, actionKey: input.actionKey, send: () => sampling.startAttempt(input) });
  }

  async function retry() {
    const original = held.current;
    if (!original || running.current) return;
    running.current = true; setPending(true); setError('');
    let replay = false;
    try {
      const result = await sampling.recoverOperation(original);
      if (result.error) setError(samplingErrorMessage(result.error));
      else if (result.data) complete(result.data);
      // Null is not proof of failure. Only an authorized same-key replay is allowed.
      else if (canWrite) replay = true;
      else setError('Receipt belum tersedia. Hak tulis diperlukan untuk mengulangi operasi yang sama.');
    } catch (failure) { setError(samplingErrorMessage(failure)); }
    finally { running.current = false; setPending(false); }
    if (replay) await execute(original);
  }

  async function sendDelete(input: sampling.DeleteSamplingRequestInput) {
    if (!canIssue || held.current || running.current || reading.current || (deleteHeld.current && deleteHeld.current !== input)) return;
    if (!deleteHeld.current && (!selected || input.requestId !== selected.id || input.expectedRevision !== selected.revision || input.confirmationCode !== selected.sampleCode)) return;
    deleteHeld.current = input; setDeleteOperation(input);
    running.current = true; setPending(true); setError('');
    try {
      const result = await sampling.deleteRequest(input);
      if (result.error) { setError(samplingErrorMessage(result.error)); return; }
      ++listGeneration.current;
      setSelected(null); setPage(null);
      deleteHeld.current = null; setDeleteOperation(null); setDeleteOpen(false); setDeleteCode('');
      running.current = false;
      await load(null);
    } catch (failure) { setError(samplingErrorMessage(failure)); }
    finally { running.current = false; setPending(false); }
  }

  function submitDelete() {
    if (!canIssue || !selected || deleteCode !== selected.sampleCode || held.current || deleteHeld.current || running.current || reading.current) return;
    const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, confirmationCode: deleteCode };
    void sendDelete(input);
  }

  function closeDetail(open: boolean) {
    // Radix routes X, Escape and outside dismissal through this controlled guard.
    if (open || locked || running.current || reading.current || held.current || deleteHeld.current) return;
    setSelected(null);
  }

  function renderStepper(currentStage: SamplingStage, activeStage: SamplingStage, onSelect: (stage: SamplingStage) => void) {
    return (
            <div className="shrink-0 px-3 py-2 sm:px-4">
              {/* Navigation changes only the viewed stage; saved workflow progress remains server-owned. */}
              <nav aria-label="Tahap Sampling" className="flex w-full items-center">
                {lanes.map((lane, index) => {
                  const currentIndex = lanes.findIndex(step => step.stage === currentStage);
                  const current = lane.stage === currentStage;
                  const active = lane.stage === activeStage;
                  const passed = index < currentIndex;
                  const future = index > currentIndex;
                  const tail = index < lanes.length - 1;
                  return <div key={lane.stage} aria-current={active ? 'step' : undefined} data-sampling-step={lane.stage} data-step-state={current ? 'current' : passed ? 'passed' : 'future'} className={`flex min-w-0 items-center ${tail ? 'flex-1' : ''}`}>
                    <div className={`flex min-w-0 items-center gap-2 rounded-full px-2.5 py-1 ${active ? 'bg-muted' : ''}`}>
                      <Button type="button" variant="ghost" size="icon" aria-label={lane.label} aria-current={active ? 'step' : undefined} disabled={future || locked || loading} onClick={() => { if (!future && !locked && !loading && !running.current && !reading.current && !held.current && !deleteHeld.current) onSelect(lane.stage); }} title={future ? 'Tahap ini belum tersedia' : lane.label} className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border p-0 text-[11px] font-semibold ${passed ? 'border-foreground bg-foreground text-background' : 'bg-background text-muted-foreground'} ${active ? 'ring-2 ring-foreground/25 ring-offset-1 ring-offset-background' : ''}`}>
                        {future ? <LockKeyhole className="h-3 w-3" /> : passed ? <Check className="h-3.5 w-3.5" /> : index + 1}
                      </Button>
                      <span className={`min-w-0 truncate text-[13px] leading-5 ${active || passed ? 'text-foreground' : 'text-muted-foreground'} ${active ? 'font-medium' : ''}`}>{lane.label}</span>
                    </div>
                    {tail && <span aria-hidden="true" className={`mx-1 h-px min-w-4 flex-1 ${future ? 'bg-border' : 'bg-foreground/60'}`} />}
                  </div>;
                })}
              </nav>
            </div>
    );
  }

  function closeCreate(open: boolean) {
    if (locked || running.current || reading.current || held.current || deleteHeld.current) return;
    if (!open) { setCreateTouched(false); clearStagedDesignPhoto(true); }
    setCreateOpen(open);
  }

  useEffect(() => { if (!createOpen) clearStagedDesignPhoto(true); }, [createOpen]);

  const recoveryNotice = <>
    {error && <Alert variant="destructive"><AlertDescription>{error} · Data tidak disimulasikan. Backend/RPC Sampling harus tersedia.</AlertDescription></Alert>}
    {operation && <Alert><AlertDescription className="space-y-2">
      <p>Operasi belum terselesaikan. Jangan buat ulang atau tinggalkan halaman. Action key: <span className="break-all">{operation.actionKey}</span></p>
      <div className="flex flex-wrap gap-2"><Button disabled={pending} onClick={() => { void retry(); }}>Periksa / ulangi operasi yang sama</Button><Button variant="outline" disabled={pending} onClick={() => setCancelOpen(true)}>Lepaskan operasi…</Button></div>
    </AlertDescription></Alert>}
  </>;

  /** Pre-flight for the two forms; the submit buttons stay disabled while any issue remains. */
  const createIssues = validateSamplingCreate({ product, clientId, details: requestDetails });
  const saveIssues = validateSamplingRequestDetails(editDetails);

  /**
   * Release is a local acknowledgement, never a server cancellation. Clearing the
   * held operation removes the action-key alert and the beforeunload guard; the
   * generation bump makes any late response a no-op instead of a ghost success.
   */
  function releaseOperation() {
    ++operationGeneration.current;
    held.current = null;
    setOperation(null); setCancelOpen(false); setCreateOpen(false); setSelected(null);
    setCreateTouched(false); setSaveTouched(false);
    void load(null);
    setError('Operasi dilepaskan tanpa kepastian hasil. Muat ulang dan periksa sebelum membuat tindakan baru.');
  }

  const clientNames = new Map(clients.filter(client => Number.isSafeInteger(client.id)).map(client => [String(client.id), client.namaClient]));
  const selectedAttempt = selected?.attempts.find(attempt => attempt.id === selected.activeAttemptId) ?? null;
  const selectedAttemptSequence = selectedAttempt && Number.isSafeInteger(selectedAttempt.sequence) && selectedAttempt.sequence > 0 ? selectedAttempt.sequence : null;
  const selectedSize = selected?.requestDetails?.size?.trim() ?? '';

  return <main className="min-w-0 space-y-4 px-4 pb-6 pt-3 sm:px-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h1 className="min-w-0 text-xl font-semibold">Sampling</h1>
      <Button variant="outline" size="icon" aria-label="Muat ulang" title="Muat ulang" className="shrink-0 rounded-lg border-blue-500 text-blue-600 hover:bg-blue-50 hover:text-blue-700" disabled={locked || loading} onClick={() => { void load(null); }}><RefreshCw className="h-4 w-4" aria-hidden="true" /></Button>
    </div>
    {!selected && !createOpen && recoveryNotice}
    {loading && <p role="status">Memuat data Sampling…</p>}
    <form role="search" aria-label="Pencarian Sampling" className="relative w-full max-w-sm" onSubmit={event => { event.preventDefault(); search(searchDraft); }}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input aria-label="Cari Sampling" placeholder="Cari produk, kode sample, atau client..." title="Tekan Enter untuk mencari" maxLength={200} value={searchDraft} disabled={locked || loading} onChange={event => { if (!locked && !loading && !held.current && !deleteHeld.current) setSearchDraft(event.target.value); }} className="h-8 rounded-lg pl-8 pr-8 text-xs shadow-none" />
      <Button type="submit" className="sr-only" disabled={locked || loading}>Cari Sampling</Button>
      {searchDraft && <Button type="button" variant="ghost" size="icon" aria-label="Hapus pencarian Sampling" title="Hapus pencarian" className="absolute right-0 top-0 h-8 w-8 rounded-lg" disabled={locked || loading} onClick={() => search('')}><X className="h-3.5 w-3.5" aria-hidden="true" /></Button>}
    </form>
    <section aria-label="Board Sampling" className="min-w-0 space-y-3">
      <p className="sr-only">{page ? `${page.items.length} request dimuat. Jumlah per kolom hanya untuk request yang dimuat.` : 'Daftar belum tersedia.'}</p>
      <div className="overflow-x-auto pb-3" aria-label="Kolom Kanban Sampling" tabIndex={0}>
        <div className="grid min-w-[1120px] grid-cols-4 items-stretch gap-3">
          {lanes.map(lane => {
            const items = page?.items.filter(item => item.stage === lane.stage) ?? [];
            return <Card key={lane.stage} data-sampling-stage={lane.stage} className="min-w-0 rounded-xl border-border bg-muted/40 shadow-none">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium"><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${lane.dot}`} />{lane.label}</CardTitle>
                <Badge variant="secondary" aria-label={`${items.length} request ${lane.label} yang dimuat`}>{page ? items.length : '—'}</Badge>
              </CardHeader>
              <CardContent className="min-h-48 space-y-3 p-3 pt-0">
                {lane.stage === 'REQUEST' && <Button variant="outline" className="w-full justify-start gap-2 text-left" title={!canWrite ? 'Hanya Owner/Inventory/Finance yang dapat membuat request.' : undefined} disabled={!canWrite || locked || loading} onClick={() => { if (canWrite && !locked && !loading && !running.current && !reading.current && !held.current && !deleteHeld.current) { setSelected(null); setError(''); setRequestDetails(createEmptySamplingRequestDetails()); setCreateTouched(false); setCreateOpen(true); } }}><Plus className="h-4 w-4" aria-hidden="true" />Create New Sampling</Button>}
                {items.map(item => {
                  const active = item.attempts.find(attempt => attempt.id === item.activeAttemptId);
                  const attemptSequence = active && Number.isSafeInteger(active.sequence) && active.sequence > 0 ? active.sequence : null;
                  const rejectedHistory = item.attempts.filter(attempt => attempt.id !== item.activeAttemptId && attempt.decision?.value === 'REJECTED').length;
                  const clientLabel = clientNames.get(item.clientId)?.trim() || `Nama client tidak tersedia · ID ${item.clientId}`;
                  const pic = item.requestDetails?.picClient?.trim();
                  const requestDate = item.requestDetails?.requestDate?.trim();
                  const itemSize = item.requestDetails?.size?.trim();
                  return <Button key={item.id} aria-label={`Buka ${item.sampleCode}`} variant="outline" disabled={locked || loading} onClick={() => { void open(item.id); }} className="block h-auto w-full overflow-hidden whitespace-normal rounded-lg border-border bg-card p-0 text-left shadow-xs hover:border-slate-400 hover:bg-card">
                    <span className="block p-3">
                      <span data-sampling-card-photo className="relative block aspect-square max-h-[210px] w-full overflow-hidden rounded-md border border-border" style={cardPhotoStyle}>
                        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-400">
                          <ImageIcon className="h-6 w-6" aria-hidden="true" />
                          <span className="text-[10px] font-medium tracking-wide">FOTO</span>
                        </span>
                        {attemptSequence !== null && <Badge variant="secondary" className="absolute left-2 top-2 rounded-full border border-border/60 bg-background px-1.5 py-0 text-[10px] font-semibold leading-5 text-foreground shadow-xs">Att. {attemptSequence}</Badge>}
                        {attemptSequence !== null && <Badge variant="secondary" className="absolute right-2 top-2 rounded-full border border-border/60 bg-background px-1.5 py-0 text-[10px] font-semibold leading-5 text-foreground shadow-xs">v{attemptSequence}</Badge>}
                        {itemSize && <Badge variant="secondary" aria-label={`Ukuran ${itemSize}`} className="absolute bottom-2 left-2 rounded-full border border-border/60 bg-background px-1.5 py-0 text-[10px] font-semibold leading-5 text-foreground shadow-xs">{itemSize}</Badge>}
                      </span>
                      <span className="mt-2 flex min-w-0 items-start justify-between gap-2">
                        <span className="min-w-0 break-words text-sm font-semibold leading-snug text-foreground">{item.product}</span>
                        <span title={clientLabel} className="max-w-[45%] shrink-0 truncate text-right text-[11px] text-muted-foreground">{clientLabel}</span>
                      </span>
                      <span className="mt-1 block break-all text-xs text-muted-foreground">{item.sampleCode}</span>
                      {(active?.decision?.value === 'REJECTED' || rejectedHistory > 0) && <span className="mt-2 flex flex-wrap items-center gap-1.5">
                        {active?.decision?.value === 'REJECTED' && <Badge variant="destructive" className="px-1.5 py-0 text-[10px] leading-5">Rejected</Badge>}
                        {rejectedHistory > 0 && <span className="text-[10px] text-muted-foreground">{rejectedHistory} rejected dalam riwayat</span>}
                      </span>}
                      {(pic || requestDate) && <span className="mt-3 flex items-start justify-between gap-3 text-xs">
                        {pic && <span className="min-w-0"><span className="block text-[10px] uppercase tracking-wide text-muted-foreground">PIC</span><span className="block break-words text-xs font-medium text-foreground">{pic}</span></span>}
                        {requestDate && <span className="ml-auto shrink-0 text-right"><span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Request</span><span className="block text-xs font-medium text-foreground">{formatDate(requestDate)}</span></span>}
                      </span>}
                    </span>
                  </Button>;
                })}
                {items.length === 0 && <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">{page ? 'Belum ada request yang dimuat di kolom ini.' : 'Data belum tersedia.'}</p>}
              </CardContent>
            </Card>;
          })}
        </div>
      </div>
      {page?.nextRequestId && <Button variant="outline" disabled={locked || loading} onClick={() => { if (page.nextRequestId) void load(page.nextRequestId); }}>Muat lebih banyak</Button>}
    </section>
    <Dialog open={selected !== null} onOpenChange={closeDetail}>
      <DialogContent className={overlayClass}>
        <DialogTitle className="sr-only">{selected?.sampleCode} · {selected?.product}</DialogTitle>
        <DialogDescription className="sr-only">Detail Sampling, riwayat attempt dan BOM.</DialogDescription>
        <div data-sampling-detail-layout className={layoutClass}>
          <aside aria-label="Identitas Sampling" className={sidebarClass}>
            <div data-sampling-detail-photo className="absolute inset-0 h-full w-full overflow-hidden rounded-xl border bg-slate-100" style={cardPhotoStyle}>
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 pb-44 text-center text-slate-400">
                <ImageOff className="h-8 w-8" aria-hidden="true" />
                <span className="text-xs">Foto sample belum tersedia</span>
              </div>
            </div>
            <div data-sampling-detail-identity className="absolute inset-x-0 bottom-0 space-y-2 rounded-b-xl bg-gradient-to-t from-black/80 via-black/50 to-transparent px-3 pb-3 pt-10">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wide text-white/70">Product</span>
                  <span className="mt-0.5 block break-words text-xs font-semibold leading-snug text-white">{selected?.product}</span>
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wide text-white/70">Size</span>
                  <span className="mt-0.5 block break-words text-xs font-semibold text-white">{selectedSize || '—'}</span>
                </div>
                <div className="min-w-0">
                  <span className="flex items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wide text-white/70">Attempt</span>
                    <span className="rounded bg-white/20 px-1.5 py-0 text-[10px] text-white/90">Otomatis</span>
                  </span>
                  <span className="mt-0.5 block text-xs font-semibold text-white">{selectedAttemptSequence ?? '—'}</span>
                </div>
                <div className="min-w-0">
                  <span className="flex items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wide text-white/70">Code</span>
                    <span className="rounded bg-white/20 px-1.5 py-0 text-[10px] text-white/90">Otomatis</span>
                  </span>
                  <span className="mt-0.5 block break-all text-xs font-semibold text-white">{selected?.sampleCode || '—'}</span>
                </div>
              </div>
              {canIssue && <Button variant="destructive" size="sm" className="h-8 w-full text-xs" disabled={locked || loading} onClick={() => { if (!locked && !reading.current) { setDeleteCode(''); setDeleteOpen(true); } }}>Hapus Sampling permanen</Button>}
            </div>
          </aside>
          <section aria-label="Konten Sampling" className={workspaceClass}>
            {renderStepper(selected?.stage ?? 'REQUEST', viewStage, setViewStage)}
            <Separator orientation="horizontal" />
            {viewStage !== 'REQUEST' && <h2 className="sr-only">{lanes.find(lane => lane.stage === viewStage)?.label ?? 'Detail Sampling'}</h2>}
            <div data-sampling-detail-scroll className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-8">
          {recoveryNotice}
          {selected && (viewStage === 'REQUEST' || viewStage === 'COMPLETED') && <Card className="border-0 shadow-none"><CardContent className="space-y-3 p-0">

            {!selected.requestDetails && <p className="text-sm text-muted-foreground">Detail Request lama belum tercatat. Tidak disimpulkan dari BOM.</p>}
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); saveRequestDetails(); }}>
              <SamplingRequestDetailsForm key={selected.id} value={editDetails} disabled={locked || loading || !canWrite || selected.stage !== 'REQUEST'} showFieldErrors={saveTouched} designPhotoChange={event => handleEditDesignPhotoChange(event)} designPhotoPreview={editDetails.designPhoto && samplingRequestMediaUrl(editDetails.designPhoto.path) ? { src: samplingRequestMediaUrl(editDetails.designPhoto.path) as string, alt: editDetails.designPhoto.fileName, onRemove: () => removeEditDesignPhoto(), removeLabel: 'Hapus Photo Design Sample' } : null} designPhotoError={editDesignPhotoError} onChange={value => {
                if (locked || loading || !canWrite || selected.stage !== 'REQUEST' || running.current || reading.current || held.current || deleteHeld.current) return;
                requestDetailsDirty.current = true;
                setSaveTouched(true);
                setEditDetails(value);
              }} sampleCode={selected.sampleCode} clientCode={clients.find(client => String(client.id) === selected.clientId)?.kodeClient} attempt={selected.attempts.find(attempt => attempt.id === selected.activeAttemptId) ?? null}>
                <div className="space-y-2"><Label htmlFor="sampling-saved-product">Product</Label><Input id="sampling-saved-product" readOnly value={selected.product} /></div>
                <div className="space-y-2"><Label htmlFor="sampling-saved-client">Client</Label><Input id="sampling-saved-client" readOnly value={clientNames.get(selected.clientId) || 'Tidak tersedia'} /></div>
              </SamplingRequestDetailsForm>
              {saveTouched && saveIssues.length > 0 && samplingIssueList('sampling-save-issues', saveIssues)}
              {canWrite && selected.stage === 'REQUEST' && <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-background py-3"><Button type="submit" disabled={locked || loading || saveIssues.length > 0}>Simpan Detail Request</Button>{!selected.activeAttemptId && selected.attempts.length === 0 && <Button type="button" variant="outline" disabled={locked || loading || requestDetailsDirty.current} title={requestDetailsDirty.current ? 'Simpan Detail Request terlebih dahulu' : undefined} onClick={startAttempt}>Lanjut ke Progress</Button>}</div>}
            </form>
          </CardContent></Card>}
    {selected && <SamplingAttemptPanel request={selected} viewStage={viewStage} role={profile.role} pending={locked || loading} onUploadPendingChange={setPending} onStartAttempt={startAttempt} onSaveProgress={(note, mediaRefs, completionDate) => {
      if (viewStage !== selected.stage || selected.stage !== 'PROGRESS' || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, completionDate, note, mediaRefs: mediaRefs.map(ref => ({ ...ref })) };
      return execute({ kind: 'saveProgressDraft', input, actionKey: input.actionKey, send: () => sampling.saveProgressDraft(input) });
    }} onSubmitProgress={(note, mediaRefs, completionDate, allowMissingEvidenceForTesting) => {
      if (viewStage !== selected.stage || selected.stage !== 'PROGRESS' || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, completionDate, note, mediaRefs: mediaRefs.map(ref => ({ ...ref })) };
      const submitInput = { ...input, allowMissingEvidenceForTesting };
      return execute({ kind: 'submitProgress', input: submitInput, actionKey: submitInput.actionKey, send: () => sampling.submitProgress(submitInput) });
    }} onSaveWaitingDetails={(proofPola, polaMaster) => {
      if (viewStage !== selected.stage || selected.stage !== 'WAITING_CONFIRMATION' || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, proofPola, polaMaster };
      return execute({ kind: 'saveWaitingDetails', input, actionKey: input.actionKey, send: () => sampling.saveWaitingDetails(input) });
    }} onDecision={(decision, note, clientReportedDate, evidenceRef) => {
      if (viewStage !== selected.stage || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, decision, audit: { note, clientReportedDate, evidenceRef } };
      return execute({ kind: 'recordDecision', input, actionKey: input.actionKey, send: () => sampling.recordDecision(input) });
    }} onSaveBom={(lines, materialSource) => {
      if (viewStage !== selected.stage || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const active = selected.attempts.find(attempt => attempt.id === selected.activeAttemptId);
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, expectedBomRevision: active?.bomRevisions.at(-1)?.revision ?? 0, materialSource, lines: lines.map(line => ({ ...line })) };
      return execute({ kind: 'saveBomDraft', input, actionKey: input.actionKey, send: () => sampling.saveBomDraft(input) });
    }} onConfirmBom={(bomRevision, note, clientReportedDate, evidenceRef) => {
      if (viewStage !== selected.stage || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const input = { actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: selected.activeAttemptId, bomRevision, audit: { note, clientReportedDate, evidenceRef } };
      return execute({ kind: 'confirmBom', input, actionKey: input.actionKey, send: () => sampling.confirmBom(input) });
    }} />}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={deleteOpen} onOpenChange={value => { if (!held.current && !deleteHeld.current && !running.current && !reading.current) setDeleteOpen(value); }}><DialogContent><DialogHeader><DialogTitle>Hapus Sampling permanen?</DialogTitle><DialogDescription>Seluruh request, attempt dan BOM akan dihapus permanen. Sampling yang sudah ditagihkan atau dipakai produksi tidak dapat dihapus. Ketik {selected?.sampleCode} untuk mengonfirmasi.</DialogDescription></DialogHeader>
      <Label htmlFor="sampling-delete-code">Kode sample</Label><Input id="sampling-delete-code" value={deleteCode} disabled={deleteOperation !== null || pending} onChange={event => setDeleteCode(event.target.value)} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {deleteOperation ? <><p>Penghapusan belum terverifikasi. Jangan tinggalkan halaman. Action key: {deleteOperation.actionKey}</p><Button variant="destructive" disabled={pending || !canIssue} onClick={() => { if (deleteHeld.current) void sendDelete(deleteHeld.current); }}>Periksa / ulangi penghapusan yang sama</Button></> : <Button variant="destructive" disabled={!canIssue || locked || loading || !selected || deleteCode !== selected.sampleCode} onClick={submitDelete}>Hapus permanen</Button>}
    </DialogContent></Dialog>
    <Dialog open={createOpen} onOpenChange={closeCreate}>
      <DialogContent className={overlayClass}>
        <DialogTitle className="sr-only">Create New Sampling</DialogTitle>
        <DialogDescription className="sr-only">Kode sample hanya ditampilkan setelah save dan readback server berhasil.</DialogDescription>
        <div data-sampling-create-layout className={layoutClass}>
          <aside aria-label="Identitas Sampling baru" className={createSidebarClass}>
            <div className="flex flex-col gap-4 p-3 sm:p-4">
              {photoPlaceholder}
              <p className="break-words text-sm font-semibold">{product.trim() || 'Produk baru'}</p>
              <div className="space-y-1 text-xs"><p className="text-muted-foreground">Kode Sample</p><p className="font-medium">Belum disimpan</p></div>
              <div className="space-y-1 text-xs"><p className="text-muted-foreground">Client</p><p className="break-words font-medium">{clientNames.get(clientId)?.trim() || 'Belum dipilih'}</p></div>
            </div>
          </aside>
          <section aria-label="Request Sampling baru" className={workspaceClass}>
            {renderStepper('REQUEST', 'REQUEST', () => {})}
            <Separator orientation="horizontal" />
            <div data-sampling-create-scroll className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-8">
              {recoveryNotice}
              <Card className="border-0 shadow-none"><CardContent className="p-0">
                <form className="space-y-3" onSubmit={event => { event.preventDefault(); submitCreate(); }}>
                  {clientError && <Alert variant="destructive"><AlertDescription>{clientError}</AlertDescription></Alert>}
                  <SamplingRequestDetailsForm value={requestDetails} disabled={locked || loading || !canWrite} showFieldErrors={createTouched} designPhotoChange={event => handleCreateDesignPhotoChange(event)} designPhotoPreview={stagedDesignPhoto ? { src: stagedDesignPhoto.previewUrl, alt: stagedDesignPhoto.file.name, onRemove: () => clearStagedDesignPhoto() } : null} designPhotoError={createDesignPhotoError} onChange={value => {
                    if (locked || loading || !canWrite || held.current || deleteHeld.current || running.current || reading.current) return;
                    setCreateTouched(true);
                    setRequestDetails(value);
                  }} clientCode={clients.find(client => String(client.id) === clientId)?.kodeClient}>
                  <div className="space-y-2"><Label htmlFor="sampling-product">Product</Label><Input id="sampling-product" disabled={locked || loading || !canWrite} aria-invalid={createTouched && !product.trim() || undefined} aria-describedby={createTouched && createIssues.length ? 'sampling-create-issues' : undefined} value={product} onChange={event => { if (!locked && !loading && canWrite && !held.current && !deleteHeld.current && !running.current && !reading.current) { setCreateTouched(true); setProduct(event.target.value); } }} /></div>
                  <div className="space-y-2"><Label htmlFor="sampling-client">Client</Label><Select value={clientId} disabled={locked || loading || !canWrite || !!clientError} onValueChange={value => { if (!locked && !loading && canWrite && !held.current && !deleteHeld.current && !running.current && !reading.current) { setCreateTouched(true); setClientId(value); } }}><SelectTrigger id="sampling-client" aria-invalid={createTouched && !clientId || undefined} aria-describedby={createTouched && createIssues.length ? 'sampling-create-issues' : undefined}><SelectValue placeholder="Pilih client" /></SelectTrigger><SelectContent>{clients.map(client => <SelectItem key={client.id} value={String(client.id)}>{client.namaClient} · {client.kodeClient}</SelectItem>)}</SelectContent></Select></div>
                  </SamplingRequestDetailsForm>
                  {createTouched && createIssues.length > 0 && samplingIssueList('sampling-create-issues', createIssues)}
                  <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-background py-3"><Button type="button" variant="outline" disabled={locked || loading} onClick={() => closeCreate(false)}>Batal</Button><Button type="submit" disabled={locked || loading || !canWrite || !!clientError || createIssues.length > 0 || !!createDesignPhotoError} onClick={submitCreate}>Buat Sampling</Button></div>
                  {pending && <p role="status">Memproses request…</p>}
                </form>
              </CardContent></Card>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={cancelOpen} onOpenChange={setCancelOpen}><DialogContent><DialogHeader><DialogTitle>Lepaskan operasi belum terverifikasi?</DialogTitle><DialogDescription>Ini tidak membatalkan transaksi server. Operasi mungkin sudah tersimpan. Catat action key, muat ulang dan periksa data sebelum mencoba tindakan baru; membuat ulang dapat menduplikasi request atau attempt.</DialogDescription></DialogHeader><Button variant="destructive" disabled={pending} onClick={releaseOperation}>Saya memahami; lepaskan tanpa membatalkan server</Button></DialogContent></Dialog>
  </main>;
}
