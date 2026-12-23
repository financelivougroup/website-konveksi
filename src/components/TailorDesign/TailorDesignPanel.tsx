import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn, randomUuid } from '@/lib/utils';
import { productPhotoUrl } from '@/services/productPhotos';
import { samplingMediaUrl } from '@/services/samplingMedia';
import {
  listTailorDesignPhotos,
  listTailorDesigns,
  reviewTailorDesign,
  submitTailorDesign,
} from '@/services/tailorDesign';
import {
  displayName,
  filterRecords,
  formatDate,
  initials,
  isIsoDate,
  latestFor,
  sortRecords,
  statusCounts,
  statusLabel,
  todayIso,
  type TailorDesignBundle,
  type TailorDesignRecord,
  type TailorDesignStatus,
} from './model';
import { appendPhotos } from './photos';

export interface TailorDesignPanelProps {
  canManage: boolean;
  onChange: () => void;
  onPlan: (tailor: string, designKey: string) => void;
}

type StatusFilter = 'all' | TailorDesignStatus;

interface RegisterDraft {
  tailorId: string;
  designKey: string;
  testDate: string;
  qty: string;
  note: string;
  photos: string[];
  retest: boolean;
}

interface ZoomState {
  urls: string[];
  index: number;
}

const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'pending', label: 'Menunggu ACC' },
  { value: 'approved', label: 'Lolos' },
  { value: 'rejected', label: 'Tidak lolos' },
];

const PROFILE_STATUSES: TailorDesignStatus[] = ['approved', 'pending', 'rejected'];

const STATUS_TONE: Record<TailorDesignStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 hover:bg-amber-50',
  approved: 'bg-emerald-50 text-emerald-700 hover:bg-emerald-50',
  rejected: 'bg-rose-50 text-rose-700 hover:bg-rose-50',
};

function designPhotoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return samplingMediaUrl(path) ?? productPhotoUrl(path);
}

function stepZoom(current: ZoomState | null, delta: number): ZoomState | null {
  if (!current || !current.urls.length) return current;
  const index = (current.index + delta + current.urls.length) % current.urls.length;
  return { ...current, index };
}

function StatusBadge({
  status,
  label,
  className,
  asSpan = false,
}: {
  status: TailorDesignStatus;
  label?: string;
  className?: string;
  asSpan?: boolean;
}) {
  const classes = cn(
    'inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full border-transparent px-2.5 py-1 text-[11px] font-semibold',
    STATUS_TONE[status],
    className,
  );
  const content = (
    <>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {label ?? statusLabel(status)}
    </>
  );
  if (asSpan) return <span className={classes}>{content}</span>;
  return (
    <Badge variant="secondary" className={classes}>
      {content}
    </Badge>
  );
}

/**
 * Design thumbnail with an initials fallback for missing or broken media.
 * The fallback is revealed from the image error event so the component
 * stays hook-free and safe inside list and gallery buttons.
 */
function DesignThumb({
  src,
  label,
  className,
  contain = false,
}: {
  src: string | null;
  label: string;
  className?: string;
  contain?: boolean;
}) {
  const fallback = initials(label);
  if (!src) {
    return (
      <span
        role="img"
        aria-label={label}
        className={cn(
          'flex items-center justify-center bg-muted text-[11px] font-semibold text-muted-foreground',
          className,
        )}
      >
        {fallback}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-muted text-[11px] font-semibold text-muted-foreground',
        className,
      )}
    >
      <img
        src={src}
        alt={label}
        className={cn('absolute inset-0 h-full w-full', contain ? 'object-contain' : 'object-cover')}
        onError={(event) => {
          const image = event.currentTarget;
          image.style.display = 'none';
          const fallbackNode = image.nextElementSibling;
          if (fallbackNode instanceof HTMLElement) fallbackNode.hidden = false;
        }}
      />
      <span hidden aria-hidden="true">
        {fallback}
      </span>
    </span>
  );
}

export function TailorDesignPanel({ canManage, onChange, onPlan }: TailorDesignPanelProps) {
  const [bundle, setBundle] = useState<TailorDesignBundle | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [tailorFilter, setTailorFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [profileTailorId, setProfileTailorId] = useState<number | null>(null);
  const [registerDraft, setRegisterDraft] = useState<RegisterDraft | null>(null);
  const [formError, setFormError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<{ id: string; message: string } | null>(null);
  const [feedbackDraft, setFeedbackDraft] = useState<{ id: string; text: string }>({ id: '', text: '' });
  const [loadedPhotos, setLoadedPhotos] = useState<Record<string, string[]>>({});
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({});
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<number | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async (preferId?: string) => {
    try {
      const next = await listTailorDesigns();
      setBundle(next);
      setLoadError('');
      setSelectedId((previous) => {
        const wanted = preferId ?? previous;
        if (wanted && next.records.some((record) => record.id === wanted)) return wanted;
        return next.records[0]?.id ?? '';
      });
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Register Design tidak dapat dimuat.');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(
    () => () => {
      if (noticeTimer.current != null && typeof window !== 'undefined') {
        window.clearTimeout(noticeTimer.current);
      }
    },
    [],
  );

  const notify = useCallback((message: string) => {
    setNotice(message);
    if (typeof window === 'undefined') return;
    if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2400);
  }, []);

  const records = bundle ? sortRecords(bundle.records) : [];
  const tailors = bundle?.tailors ?? [];
  const designs = bundle?.designs ?? [];
  const tailorFilterId = tailorFilter === 'all' ? null : Number(tailorFilter);
  const baseRecords = filterRecords(records, { tailorId: tailorFilterId, query });
  const counts = statusCounts(baseRecords);
  const filtered =
    statusFilter === 'all'
      ? baseRecords
      : baseRecords.filter((record) => record.status === statusFilter);
  const selected = filtered.find((record) => record.id === selectedId) ?? filtered[0] ?? null;
  const selectedPhotoId = selected?.id ?? '';
  const selectedPhotoCount = selected?.photoCount ?? 0;
  const selectedPhotos = selected ? loadedPhotos[selected.id] : undefined;
  const selectedPhotoError = selected ? (photoErrors[selected.id] ?? '') : '';
  const photosLoading =
    Boolean(selected) && selectedPhotoCount > 0 && selectedPhotos === undefined && !selectedPhotoError;
  const photos = selectedPhotos ?? [];
  const selectedDesign = selected ? designs.find((design) => design.key === selected.designKey) : undefined;
  const isLatest = selected
    ? latestFor(records, selected.tailorId, selected.designKey)?.id === selected.id
    : false;
  const feedback = selected && feedbackDraft.id === selected.id ? feedbackDraft.text : '';
  const reviewMeta = selected
    ? [selected.reviewedAt ? formatDate(selected.reviewedAt) : '', selected.feedback]
        .filter(Boolean)
        .join(' · ')
    : '';
  const canReview = Boolean(bundle?.canReview) && canManage;
  const profileTailor =
    profileTailorId == null ? null : (tailors.find((tailor) => tailor.id === profileTailorId) ?? null);
  const profileHistory =
    profileTailorId == null ? [] : records.filter((record) => record.tailorId === profileTailorId);
  const registerDesign =
    registerDraft?.designKey ? designs.find((design) => design.key === registerDraft.designKey) : undefined;
  const registerTitle =
    registerDraft?.retest && registerDesign ? `Tes ulang · ${displayName(registerDesign)}` : 'Register Design';

  useEffect(() => {
    if (!selectedPhotoId || selectedPhotoCount < 1) return;
    let active = true;
    listTailorDesignPhotos(selectedPhotoId)
      .then((urls) => {
        if (!active) return;
        setLoadedPhotos((previous) => ({ ...previous, [selectedPhotoId]: urls }));
        setPhotoErrors((previous) => {
          if (!(selectedPhotoId in previous)) return previous;
          const next = { ...previous };
          delete next[selectedPhotoId];
          return next;
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setPhotoErrors((previous) => ({
          ...previous,
          [selectedPhotoId]:
            error instanceof Error ? error.message : 'Foto hasil jahitan tidak dapat dimuat.',
        }));
      });
    return () => {
      active = false;
    };
  }, [selectedPhotoId, selectedPhotoCount, photoAttempt]);

  const pickRecord = (id: string) => {
    setSelectedId(id);
    if (typeof window !== 'undefined' && window.innerWidth <= 810) {
      window.setTimeout(() => detailRef.current?.scrollIntoView({ block: 'start' }), 0);
    }
  };

  const openRegister = (tailorId?: number, designKey = '') => {
    const fallback = tailorFilter !== 'all' ? Number(tailorFilter) : tailors[0]?.id;
    const resolved = tailorId ?? fallback;
    if (resolved == null || !Number.isFinite(resolved)) return;
    setRegisterDraft({
      tailorId: String(resolved),
      designKey,
      testDate: todayIso(),
      qty: '3',
      note: '',
      photos: [],
      retest: Boolean(designKey),
    });
    setFormError('');
    setPhotoBusy(false);
  };

  const selectFromProfile = (record: TailorDesignRecord) => {
    setProfileTailorId(null);
    setQuery('');
    setTailorFilter('all');
    setStatusFilter('all');
    setSelectedId(record.id);
  };

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || !registerDraft) return;
    setPhotoBusy(true);
    setFormError('');
    try {
      const next = await appendPhotos(registerDraft.photos, files);
      setRegisterDraft((draft) => (draft ? { ...draft, photos: next } : draft));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Foto gagal diproses.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!registerDraft || submitting || photoBusy) return;
    const tailorId = Number(registerDraft.tailorId);
    if (!Number.isSafeInteger(tailorId) || tailorId <= 0) {
      setFormError('Pilih penjahit.');
      return;
    }
    if (!registerDraft.designKey) {
      setFormError('Pilih desain yang belum lolos.');
      return;
    }
    if (!isIsoDate(registerDraft.testDate)) {
      setFormError('Tanggal tes tidak valid.');
      return;
    }
    const qty = Number(registerDraft.qty);
    if (!Number.isSafeInteger(qty) || qty < 1) {
      setFormError('Qty tes minimal 1 pcs.');
      return;
    }
    if (registerDraft.photos.length < 2) {
      setFormError('Pilih minimal dua foto hasil tes.');
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      const id = await submitTailorDesign({
        id: randomUuid(),
        tailorId,
        designKey: registerDraft.designKey,
        testDate: registerDraft.testDate,
        qty,
        note: registerDraft.note.trim(),
        photos: registerDraft.photos,
      });
      setRegisterDraft(null);
      setStatusFilter('all');
      setQuery('');
      setTailorFilter('all');
      await reload(id);
      onChange();
      notify('Tes terdaftar · Menunggu ACC');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Gagal mengirim tes.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (status: 'approved' | 'rejected') => {
    if (!selected || !canReview || reviewing) return;
    setReviewing(true);
    setReviewError(null);
    try {
      await reviewTailorDesign({ id: selected.id, status, feedback: feedback.trim() });
      setStatusFilter('all');
      await reload(selected.id);
      onChange();
      notify(status === 'approved' ? 'Lolos · Bisa masuk planning' : 'Tidak lolos · Tes ulang diperlukan');
    } catch (error) {
      setReviewError({
        id: selected.id,
        message: error instanceof Error ? error.message : 'Evaluasi gagal disimpan.',
      });
    } finally {
      setReviewing(false);
    }
  };

  const detail = selected ? (
    <div className="rounded-[14px] border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight">Detail tes jahit</h2>
        <StatusBadge status={selected.status} />
      </div>
      <div className="my-4 flex items-center gap-3.5">
        <DesignThumb
          src={designPhotoUrl(selectedDesign?.photo)}
          label={selected.product}
          className="h-[114px] w-[88px] rounded-[10px]"
        />
        <div className="min-w-0">
          <small className="block text-xs text-muted-foreground">
            {selected.brand}
            {selected.version != null ? ` · Versi ${selected.version}` : ''}
          </small>
          <h1 className="my-1 text-lg font-semibold tracking-tight">{selected.product}</h1>
          <button
            type="button"
            className="h-auto border-none bg-transparent p-0 text-[13px] underline decoration-slate-300 underline-offset-4"
            onClick={() => setProfileTailorId(selected.tailorId)}
          >
            {selected.tailor}
          </button>
        </div>
      </div>
      <div className="my-3 grid grid-cols-2 gap-3.5 border-y py-3">
        <div>
          <small className="mb-0.5 block text-xs text-muted-foreground">Tanggal tes</small>
          <b className="text-sm font-semibold">{formatDate(selected.testDate)}</b>
        </div>
        <div>
          <small className="mb-0.5 block text-xs text-muted-foreground">Qty tes</small>
          <b className="text-sm font-semibold">{selected.qty} pcs</b>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">Foto hasil jahitan</h3>
        <small className="text-xs text-muted-foreground">{selected.photoCount} foto</small>
      </div>
      {photosLoading ? <p className="my-3 text-xs text-muted-foreground">Memuat foto…</p> : null}
      {selectedPhotoError ? (
        <div className="my-3 text-xs text-red-600" role="alert">
          <p>{selectedPhotoError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1"
            onClick={() => setPhotoAttempt((value) => value + 1)}
          >
            Muat ulang foto
          </Button>
        </div>
      ) : null}
      {photos.length > 0 ? (
        <div className="my-2 grid grid-cols-3 gap-2">
          {photos.map((url, index) => (
            <button
              key={`${selected.id}-${index}`}
              type="button"
              className="relative aspect-square overflow-hidden rounded-md border-0 p-0"
              aria-label={`Foto ${index + 1}`}
              onClick={() => setZoom({ urls: photos, index })}
            >
              <DesignThumb src={url} label={`Foto ${index + 1}`} className="h-full w-full" />
              <span className="absolute bottom-1 right-1.5 rounded bg-slate-950/70 px-1.5 py-0.5 text-[10px] text-white">
                {index + 1}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {selected.note ? (
        <p className="my-2.5 [overflow-wrap:anywhere] rounded-lg bg-slate-100 p-2.5 text-[13px]">
          {selected.note}
        </p>
      ) : null}
      {selected.status === 'pending' ? (
        canReview ? (
          <>
            <Label htmlFor="td-feedback" className="mt-2 block">
              Evaluasi supervisor
            </Label>
            <Textarea
              id="td-feedback"
              className="mt-1.5 min-h-[62px]"
              placeholder="Catatan evaluasi (opsional)"
              maxLength={1000}
              value={feedback}
              onChange={(event) => setFeedbackDraft({ id: selected.id, text: event.target.value })}
            />
            <small className="mt-1 block text-xs text-muted-foreground">
              Dinilai oleh Owner/Supervisor.
            </small>
            {reviewError?.id === selected.id ? (
              <p className="mt-2 text-xs text-red-600" role="alert">
                {reviewError.message}
              </p>
            ) : null}
            <div className="mt-3.5 flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1 text-red-700"
                disabled={reviewing}
                onClick={() => void handleReview('rejected')}
              >
                Tidak lolos
              </Button>
              <Button
                type="button"
                className="flex-1 bg-emerald-700 text-white hover:bg-emerald-800"
                disabled={reviewing}
                onClick={() => void handleReview('approved')}
              >
                ✓ Lolos
              </Button>
            </div>
          </>
        ) : (
          <div className="my-2.5 rounded-lg bg-slate-100 p-2.5 text-xs text-muted-foreground">
            Menunggu evaluasi supervisor.
          </div>
        )
      ) : (
        <>
          {selected.reviewer || reviewMeta ? (
            <div className="my-2.5 rounded-lg bg-slate-100 p-2.5 text-[13px]">
              {selected.reviewer ? <b className="block">{selected.reviewer}</b> : null}
              <small className="text-xs text-muted-foreground">{reviewMeta}</small>
            </div>
          ) : null}
          <div className="mt-3.5 flex flex-wrap gap-2">
            {selected.status === 'approved' && canManage ? (
              <Button
                type="button"
                className="flex-1 bg-slate-900 text-white hover:bg-slate-800"
                onClick={() => onPlan(selected.tailor, selected.designKey)}
              >
                ＋ Buat planning
              </Button>
            ) : null}
            {selected.status === 'rejected' ? (
              isLatest ? (
                canManage ? (
                  <Button
                    type="button"
                    className="flex-1"
                    onClick={() => openRegister(selected.tailorId, selected.designKey)}
                  >
                    Daftarkan tes ulang
                  </Button>
                ) : null
              ) : (
                <small className="text-xs text-muted-foreground">Sudah ada tes lebih baru</small>
              )
            ) : null}
          </div>
        </>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Cari penjahit atau desain"
          placeholder="Cari penjahit atau desain…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-9 max-w-[275px] flex-1 sm:flex-none"
        />
        <Select value={tailorFilter} onValueChange={setTailorFilter}>
          <SelectTrigger className="h-9 w-[180px] max-w-[46%]" aria-label="Penjahit">
            <SelectValue placeholder="Semua penjahit" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua penjahit</SelectItem>
            {tailors.map((tailor) => (
              <SelectItem key={tailor.id} value={String(tailor.id)}>
                {tailor.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canManage ? (
          <Button
            type="button"
            className="ml-auto h-9 bg-slate-900 text-white hover:bg-slate-800"
            onClick={() => openRegister()}
          >
            ＋ Register Design
          </Button>
        ) : null}
      </div>

      {loadError ? (
        <div
          className="rounded-[14px] border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          <p>{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              setLoadError('');
              void reload();
            }}
          >
            Coba lagi
          </Button>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(325px,1fr)]">
        <div className="overflow-hidden rounded-[14px] border bg-card">
          <Tabs value={statusFilter} onValueChange={(value) => setStatusFilter(value as StatusFilter)}>
            <TabsList className="flex h-auto flex-wrap justify-start gap-1 rounded-none border-b bg-transparent p-3">
              {STATUS_TABS.map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="h-8 rounded-md px-2.5 text-xs data-[state=active]:bg-slate-100 data-[state=active]:text-slate-900"
                >
                  {tab.label}
                  <b className="ml-1.5 font-semibold">{counts[tab.value]}</b>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {bundle == null && !loadError ? (
            <div className="p-7 text-center text-sm text-muted-foreground">Memuat register design…</div>
          ) : null}
          {bundle != null ? (
            <>
              <div className="hidden grid-cols-[1.3fr_1fr_.9fr_17px] items-center gap-2 bg-slate-50 px-3.5 py-2 text-[11px] text-muted-foreground sm:grid">
                <span>Desain</span>
                <span>Penjahit / Tes</span>
                <span>Status</span>
                <span />
              </div>
              {filtered.length === 0 ? (
                <div className="p-7 text-center text-sm text-muted-foreground">Tidak ada hasil</div>
              ) : null}
              {filtered.map((record) => {
                const design = designs.find((item) => item.key === record.designKey);
                const active = selected?.id === record.id;
                return (
                  <div
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => pickRecord(record.id)}
                    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                      if (event.key === 'Enter' && event.target === event.currentTarget) {
                        pickRecord(record.id);
                      }
                    }}
                    className={cn(
                      'grid cursor-pointer grid-cols-[minmax(0,1.2fr)_minmax(0,.9fr)_auto_10px] items-center gap-2 border-t px-3 py-3 sm:grid-cols-[1.3fr_1fr_.9fr_17px] sm:px-3.5',
                      active && 'bg-slate-50 shadow-[inset_3px_0_#1d293c]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <DesignThumb
                        src={designPhotoUrl(design?.photo)}
                        label={record.product}
                        className="h-[52px] w-[42px] rounded-md"
                      />
                      <div className="min-w-0">
                        <b className="block truncate text-[13px] font-semibold">{record.product}</b>
                        <small className="mt-0.5 block text-xs text-muted-foreground">
                          {record.brand}
                          {record.version != null ? ` · V${record.version}` : ''}
                        </small>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="h-auto border-none bg-transparent p-0 text-[13px] underline decoration-slate-300 underline-offset-4"
                        onClick={(event) => {
                          event.stopPropagation();
                          setProfileTailorId(record.tailorId);
                        }}
                      >
                        {record.tailor}
                      </button>
                      <small className="mt-0.5 block text-xs text-muted-foreground">
                        {formatDate(record.testDate)}
                      </small>
                    </div>
                    <StatusBadge status={record.status} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-lg text-slate-400"
                      aria-label={`Detail ${record.tailor} ${displayName(record)}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        pickRecord(record.id);
                      }}
                    >
                      ›
                    </Button>
                  </div>
                );
              })}
            </>
          ) : null}
        </div>
        <div ref={detailRef}>{detail}</div>
      </div>

      <Dialog
        open={profileTailorId != null}
        onOpenChange={(open) => {
          if (!open) setProfileTailorId(null);
        }}
      >
        <DialogContent className="max-h-[92dvh] max-w-[540px] overflow-auto">
          <DialogHeader>
            <DialogTitle>
              {profileTailor ? `${profileTailor.name} · Riwayat tes` : 'Riwayat tes'}
            </DialogTitle>
            <DialogDescription className="sr-only">Riwayat tes jahit penjahit.</DialogDescription>
          </DialogHeader>
          {profileTailorId != null ? (
            <>
              <div className="mb-3.5 flex flex-wrap gap-2">
                {PROFILE_STATUSES.map((status) => (
                  <StatusBadge
                    key={status}
                    status={status}
                    label={`${profileHistory.filter((record) => record.status === status).length} ${statusLabel(status)}`}
                  />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {profileHistory.map((record) => {
                  const design = designs.find((item) => item.key === record.designKey);
                  return (
                    <button
                      key={record.id}
                      type="button"
                      className="h-auto whitespace-normal rounded-lg border bg-background p-1.5 text-left text-xs hover:bg-slate-50"
                      onClick={() => selectFromProfile(record)}
                    >
                      <DesignThumb
                        src={designPhotoUrl(design?.photo)}
                        label={record.product}
                        className="aspect-[4/5] w-full rounded-md"
                      />
                      <span className="mt-1 block truncate font-medium">{displayName(record)}</span>
                      <small className="block text-[11px] text-muted-foreground">
                        {formatDate(record.testDate)}
                      </small>
                      <StatusBadge status={record.status} className="mt-1" asSpan />
                    </button>
                  );
                })}
              </div>
              {profileHistory.length === 0 ? (
                <div className="p-7 text-center text-sm text-muted-foreground">
                  Belum ada riwayat tes
                </div>
              ) : null}
              {canManage ? (
                <div className="mt-3.5 flex gap-2">
                  <Button
                    type="button"
                    className="flex-1 bg-slate-900 text-white hover:bg-slate-800"
                    onClick={() => {
                      const tailorId = profileTailorId;
                      setProfileTailorId(null);
                      if (tailorId != null) openRegister(tailorId);
                    }}
                  >
                    ＋ Register Design
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={registerDraft != null}
        onOpenChange={(open) => {
          if (!open && !submitting) setRegisterDraft(null);
        }}
      >
        <DialogContent className="max-h-[92dvh] max-w-[540px] overflow-auto">
          <DialogHeader>
            <DialogTitle>{registerTitle}</DialogTitle>
            <DialogDescription className="sr-only">
              Formulir register design penjahit.
            </DialogDescription>
          </DialogHeader>
          {registerDraft ? (
            <form className="grid min-w-0 grid-cols-1 gap-3 [&>*]:min-w-0" onSubmit={(event) => void handleSubmit(event)}>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="td-tailor">Penjahit</Label>
                  <Select
                    value={registerDraft.tailorId}
                    onValueChange={(value) =>
                      setRegisterDraft((draft) =>
                        draft ? { ...draft, tailorId: value, designKey: '' } : draft,
                      )
                    }
                  >
                    <SelectTrigger id="td-tailor" className="mt-1.5 w-full" aria-label="Penjahit">
                      <SelectValue placeholder="Pilih penjahit" />
                    </SelectTrigger>
                    <SelectContent>
                      {tailors.map((tailor) => (
                        <SelectItem key={tailor.id} value={String(tailor.id)}>
                          {tailor.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="td-test-date">Tanggal tes</Label>
                  <Input
                    id="td-test-date"
                    type="date"
                    required
                    value={registerDraft.testDate}
                    max={todayIso()}
                    className="mt-1.5"
                    onChange={(event) =>
                      setRegisterDraft((draft) =>
                        draft ? { ...draft, testDate: event.target.value } : draft,
                      )
                    }
                  />
                </div>
              </div>
              <div>
                <h3 className="text-[13px] font-semibold">Pilih desain</h3>
                <div className="flex gap-2 overflow-x-auto px-0.5 py-1">
                  {designs.map((design) => {
                    const latest = latestFor(records, Number(registerDraft.tailorId), design.key);
                    const disabled = Boolean(latest) && latest?.status !== 'rejected';
                    const chosen = registerDraft.designKey === design.key;
                    return (
                      <button
                        key={design.key}
                        type="button"
                        disabled={disabled}
                        aria-pressed={chosen}
                        className={cn(
                          'h-auto w-[100px] flex-none rounded-lg border bg-background p-1 text-left text-[11px] disabled:opacity-40',
                          chosen && 'border-slate-900 shadow-[0_0_0_1px_#121b29]',
                        )}
                        onClick={() =>
                          setRegisterDraft((draft) =>
                            draft ? { ...draft, designKey: design.key } : draft,
                          )
                        }
                      >
                        <DesignThumb
                          src={designPhotoUrl(design.photo)}
                          label={design.product}
                          className="mb-1 h-[103px] w-full rounded-[5px]"
                        />
                        <span className="block truncate font-medium">{design.product}</span>
                        <small className="block text-[10px] text-muted-foreground">
                          {latest
                            ? latest.status === 'rejected'
                              ? 'Tes ulang'
                              : latest.status === 'approved'
                                ? 'Lolos'
                                : 'Menunggu'
                            : design.version != null
                              ? `V${design.version}`
                              : design.brand}
                        </small>
                      </button>
                    );
                  })}
                </div>
                {designs.length === 0 ? (
                  <small className="text-xs text-muted-foreground">Belum ada desain.</small>
                ) : null}
                <small className="mt-1 block text-xs text-muted-foreground">
                  {registerDesign ? displayName(registerDesign) : ''}
                </small>
              </div>
              <div>
                <Label htmlFor="td-qty">Qty tes (pcs)</Label>
                <Input
                  id="td-qty"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={registerDraft.qty}
                  className="mt-1.5"
                  onChange={(event) =>
                    setRegisterDraft((draft) =>
                      draft ? { ...draft, qty: event.target.value } : draft,
                    )
                  }
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold">Foto hasil jahitan</h3>
                  <small className="text-xs text-muted-foreground">Min. 2 · Maks. 6 · JPG ≤350 KB</small>
                </div>
                <div className="my-2 grid grid-cols-3 gap-2">
                  {registerDraft.photos.map((url, index) => (
                    <button
                      key={`${index}-${url.slice(-16)}`}
                      type="button"
                      className="relative aspect-square overflow-hidden rounded-md border-0 p-0"
                      aria-label={`Hapus foto ${index + 1}`}
                      onClick={() =>
                        setRegisterDraft((draft) =>
                          draft
                            ? { ...draft, photos: draft.photos.filter((_, position) => position !== index) }
                            : draft,
                        )
                      }
                    >
                      <DesignThumb src={url} label={`Bukti ${index + 1}`} className="h-full w-full" />
                      <span className="absolute bottom-1 right-1.5 rounded bg-slate-950/70 px-1.5 py-0.5 text-[10px] text-white">
                        × Hapus
                      </span>
                    </button>
                  ))}
                </div>
                <Label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs">
                  ＋ Pilih foto dari perangkat
                  <Input
                    type="file"
                    multiple
                    accept="image/*"
                    className="sr-only"
                    onChange={(event) => void handleFiles(event)}
                  />
                </Label>
                {photoBusy ? (
                  <small className="mt-1 block text-xs text-muted-foreground">Memproses foto…</small>
                ) : null}
              </div>
              <div>
                <Label htmlFor="td-note">Catatan tes</Label>
                <Textarea
                  id="td-note"
                  className="mt-1.5 min-h-[62px]"
                  placeholder="Opsional"
                  maxLength={1000}
                  value={registerDraft.note}
                  onChange={(event) =>
                    setRegisterDraft((draft) =>
                      draft ? { ...draft, note: event.target.value } : draft,
                    )
                  }
                />
                <small className="mt-1 block text-right text-[11px] text-muted-foreground">
                  {registerDraft.note.length}/1000
                </small>
              </div>
              {formError ? (
                <p className="text-xs text-red-600" role="alert">
                  {formError}
                </p>
              ) : null}
              <Button
                type="submit"
                className="bg-slate-900 text-white hover:bg-slate-800"
                disabled={submitting || photoBusy}
              >
                {submitting ? 'Mengirim…' : 'Kirim untuk ACC'}
              </Button>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={zoom != null}
        onOpenChange={(open) => {
          if (!open) setZoom(null);
        }}
      >
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>
              {zoom ? `Bukti ${zoom.index + 1} / ${zoom.urls.length}` : 'Bukti'}
            </DialogTitle>
            <DialogDescription className="sr-only">Foto bukti hasil jahitan.</DialogDescription>
          </DialogHeader>
          {zoom ? (
            <>
              <DesignThumb
                src={zoom.urls[zoom.index] ?? null}
                label={`Bukti ${zoom.index + 1}`}
                className="h-[52vh] w-full rounded-md"
                contain
              />
              <div className="mt-3 flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setZoom((current) => stepZoom(current, -1))}
                >
                  ‹ Sebelumnya
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setZoom((current) => stepZoom(current, 1))}
                >
                  Berikutnya ›
                </Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {notice ? (
        <div
          className="fixed bottom-4 left-1/2 z-50 w-max max-w-[92%] -translate-x-1/2 rounded-lg bg-slate-900 px-3.5 py-2.5 text-xs text-white shadow-lg"
          role="status"
        >
          {notice}
        </div>
      ) : null}
    </div>
  );
}
