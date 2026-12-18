import { useEffect, useRef, useState } from 'react';
import { Check, History, Image as ImageIcon, ImageOff, LockKeyhole, Plus, RefreshCw, Search, X } from 'lucide-react';
import { samplingAttemptNumber, samplingProductCode } from '@/lib/sampling';
import { formatDate } from '@/lib/dateFormat';
import {
  createEmptySamplingRequestDetails, normalizeRequestDetails, samplingErrorMessage,
  validateSamplingCreate, validateSamplingRequestDetails, type SamplingFormIssue,
} from '@/lib/samplingFormErrors';
import { useAuth } from '@/contexts/AuthContext';
import * as sampling from '@/services/sampling';
import { samplingRequestMediaUrl } from '@/services/samplingRequestMedia';
import { createDesignPreview, registeredDesign } from '@/lib/samplingDesign';
import { SamplingDesignImage } from '@/components/Sampling/SamplingDesignImage';
import { fetchAll, type RegisterClientRow } from '@/services/registerClient';
import { listDesigns } from '@/services/designRegister';
import type { Design } from '@/lib/designRegister';
import { SamplingRequestDetailsForm } from '@/components/Sampling/SamplingRequestDetailsForm';
import type { SamplingRequestDetails, SamplingRequest, SamplingStage } from '@/types/sampling';
import { KanbanPagination } from '@/components/KanbanPagination';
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

const laneSize = 10;
type LanePages = Partial<Record<SamplingStage, number>>;

function boardSnapshot(items: SamplingRequest[], pages: LanePages) {
  const sorted = [...items].sort((a, b) => {
    const dateOrder = (b.requestDetails?.requestDate ?? '').localeCompare(a.requestDetails?.requestDate ?? '');
    // Canonical SMP numbers have no leading zeroes and can exceed Number.MAX_SAFE_INTEGER.
    return dateOrder || b.sampleCode.length - a.sampleCode.length || b.sampleCode.localeCompare(a.sampleCode);
  });
  const clamped: LanePages = {};
  for (const { stage } of lanes) {
    const total = sorted.filter(item => item.stage === stage).length;
    clamped[stage] = Math.min(pages[stage] ?? 1, Math.max(1, Math.ceil(total / laneSize)));
  }
  return { items: sorted, pages: clamped };
}

async function listBoard(search: string, isCurrent: () => boolean) {
  const items = new Map<string, SamplingRequest>();
  let afterRequestId: string | null = null;
  do {
    const result: sampling.SamplingResult<sampling.SamplingPage> = await sampling.list({
      clientId: null, stage: null, afterRequestId, limit: 100, ...(search ? { search } : {}),
    });
    if (!isCurrent()) return null;
    if (result.error) throw result.error;
    for (const item of result.data.items) {
      const existing = items.get(item.id);
      if (!existing || item.revision >= existing.revision) items.set(item.id, item);
    }
    const next = result.data.nextRequestId;
    if (next && afterRequestId && next <= afterRequestId) throw new Error('Daftar Sampling tidak lengkap.');
    afterRequestId = next;
  } while (afterRequestId);
  return [...items.values()];
}

/** getRandomValues works on HTTP Tailscale origins too; no insecure random fallback. */
function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const overlayClass = 'flex h-[94dvh] min-h-0 max-h-[calc(100dvh-2rem)] w-[98vw] max-w-none flex-col gap-0 overflow-hidden border-0 bg-muted/90 p-3 shadow-none sm:max-w-none';
const layoutClass = 'grid min-h-0 flex-1 grid-rows-[minmax(150px,30%)_minmax(0,1fr)] gap-3 md:grid-cols-[minmax(190px,23fr)_minmax(0,77fr)] md:grid-rows-1 md:gap-4';
/** Detail aside: relative so the photo and the identity overlay can fill it edge to edge. */
const sidebarClass = 'relative min-h-0 min-w-0 overflow-hidden rounded-xl bg-background';
const createOverlayClass = 'flex h-[94dvh] min-h-0 w-[97vw] max-w-none flex-col gap-0 overflow-hidden rounded-2xl bg-background p-2 sm:max-w-none sm:p-3 lg:h-[88dvh] xl:w-[84vw]';
const createPanelClass = 'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-background';
const workspaceClass = 'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-background';
const cardPhotoStyle = { backgroundImage: 'repeating-linear-gradient(135deg, hsl(var(--muted)) 0 8px, hsl(var(--card)) 8px 16px)' };

/** Pre-flight issues rendered above the submit button; never a raw Zod dump. */
function samplingIssueList(id: string, issues: SamplingFormIssue[]) {
  return <div id={id} data-sampling-validation role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
    <p className="font-medium text-destructive">Periksa kembali isian berikut:</p>
    <ul className="list-disc space-y-0.5 pl-5 text-destructive">{issues.map(issue => <li key={issue.path}>{issue.message}</li>)}</ul>
  </div>;
}

type Operation = sampling.SamplingOperation & { autoProgress?: boolean; actionKey: string; send: () => Promise<sampling.SamplingResult<sampling.SamplingMutationReadback>> };

function persistedProgress(request: SamplingRequest, draft: sampling.SaveSamplingProgressInput): Operation | null {
  const attempt = request.attempts.find(item => item.id === draft.attemptId);
  if (request.id !== draft.requestId || request.stage !== 'PROGRESS' || request.activeAttemptId !== draft.attemptId ||
      !attempt || attempt.stage !== 'PROGRESS' || attempt.decision || !attempt.progressRecordedAt || !attempt.progressRecordedBy ||
      !draft.completionDate || attempt.completionDate !== draft.completionDate || attempt.workNote !== draft.note ||
      !draft.mediaRefs.length || attempt.mediaRefs.length !== draft.mediaRefs.length || !attempt.mediaRefs.every((ref, i) => {
        const sent = draft.mediaRefs[i];
        return ref.path === sent.path && ref.mediaType === sent.mediaType && ref.contentType === sent.contentType && ref.sizeBytes === sent.sizeBytes;
      })) return null;
  const input = { ...draft, completionDate: draft.completionDate, expectedRevision: request.revision, actionKey: uuid() };
  return { kind: 'submitProgress', input, actionKey: input.actionKey, send: () => sampling.submitProgress(input) };
}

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

function designUrl(request?: SamplingRequest | null) {
  const path = request?.requestDetails?.designPhoto?.path;
  return request && path?.startsWith(`${request.id}/design/`) ? samplingRequestMediaUrl(path) : null;
}

function startOperation(request: SamplingRequest): Operation {
  const input = { actionKey: uuid(), requestId: request.id, expectedRevision: request.revision, attemptId: uuid() };
  return { kind: 'startAttempt', input, actionKey: input.actionKey, send: () => sampling.startAttempt(input) };
}

export function SamplingPage({ onUnresolvedChange }: { onUnresolvedChange?: (unresolved: boolean) => void }) {
  const { profile } = useAuth();
  const canWrite = profile.role === 'owner' || profile.role === 'inventory' || profile.role === 'finance';
  const writeAccess = useRef(canWrite);
  useEffect(() => { writeAccess.current = canWrite; }, [canWrite]);
  const [clients, setClients] = useState<RegisterClientRow[]>([]);
  const [clientError, setClientError] = useState('');
  const [clientId, setClientId] = useState('');
  const [product, setProduct] = useState('');
  const [requestDetails, setRequestDetails] = useState<SamplingRequestDetails>(EMPTY_REQUEST_DETAILS);
  const [editDetails, setEditDetails] = useState<SamplingRequestDetails>(EMPTY_REQUEST_DETAILS);
  const requestDetailsDirty = useRef(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTouched, setCreateTouched] = useState(false);
  const [saveTouched, setSaveTouched] = useState(false);
  const [page, setPage] = useState<ReturnType<typeof boardSnapshot> | null>(null);
  const [selected, setSelected] = useState<SamplingRequest | null>(null);
  const [viewStage, setViewStage] = useState<SamplingStage>('REQUEST');
  const [designs, setDesigns] = useState<SamplingRequest[]>([]);
  const [register, setRegister] = useState<Design[]>([]);
  const manualDesigns = register.filter(row => row.id < 0 && String(row.clientId) === clientId);
  const registerGeneration = useRef(0);
  const [registerError, setRegisterError] = useState('');
  const [designId, setDesignId] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const historyGeneration = useRef(0);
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
    const isCurrent = () => alive && generation === listGeneration.current;
    void listBoard('', isCurrent).then(items => {
      if (items && isCurrent()) setPage(boardSnapshot(items, {}));
    }).catch(failure => { if (isCurrent()) setError(samplingErrorMessage(failure)); });
    void fetchAll().then(registered => {
      if (!alive) return;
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

  function refreshRegister() {
    const generation = ++registerGeneration.current;
    void listDesigns().then(rows => {
      if (generation !== registerGeneration.current) return;
      setRegister(rows); setRegisterError('');
    }).catch(() => {
      if (generation === registerGeneration.current) setRegisterError('Register Design tidak dapat dimuat.');
    });
  }

  useEffect(() => {
    refreshRegister();
    const generation = registerGeneration;
    return () => { ++generation.current; };
  }, []);

  async function loadDesigns(id: string) {
    const generation = ++historyGeneration.current;
    setDesigns([]); setDesignId(''); setHistoryStatus('');
    if (!id) return;
    refreshRegister();
    setHistoryStatus('Memuat desain…');
    const found = new Map<string, SamplingRequest>();
    const seen = new Set<string>();
    let afterRequestId: string | null = null;
    try {
      do {
        const result: sampling.SamplingResult<sampling.SamplingPage> = await sampling.list({ clientId: id, stage: null, afterRequestId, limit: 100 });
        if (generation !== historyGeneration.current) return;
        if (result.error) throw result.error;
        for (const item of result.data.items) if (item.clientId === id) found.set(item.id, item);
        afterRequestId = result.data.nextRequestId;
        if (afterRequestId && seen.has(afterRequestId)) throw new Error('Riwayat desain tidak lengkap.');
        if (afterRequestId) seen.add(afterRequestId);
      } while (afterRequestId);
      setDesigns([...found.values()]); setHistoryStatus('');
    } catch (failure) {
      if (generation === historyGeneration.current) setHistoryStatus(samplingErrorMessage(failure));
    }
  }

  useEffect(() => () => {
    ++operationGeneration.current;
    ++listGeneration.current;
    ++historyGeneration.current;
  }, []);

  function chooseDesign(id: string) {
    if (createDisabled || held.current || running.current || reading.current) return;
    const source = designs.find(item => item.clientId === clientId && item.id === id);
    const manual = manualDesigns.find(item => String(item.clientId) === clientId && String(item.id) === id);
    setDesignId(source || manual ? id : ''); setProduct(source?.product ?? manual?.product ?? '');
  }

  async function load() {
    if (held.current || deleteHeld.current || reading.current) return;
    reading.current = true;
    refreshRegister();
    const generation = ++listGeneration.current;
    setLoading(true); setError('');
    try {
      const items = await listBoard(activeSearch.current, () => generation === listGeneration.current);
      if (items && generation === listGeneration.current) setPage(current => boardSnapshot(items, current?.pages ?? {}));
    } catch (failure) { if (generation === listGeneration.current) setError(samplingErrorMessage(failure)); }
    finally { reading.current = false; setLoading(false); }
  }

  function search(value: string) {
    if (locked || running.current || reading.current || held.current || deleteHeld.current) return;
    activeSearch.current = value.trim();
    setSearchDraft(value);
    setPage(null);
    void load();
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

  // Recover only the current RPC; a verified receipt resumes the next step.
  async function execute(next: Operation, recover = false) {
    if ((!canWrite && !recover) || deleteHeld.current || running.current || reading.current || (held.current && held.current !== next)) return;
    running.current = true; setPending(true); setError('');
    const generation = operationGeneration.current;
    try {
      while (generation === operationGeneration.current) {
        held.current = next; setOperation(next);
        const recovered = recover ? await sampling.recoverOperation(next) : null;
        recover = false;
        if (generation !== operationGeneration.current) return;
        if (recovered?.error) { setError(samplingErrorMessage(recovered.error)); return; }
        if (!recovered?.data && (!canWrite || !writeAccess.current)) {
          setError('Receipt belum tersedia. Hak tulis diperlukan untuk mengulangi operasi yang sama.'); return;
        }
        const result = recovered?.data ? { data: recovered.data, error: null } : await next.send();
        if (generation !== operationGeneration.current) return;
        if (result.error) {
          setError(`${samplingErrorMessage(result.error)}${result.error instanceof sampling.SamplingReadbackError ? ` · Receipt revisi ${result.error.receipt.appliedRevision} diterima; hasil terkini belum terverifikasi.` : ''}`);
          return;
        }
        const { latest, receipt } = result.data;
        if (next.kind === 'saveProgressDraft') {
          const submit = latest.revision === receipt.appliedRevision && canWrite && writeAccess.current
            ? persistedProgress(latest, next.input) : null;
          if (submit) { next = submit; continue; }
          complete(result.data);
          if (latest.stage === 'PROGRESS') setError('Periksa kembali data Progress sebelum mengirim.');
          return;
        }
        if (!next.autoProgress || latest.stage !== 'REQUEST' || latest.activeAttemptId || latest.attempts.length ||
            !latest.requestDetails || validateSamplingRequestDetails(latest.requestDetails).length || latest.revision !== receipt.appliedRevision) {
          complete(result.data);
          if (next.autoProgress && latest.stage === 'REQUEST') setError('Periksa detail Request sebelum melanjutkan ke Progress.');
          return;
        }
        if (!canWrite || !writeAccess.current) { complete(result.data); return; }
        next = startOperation(latest);
      }
    } catch (failure) { if (generation === operationGeneration.current) setError(samplingErrorMessage(failure)); }
    finally { running.current = false; setPending(false); }
  }

  function complete(result: sampling.SamplingMutationReadback) {
    const latest = result.latest;
    // Approval moves Register media from the negative intake ID to a new master.
    if (latest.stage === 'COMPLETED' || latest.attempts.some(a => a.decision?.value === 'APPROVED')) refreshRegister();
    if (!selected || selected.id !== latest.id || (latest.revision >= selected.revision && latest.stage !== selected.stage)) setViewStage(latest.stage);
    setSelected(current => current?.id === latest.id && current.revision > latest.revision ? current : latest);
    setPage(current => activeSearch.current ? null : current ? boardSnapshot(current.items.some(item => item.id === latest.id)
      ? current.items.map(item => item.id === latest.id && item.revision <= latest.revision ? latest : item)
      : [latest, ...current.items], current.pages) : current);

    requestDetailsDirty.current = false;
    setEditDetails(latest.requestDetails ?? EMPTY_REQUEST_DETAILS);
    setRequestDetails(EMPTY_REQUEST_DETAILS);
    held.current = null; setOperation(null);
    setCreateOpen(false); setCancelOpen(false); setProduct('');
    setCreateTouched(false); setSaveTouched(false); setError('');
    if (activeSearch.current) void load();
  }

  function submitCreate() {
    if (running.current || reading.current || held.current || deleteHeld.current || !canWrite || clientError) return;
    // Pre-flight: the service contract is strict, so never call it with an obviously invalid draft.
    // Register media never becomes a request-owned upload.
    const details = stripDesignPhoto(normalizeRequestDetails(requestDetails));
    const issues = validateSamplingCreate({ product, clientId, details });
    if (issues.length) { setCreateTouched(true); setError(''); return; }
    const input = { actionKey: uuid(), clientId, product: product.trim(), requestDetails: details };
    void execute({ kind: 'createRequest', input, actionKey: input.actionKey, autoProgress: true, send: () => sampling.createRequest(input) });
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
    return execute(startOperation(selected));
  }

  async function retry() {
    if (held.current) await execute(held.current, true);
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
      await load();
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
            <div className="shrink-0 px-2 py-2 pr-10 sm:px-8 sm:py-5 sm:pr-14">
              {/* Navigation changes only the viewed stage; saved workflow progress remains server-owned. */}
              <nav aria-label="Tahap Sampling" className="mx-auto flex w-full items-center max-w-[650px]">
                {lanes.map((lane, index) => {
                  const currentIndex = lanes.findIndex(step => step.stage === currentStage);
                  const current = lane.stage === currentStage;
                  const active = lane.stage === activeStage;
                  const passed = index < currentIndex;
                  const future = index > currentIndex;
                  const tail = index < lanes.length - 1;
                  return <div key={lane.stage} aria-current={active ? 'step' : undefined} data-sampling-step={lane.stage} data-step-state={current ? 'current' : passed ? 'passed' : 'future'} className="relative flex min-w-0 flex-1 flex-col items-center self-start gap-2">
                    {tail && <span aria-hidden="true" className={`absolute left-1/2 top-3 h-px w-full ${passed ? 'bg-green-600' : 'bg-border'}`} />}
                      <Button type="button" variant="ghost" size="icon" aria-label={lane.label} aria-current={active ? 'step' : undefined} disabled={future || locked || loading} onClick={() => { if (!future && !locked && !loading && !running.current && !reading.current && !held.current && !deleteHeld.current) onSelect(lane.stage); }} title={future ? 'Tahap ini belum tersedia' : lane.label} className={`relative flex h-6 w-6 shrink-0 disabled:opacity-100 items-center justify-center rounded-full border p-0 text-[11px] font-semibold ${passed ? 'border-green-600 bg-green-600 text-white' : current ? 'bg-foreground text-background' : 'bg-background text-muted-foreground'} ${active ? 'ring-2 ring-foreground/25 ring-offset-1 ring-offset-background' : ''}`}>
                        {future ? <LockKeyhole className="h-3 w-3" /> : passed ? <Check className="h-3.5 w-3.5" /> : index + 1}
                      </Button>
                      <span className={`w-full break-words text-center text-[10px] leading-tight sm:text-[13px] ${active || passed ? 'text-foreground' : 'text-muted-foreground'} ${active ? 'font-medium' : ''}`}>{lane.label}</span>
                  </div>;
                })}
              </nav>
            </div>
    );
  }

  function closeCreate(open: boolean) {
    if (locked || running.current || reading.current || held.current || deleteHeld.current) return;
    if (!open) { ++historyGeneration.current; setCreateTouched(false); }
    setCreateOpen(open);
  }

  const recoveryNotice = <>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {operation && pending && <p role="status" className="py-2 text-sm">Memproses…</p>}
    {operation && !pending && <Alert><AlertDescription className="space-y-2">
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
    void load();
    setError('Operasi dilepaskan tanpa kepastian hasil. Muat ulang dan periksa sebelum membuat tindakan baru.');
  }

  const clientNames = new Map(clients.filter(client => Number.isSafeInteger(client.id)).map(client => [String(client.id), client.namaClient]));
  const selectedAttempt = selected?.attempts.find(attempt => attempt.id === selected.activeAttemptId) ?? null;
  const selectedAttemptSequence = selectedAttempt ? samplingAttemptNumber(selectedAttempt, selected?.sampleCode) : null;
  const selectedSize = selected?.requestDetails?.size?.trim() ?? '';

  const selectedPhoto = designUrl(selected);
  const deleteAction = canIssue && <Button variant="destructive" size="sm" className="h-8 w-full text-xs" disabled={locked || loading} onClick={() => { if (!locked && !reading.current) { setDeleteCode(''); setDeleteOpen(true); } }}>Hapus Sampling permanen</Button>;
  const design = designs.find(item => item.id === designId && item.clientId === clientId && item.product === product);
  const manual = manualDesigns.find(item => String(item.id) === designId && item.product === product);
  const preview = createDesignPreview(register, designs, clientId, product, design ?? manual);
  const legacyPhoto = designUrl(preview.legacy);
  const reviews = (design?.attempts ?? []).filter(attempt => attempt.decision).sort((a, b) => b.sequence - a.sequence);
  const createDisabled = locked || loading || !canWrite;

  return <main data-sampling-board className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 px-4 pb-3 pt-3 sm:px-6">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-xl font-semibold">Sampling</h1>
        <Button variant="outline" size="icon" aria-label="Muat ulang" title="Muat ulang" className="shrink-0 rounded-lg border-blue-500 text-blue-600 hover:bg-blue-50 hover:text-blue-700" disabled={locked || loading} onClick={() => { void load(); }}><RefreshCw className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
    </div>
    {!selected && !createOpen && recoveryNotice}
    {loading && <p role="status">Memuat data Sampling…</p>}
    <form role="search" aria-label="Pencarian Sampling" className="relative w-full max-w-sm" onSubmit={event => { event.preventDefault(); search(searchDraft); }}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input aria-label="Cari Sampling" placeholder="Cari produk, kode sample, atau client..." title="Tekan Enter untuk mencari" maxLength={200} value={searchDraft} disabled={locked || loading} onChange={event => { if (!locked && !loading && !held.current && !deleteHeld.current) setSearchDraft(event.target.value); }} className="h-8 rounded-lg pl-8 pr-8 text-xs shadow-none" />
      <Button type="submit" className="sr-only" disabled={locked || loading}>Cari Sampling</Button>
      {searchDraft && <Button type="button" variant="ghost" size="icon" aria-label="Hapus pencarian Sampling" title="Hapus pencarian" className="absolute right-0 top-0 h-8 w-8 rounded-lg" disabled={locked || loading} onClick={() => search('')}><X className="h-3.5 w-3.5" aria-hidden="true" /></Button>}
    </form>
    <section aria-label="Board Sampling" className="flex min-h-64 min-w-0 flex-1 flex-col">
      <p className="sr-only">{page ? `${page.items.length} request dimuat.` : 'Daftar belum tersedia.'}</p>
      <div className="min-h-0 flex-1 overflow-x-auto pb-3" aria-label="Kolom Kanban Sampling" tabIndex={0}>
        <div className="grid h-full min-w-[1120px] grid-cols-4 grid-rows-1 items-stretch gap-3">
          {lanes.map(lane => {
            const items = page?.items.filter(item => item.stage === lane.stage) ?? [];
            const current = page?.pages[lane.stage] ?? 1;
            const offset = (current - 1) * laneSize;
            return <Card key={lane.stage} data-sampling-stage={lane.stage} className="flex min-h-0 min-w-0 flex-col rounded-xl border-border bg-muted/40 shadow-none">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium"><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${lane.dot}`} />{lane.label}</CardTitle>
                <Badge variant="secondary" aria-label={`${items.length} request ${lane.label} yang dimuat`}>{page ? items.length : '—'}</Badge>
              </CardHeader>
              <CardContent key={current} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 pt-0">
                {lane.stage === 'REQUEST' && <Button variant="outline" className="w-full justify-start gap-2 text-left" title={!canWrite ? 'Hanya Owner/Inventory/Finance yang dapat membuat request.' : undefined} disabled={!canWrite || locked || loading} onClick={() => { if (canWrite && !locked && !loading && !running.current && !reading.current && !held.current && !deleteHeld.current) { setSelected(null); setError(''); setProduct(''); void loadDesigns(clientId); setRequestDetails(createEmptySamplingRequestDetails()); setCreateTouched(false); setCreateOpen(true); } }}><Plus className="h-4 w-4" aria-hidden="true" />Create New Sampling</Button>}
                {items.slice(offset, offset + laneSize).map(item => {
                  const active = item.attempts.find(attempt => attempt.id === item.activeAttemptId);
                  const attemptSequence = active ? samplingAttemptNumber(active, item.sampleCode) : null;
                  const rejectedHistory = item.attempts.filter(attempt => attempt.id !== item.activeAttemptId && attempt.decision?.value === 'REJECTED').length;
                  const clientLabel = clientNames.get(item.clientId)?.trim() || `Nama client tidak tersedia · ID ${item.clientId}`;
                  const pic = item.requestDetails?.picClient?.trim();
                  const requestDate = item.requestDetails?.requestDate?.trim();
                  const itemSize = item.requestDetails?.size?.trim();
                  const fallback = designUrl(item);
                  return <Button key={item.id} aria-label={`Buka ${item.sampleCode}`} variant="outline" disabled={locked || loading} onClick={() => { void open(item.id); }} className="block h-auto w-full overflow-hidden whitespace-normal rounded-lg border-border bg-card p-0 text-left shadow-xs hover:border-slate-400 hover:bg-card">
                    <span className="block p-3">
                      <span data-sampling-card-photo className="relative block aspect-square max-h-[210px] w-full overflow-hidden rounded-md border border-border" style={cardPhotoStyle}>
                        <SamplingDesignImage design={registeredDesign(register, item)} alt={item.product} className="h-full w-full object-cover">
                          {fallback ? <img src={fallback} alt={item.product} className="h-full w-full object-cover" /> : <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-400">
                            <ImageIcon className="h-6 w-6" aria-hidden="true" />
                            <span className="text-[10px] font-medium tracking-wide">FOTO</span>
                          </span>}
                        </SamplingDesignImage>
                        {attemptSequence !== null && <Badge variant="secondary" className="absolute left-2 top-2 rounded-full border border-border/60 bg-background px-1.5 py-0 text-[10px] font-semibold leading-5 text-foreground shadow-xs">Att. {attemptSequence}</Badge>}
                        {active?.designVersion != null && <Badge variant="secondary" className="absolute right-2 top-2 rounded-full border border-border/60 bg-background px-1.5 py-0 text-[10px] font-semibold leading-5 text-foreground shadow-xs">v{active.designVersion}</Badge>}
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
              <KanbanPagination lane={lane.label} page={current} total={items.length} onPageChange={next => {
                if (locked || loading || reading.current || held.current || deleteHeld.current) return;
                setPage(board => board && { ...board, pages: { ...board.pages, [lane.stage]: next } });
              }} />
            </Card>;
          })}
        </div>
      </div>
    </section>
    <Dialog open={selected !== null} onOpenChange={closeDetail}>
      <DialogContent className={overlayClass}>
        <DialogTitle data-sampling-title className="sr-only">{selected?.sampleCode} · {selected?.product}</DialogTitle>
        <DialogDescription className="sr-only">Detail Sampling, riwayat attempt dan BOM.</DialogDescription>
        <div data-sampling-detail-layout className={layoutClass}>
          <aside aria-label="Identitas Sampling" className={sidebarClass}>
            <div data-sampling-detail-photo className="absolute inset-0 h-full w-full overflow-hidden rounded-xl border bg-slate-100" style={cardPhotoStyle}>
              <SamplingDesignImage design={selected ? registeredDesign(register, selected) : undefined} alt={selected?.product ?? ''} className="h-full w-full object-cover">
                {selectedPhoto ? <img src={selectedPhoto} className="h-full w-full object-cover" alt={selected?.product} /> : <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 pb-44 text-center text-slate-400">
                  <ImageOff className="h-8 w-8" aria-hidden="true" />
                  <span className="text-xs">Foto sample belum tersedia</span>
                </div>}
              </SamplingDesignImage>
            </div>
            <div data-sampling-detail-identity className="absolute inset-x-0 bottom-0 max-h-full space-y-2 overflow-y-auto rounded-b-xl bg-gradient-to-t from-black/80 via-black/50 to-transparent px-3 pb-3 pt-10">
              <div className="grid grid-cols-4 gap-x-3 gap-y-2 md:grid-cols-2">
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
                  </span>
                  <span className="mt-0.5 block text-xs font-semibold text-white">{selectedAttemptSequence ?? '—'}</span>
                </div>
                <div className="min-w-0">
                  <span className="flex items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wide text-white/70">Code</span>
                  </span>
                  <span className="mt-0.5 block break-all text-xs font-semibold text-white">{selected ? samplingProductCode(selected.sampleCode) : '—'}</span>
                </div>
              </div>
              {deleteAction}
            </div>
          </aside>
          <section aria-label="Konten Sampling" className={workspaceClass}>
            {renderStepper(selected?.stage ?? 'REQUEST', viewStage, setViewStage)}
            <Separator orientation="horizontal" />
            {viewStage !== 'REQUEST' && <h2 className="sr-only">{lanes.find(lane => lane.stage === viewStage)?.label ?? 'Detail Sampling'}</h2>}
            <div data-sampling-detail-scroll className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-8">
            <div className="mx-auto w-full max-w-[650px] space-y-3 [&_[data-sampling-progress-footer]]:sticky [&_[data-sampling-progress-footer]]:bottom-0 [&_[data-sampling-progress-footer]]:z-10 [&_[data-sampling-progress-footer]]:border-t [&_[data-sampling-progress-footer]]:bg-background [&_[data-sampling-progress-footer]]:pb-3">
          {recoveryNotice}
          {selected && (viewStage === 'REQUEST' || viewStage === 'COMPLETED') && <Card className="border-0 shadow-none"><CardContent className="space-y-3 p-0">

            {!selected.requestDetails && <p className="text-sm text-muted-foreground">Detail Request lama belum tercatat. Tidak disimpulkan dari BOM.</p>}
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); saveRequestDetails(); }}>
              <SamplingRequestDetailsForm key={selected.id} value={editDetails} disabled={locked || loading || !canWrite || selected.stage !== 'REQUEST'} showFieldErrors={saveTouched} onChange={value => {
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
      return execute(persistedProgress(selected, input) ?? { kind: 'saveProgressDraft', input, actionKey: input.actionKey, send: () => sampling.saveProgressDraft(input) });
    }} onSaveWaitingBundle={({ proofPola, polaMaster, lines, materialSource, decision, note }) => {
      if (viewStage !== selected.stage || selected.stage !== 'WAITING_CONFIRMATION' || !canWrite || deleteHeld.current || held.current || !selected.activeAttemptId) return;
      const active = selected.attempts.find(attempt => attempt.id === selected.activeAttemptId);
      if (!active || active.decision || (lines && !materialSource)) return;
      const input: sampling.WaitingBundleInput = {
        actionKey: uuid(), requestId: selected.id, expectedRevision: selected.revision, attemptId: active.id,
        proofPola, polaMaster,
        draft: lines && materialSource ? { materialSource, expectedBomRevision: active.bomRevisions.at(-1)?.revision ?? 0,
          lines: lines.map(line => ({ ...line, category: line.category ?? '' })) } : null,
        verdict: decision ? { decision, audit: { note, clientReportedDate: null, evidenceRef: null } } : null,
      };
      return execute({ kind: 'saveWaitingBundle', input, actionKey: input.actionKey, send: () => sampling.saveWaitingBundle(input) });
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
            <div className="kanban-phone-only">{deleteAction}</div>
            </div>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={deleteOpen} onOpenChange={value => { if (!held.current && !deleteHeld.current && !running.current && !reading.current) setDeleteOpen(value); }}><DialogContent data-sampling-confirm><DialogHeader><DialogTitle>Hapus Sampling permanen?</DialogTitle><DialogDescription>Seluruh request, attempt dan BOM akan dihapus permanen. Sampling yang sudah ditagihkan atau dipakai produksi tidak dapat dihapus. Ketik {selected?.sampleCode} untuk mengonfirmasi.</DialogDescription></DialogHeader>
      <Label htmlFor="sampling-delete-code">Kode sample</Label><Input id="sampling-delete-code" value={deleteCode} disabled={deleteOperation !== null || pending} onChange={event => setDeleteCode(event.target.value)} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {deleteOperation ? <><p>Penghapusan belum terverifikasi. Jangan tinggalkan halaman. Action key: {deleteOperation.actionKey}</p><Button variant="destructive" disabled={pending || !canIssue} onClick={() => { if (deleteHeld.current) void sendDelete(deleteHeld.current); }}>Periksa / ulangi penghapusan yang sama</Button></> : <Button variant="destructive" disabled={!canIssue || locked || loading || !selected || deleteCode !== selected.sampleCode} onClick={submitDelete}>Hapus permanen</Button>}
    </DialogContent></Dialog>
    <Dialog open={createOpen} onOpenChange={closeCreate}>
      <DialogContent data-sampling-create className={createOverlayClass} showCloseButton={false} aria-describedby={undefined}>
        <div data-sampling-create-layout className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-[minmax(0,25fr)_minmax(0,32fr)_minmax(0,43fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
          <aside aria-label="Identitas Sampling baru" className="flex min-h-[330px] min-w-0 flex-col gap-3 overflow-y-auto rounded-2xl border bg-background p-3 lg:min-h-0">
            <Label htmlFor="sampling-product">Nama produk *</Label>
            <Input id="sampling-product" form="sampling-create" className="h-10 rounded-xl" disabled={createDisabled} aria-invalid={createTouched && !product.trim() || undefined} value={product} onChange={event => {
              if (createDisabled || held.current || deleteHeld.current || running.current || reading.current) return;
              if (designId) setDesignId('');
              setCreateTouched(true); setProduct(event.target.value);
            }} />
            <Select value={designId} disabled={createDisabled || !clientId || (!designs.length && !manualDesigns.length)} onValueChange={id => chooseDesign(id)}>
              <SelectTrigger aria-label="Desain sebelumnya" className="h-10 rounded-xl"><SelectValue placeholder="Pilih desain sebelumnya" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="new">Desain baru</SelectItem>
                {manualDesigns.map(item => <SelectItem key={item.id} value={String(item.id)}>{item.product} · {item.sampleCode} · Register</SelectItem>)}
                {designs.map(item => <SelectItem key={item.id} value={item.id}>{item.product} · {item.sampleCode}</SelectItem>)}
              </SelectContent>
            </Select>
            {registerError && <p role="status" className="text-sm text-destructive">{registerError}</p>}
            <Separator />
            <div data-sampling-photo className="relative flex min-h-36 flex-1 items-center justify-center overflow-hidden rounded-xl border bg-muted/50">
              <SamplingDesignImage design={preview.register} alt={product} className="absolute inset-0 h-full w-full object-contain">
                {legacyPhoto ? <img src={legacyPhoto} alt={product} className="absolute inset-0 h-full w-full object-contain" /> : <ImageOff className="size-5 text-muted-foreground" aria-label="Foto desain belum tersedia" />}
              </SamplingDesignImage>
            </div>
          </aside>
          <section aria-label="Review attempt sebelumnya" className={`${createPanelClass} min-h-32 max-h-80 lg:min-h-0 lg:max-h-none`}>
            <h2 className="flex shrink-0 items-center gap-2 border-b px-4 py-4 text-sm font-semibold"><History className="size-4" />Review attempt sebelumnya</h2>
            <div className="min-h-0 divide-y overflow-y-auto px-4 text-sm">
              {historyStatus && <p role="status" className="py-3">{historyStatus}</p>}
              {design && !reviews.length && <p className="py-3 text-muted-foreground">Belum ada review</p>}
              {reviews.map(attempt => attempt.decision && <article key={attempt.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><strong>Attempt {samplingAttemptNumber(attempt, design?.sampleCode, design?.attempts)}</strong><Badge variant="outline">{attempt.decision.value}</Badge></div>
                {attempt.decision.audit.clientReportedDate && <time className="block text-xs text-muted-foreground">{formatDate(attempt.decision.audit.clientReportedDate)}</time>}
                <p className="whitespace-pre-wrap break-words">{attempt.decision.audit.note}</p>
              </article>)}
            </div>
          </section>
          <section aria-label="Request Sampling baru" className={`${createPanelClass} min-h-[75dvh] lg:min-h-0`}>
            <div className="flex shrink-0 items-center justify-between border-b px-4 py-1">
              <DialogTitle className="text-base font-semibold">Request sample baru</DialogTitle>
              <Button data-sampling-close type="button" size="icon" variant="ghost" disabled={locked || loading} aria-label="Tutup" onClick={() => closeCreate(false)}><X /></Button>
            </div>
            <form id="sampling-create" className="flex min-h-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); submitCreate(); }}>
              {operation && <div className="max-h-[40%] shrink-0 overflow-y-auto px-4">{recoveryNotice}</div>}
              <div data-sampling-create-scroll className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 xl:p-5">
                {!operation && recoveryNotice}
                {clientError && <Alert variant="destructive"><AlertDescription>{clientError}</AlertDescription></Alert>}
                <SamplingRequestDetailsForm compactCreate={true} value={requestDetails} disabled={createDisabled} showFieldErrors={createTouched}
                  previewVersion={preview.version}
                  onChange={value => {
                    if (createDisabled || held.current || deleteHeld.current || running.current || reading.current) return;
                    setCreateTouched(true); setRequestDetails(value);
                  }} clientCode={clients.find(client => String(client.id) === clientId)?.kodeClient}>
                  {null}
                  <div className="space-y-2"><Label htmlFor="sampling-client">Client *</Label>
                    <Select value={clientId} disabled={createDisabled || !!clientError} onValueChange={value => {
                      if (createDisabled || held.current || deleteHeld.current || running.current || reading.current || clientId === value) return;
                      if (designId) setProduct('');
                      setCreateTouched(true); setClientId(value); void loadDesigns(value);
                    }}>
                      <SelectTrigger id="sampling-client" aria-invalid={createTouched && !clientId || undefined} aria-describedby={createTouched && createIssues.length ? 'sampling-create-issues' : undefined}><SelectValue placeholder="Pilih client" /></SelectTrigger>
                      <SelectContent>{clients.map(client => <SelectItem key={client.id} value={String(client.id)}>{client.namaClient} · {client.kodeClient}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </SamplingRequestDetailsForm>
                {createTouched && createIssues.length > 0 && samplingIssueList('sampling-create-issues', createIssues)}
              </div>
              <footer className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-2 sm:pl-[43%]">
                <Button type="button" variant="outline" className="rounded-full" disabled={locked || loading} onClick={() => closeCreate(false)}>Batal</Button>
                <Button type="submit" className="h-10 rounded-xl px-6" disabled={createDisabled || !!clientError || createIssues.length > 0}>Simpan</Button>
              </footer>
            </form>
          </section>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={cancelOpen} onOpenChange={setCancelOpen}><DialogContent data-sampling-confirm><DialogHeader><DialogTitle>Lepaskan operasi belum terverifikasi?</DialogTitle><DialogDescription>Ini tidak membatalkan transaksi server. Operasi mungkin sudah tersimpan. Catat action key, muat ulang dan periksa data sebelum mencoba tindakan baru; membuat ulang dapat menduplikasi request atau attempt.</DialogDescription></DialogHeader><Button variant="destructive" disabled={pending} onClick={releaseOperation}>Saya memahami; lepaskan tanpa membatalkan server</Button></DialogContent></Dialog>
  </main>;
}