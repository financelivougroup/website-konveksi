import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Search } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter } from '@/components/Table/PageFooter';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useClientPagination } from '@/hooks/useClientPagination';
import { friendlyError } from '@/lib/friendlyError';
import { notify } from '@/lib/notify';
import { TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';
import { decideControl, readApprovals, requestControl, type ApprovalRow } from '@/services/control';

const KIND_LABEL: Record<string, string> = {
  EXPENSE: 'Biaya',
  PROCUREMENT: 'Pengadaan',
  COSTING: 'Costing',
  STOCK: 'Stok',
  VARIANCE: 'Selisih',
  CORRECTION: 'Koreksi',
  CANCELLATION: 'Pembatalan',
};

const KIND_OPTIONS = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));
const INLINE_KINDS = new Set(['CORRECTION', 'CANCELLATION', 'VARIANCE']);

function formatStamp(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
}

function InlineDetail({
  row, reason, onReasonChange, pending, error, onDecide, onClose,
}: {
  row: ApprovalRow;
  reason: string;
  onReasonChange: (value: string) => void;
  pending: boolean;
  error: string;
  onDecide: (row: ApprovalRow, approve: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div id={`approval-detail-${row.id}`} data-testid={`approval-detail-${row.id}`} className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold">{KIND_LABEL[row.kind] ?? row.kind} · {row.ref}</p>
          <p className="break-words text-xs text-muted-foreground">{row.stage} · {formatStamp(row.at)} · {row.actor}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Tutup</Button>
      </div>
      <dl className="grid gap-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Alasan pengajuan</dt>
          <dd className="break-words whitespace-pre-wrap">{row.reason || '—'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Usulan perubahan (dikerjakan manual)</dt>
          <dd className="break-words whitespace-pre-wrap">{row.proposal || '—'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Status keputusan</dt>
          <dd>{row.canDecide ? 'Menunggu keputusan Anda' : 'Mode baca saja'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Referensi</dt>
          <dd className="break-all text-xs">{row.id}</dd>
        </div>
      </dl>
      {row.canDecide && (
        <div className="space-y-2">
          <Label htmlFor={`approval-reason-${row.id}`}>Alasan keputusan (wajib)</Label>
          <Textarea
            id={`approval-reason-${row.id}`}
            value={reason}
            maxLength={1000}
            disabled={pending}
            placeholder="Tuliskan dasar keputusan…"
            onChange={event => onReasonChange(event.target.value)}
          />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending || !reason.trim()} onClick={() => onDecide(row, true)}>
              {pending ? 'Memproses…' : 'Setujui'}
            </Button>
            <Button size="sm" variant="destructive" disabled={pending || !reason.trim()} onClick={() => onDecide(row, false)}>
              Tolak
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ApprovalPanel({ onOpen }: { onOpen: (item: ApprovalRow) => void }) {
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const [requestOpen, setRequestOpen] = useState(false);
  const [requestStep, setRequestStep] = useState<'form' | 'confirm'>('form');
  const [requestKind, setRequestKind] = useState('EXPENSE');
  const [requestRef, setRequestRef] = useState('');
  const [requestReason, setRequestReason] = useState('');
  const [requestProposal, setRequestProposal] = useState('');
  const [requestError, setRequestError] = useState('');

  useEffect(() => {
    let active = true;
    void readApprovals().then(
      (next: ApprovalRow[]) => {
        if (!active) return;
        setRows(next);
        setLoading(false);
      },
      (err: unknown) => {
        if (!active) return;
        setError(friendlyError(err, 'Antrean belum bisa dimuat.'));
        setLoading(false);
      },
    );
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await readApprovals();
      setRows(next);
      setError('');
      setOpenId(null);
      setDecisionReason('');
      setActionError('');
    } catch (err) {
      setError(friendlyError(err, 'Antrean belum bisa dimuat.'));
      notify.error(err, 'Antrean gagal dimuat ulang.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter(row => {
        if (kind && row.kind !== kind) return false;
        if (!q) return true;
        return [row.kind, KIND_LABEL[row.kind] ?? '', row.ref, row.stage, row.actor, row.reason, row.proposal, row.id]
          .some(value => value.toLowerCase().includes(q));
      })
      .sort((a, b) => {
        const left = Date.parse(a.at);
        const right = Date.parse(b.at);
        return (Number.isNaN(right) ? 0 : right) - (Number.isNaN(left) ? 0 : left) || a.id.localeCompare(b.id);
      });
  }, [rows, search, kind]);

  const { page, setPage, pageSize, pageRows, onPageSizeChange } = useClientPagination(visible);

  const toggleDetail = useCallback((row: ApprovalRow) => {
    setOpenId(current => (current === row.id ? null : row.id));
    setDecisionReason('');
    setActionError('');
  }, []);

  const columns = useMemo(() => [
    {
      key: 'kind', label: 'Jenis', width: '116px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <Badge variant="secondary" className="text-[11px] font-normal">{KIND_LABEL[row.kind] ?? row.kind}</Badge>;
      },
    },
    {
      key: 'ref', label: 'Referensi', width: '190px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        const inline = INLINE_KINDS.has(row.kind);
        return (
          <Button
            variant="link"
            className="h-auto max-w-full justify-start p-0 text-[12px] font-medium"
            onClick={() => (inline ? toggleDetail(row) : onOpen(row))}
          >
            <span className="truncate" title={row.ref}>{row.ref}</span>
          </Button>
        );
      },
    },
    {
      key: 'stage', label: 'Tahap', width: '116px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <Badge variant="outline" className="text-[11px] font-normal">{row.stage}</Badge>;
      },
    },
    {
      key: 'at', label: 'Waktu', width: '150px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <span className="tabular-nums whitespace-nowrap">{formatStamp(row.at)}</span>;
      },
    },
    {
      key: 'actor', label: 'Aktor', width: '130px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <span className="block truncate" title={row.actor}>{row.actor}</span>;
      },
    },
    {
      key: 'reason', label: 'Alasan', width: '240px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <span className="block truncate" title={row.reason}>{row.reason || '—'}</span>;
      },
    },
    {
      key: 'proposal', label: 'Usulan perubahan', width: '270px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        return <span className="block truncate" title={row.proposal}>{row.proposal || '—'}</span>;
      },
    },
    {
      key: 'action', label: 'Aksi', width: '130px',
      render: (record: Record<string, unknown>) => {
        const row = record.__row as ApprovalRow;
        if (!INLINE_KINDS.has(row.kind)) {
          return (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => onOpen(row)}>
              Buka alur
            </Button>
          );
        }
        const expanded = openId === row.id;
        return (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            aria-expanded={expanded}
            aria-controls={`approval-detail-${row.id}`}
            onClick={() => toggleDetail(row)}
          >
            {expanded ? 'Tutup' : 'Detail'}
          </Button>
        );
      },
    },
  ], [openId, onOpen, toggleDetail]);

  const data = pageRows.map(row => ({
    id: row.id,
    kind: row.kind,
    ref: row.ref,
    stage: row.stage,
    at: row.at,
    actor: row.actor,
    reason: row.reason,
    proposal: row.proposal,
    __row: row,
  }));

  const readyToRequest = requestKind !== '' && requestRef.trim() !== '' && requestReason.trim() !== '' && requestProposal.trim() !== '';

  function changeSearch(value: string) {
    setSearch(value);
    setPage(1);
    setOpenId(null);
  }

  function changeKind(value: string) {
    setKind(value);
    setPage(1);
    setOpenId(null);
  }

  function openRequest() {
    setRequestKind('EXPENSE');
    setRequestRef('');
    setRequestReason('');
    setRequestProposal('');
    setRequestStep('form');
    setRequestError('');
    setRequestOpen(true);
  }

  function closeRequest() {
    if (pending) return;
    setRequestOpen(false);
    setRequestStep('form');
    setRequestError('');
  }

  async function decide(row: ApprovalRow, approve: boolean) {
    if (!row.canDecide || !decisionReason.trim() || busy.current) return;
    busy.current = true;
    setPending(true);
    setActionError('');
    try {
      await decideControl(row.id, approve, decisionReason.trim());
      notify.success(`${approve ? 'Disetujui' : 'Ditolak'}: ${row.ref}.`);
      await refresh();
    } catch (err) {
      setActionError(friendlyError(err, 'Keputusan gagal disimpan.'));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function submitRequest() {
    if (pending || !readyToRequest || busy.current) return;
    busy.current = true;
    setPending(true);
    setRequestError('');
    try {
      await requestControl(requestKind, requestRef.trim(), requestReason.trim(), requestProposal.trim());
      setRequestOpen(false);
      setRequestStep('form');
      setRequestKind('EXPENSE');
      setRequestRef('');
      setRequestReason('');
      setRequestProposal('');
      notify.success(`Permintaan ${KIND_LABEL[requestKind] ?? requestKind} untuk ${requestRef.trim()} dikirim.`);
      await refresh();
    } catch (err) {
      setRequestError(friendlyError(err, 'Permintaan gagal dikirim.'));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
      <PageHeader title="Approval Center">
          <Button variant="outline" size="icon" className="size-8 shadow-none" aria-label="Muat ulang antrean" title="Muat ulang" disabled={refreshing} onClick={() => void refresh()}>
            <RefreshCw className={refreshing ? 'animate-spin' : ''} />
          </Button>
          <Button size="sm" onClick={openRequest}><Plus />Ajukan Permintaan</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full md:w-80">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="approval-search"
            type="search"
            aria-label="Cari permintaan"
            value={search}
            placeholder="Cari referensi, aktor, atau alasan"
            className="h-8 pl-8 pr-3 text-[12px]"
            onChange={event => changeSearch(event.target.value)}
          />
        </div>
        <AppSelect
          bare
          id="approval-kind-filter"
          value={kind}
          onValueChange={changeKind}
          placeholder="Semua jenis"
          triggerClassName="h-8 w-[170px] text-[12px] text-foreground"
          options={KIND_OPTIONS}
        />
      </div>

      {loading ? (
        <TableSkeleton columns={8} />
      ) : error && rows.length === 0 ? (
        <LoadError error={error} onRetry={() => void refresh()} />
      ) : (
        <>
          <div className={TABLE_TEMPLATE_WRAPPER}>
            <DataTable
              variant="plain"
              fillTemplate
              fillHeight
              rowHeight="relaxed"
              hexPalette
              bodyTextClass="text-[12px] font-normal text-neutral-950 dark:text-foreground"
              surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
              headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
              truncateCells
              columnsResizable={false}
              columns={columns}
              data={data as unknown as Record<string, unknown>[]}
              isRowExpanded={record => String(record.id) === openId}
              expandedRow={record => {
                const row = record.__row as ApprovalRow | undefined;
                if (!row || !INLINE_KINDS.has(row.kind)) return null;
                return (
                  <InlineDetail
                    row={row}
                    reason={decisionReason}
                    onReasonChange={setDecisionReason}
                    pending={pending}
                    error={actionError}
                    onDecide={decide}
                    onClose={() => toggleDetail(row)}
                  />
                );
              }}
              emptyMessage={rows.length === 0 ? 'Belum ada permintaan' : 'Tidak ada yang cocok'}
            />
          </div>
          <PageFooter
            total={visible.length}
            loaded={pageRows.length}
            unit="permintaan"
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={onPageSizeChange}
          />
        </>
      )}

      {requestOpen && (
        <Dialog open onOpenChange={open => { if (!open) closeRequest(); }}>
          <DialogContent aria-describedby={undefined} className="max-h-[92dvh] overflow-y-auto p-5 sm:max-w-[560px]">
            <DialogHeader>
              <DialogTitle className="pr-6">
                {requestStep === 'confirm' ? 'Konfirmasi Permintaan Kontrol' : 'Ajukan Permintaan Kontrol'}
              </DialogTitle>
            </DialogHeader>

            {requestStep === 'form' ? (
              <div className="space-y-3">
                <AppSelect
                  id="control-request-kind"
                  label="Jenis"
                  required
                  value={requestKind}
                  disabled={pending}
                  onValueChange={value => { setRequestKind(value); setRequestError(''); }}
                  options={KIND_OPTIONS}
                />
                <div className="space-y-1.5">
                  <Label htmlFor="control-request-ref">Referensi</Label>
                  <Input
                    id="control-request-ref"
                    value={requestRef}
                    maxLength={200}
                    disabled={pending}
                    placeholder="ID expense, nomor PO, atau kode order"
                    onChange={event => { setRequestRef(event.target.value); setRequestError(''); }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="control-request-reason">Alasan</Label>
                  <Textarea
                    id="control-request-reason"
                    value={requestReason}
                    maxLength={1000}
                    disabled={pending}
                    placeholder="Jelaskan mengapa permintaan ini diajukan"
                    onChange={event => { setRequestReason(event.target.value); setRequestError(''); }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="control-request-proposal">Usulan perubahan (dikerjakan manual)</Label>
                  <Textarea
                    id="control-request-proposal"
                    value={requestProposal}
                    maxLength={1000}
                    disabled={pending}
                    placeholder="Jelaskan perubahan yang diusulkan"
                    onChange={event => { setRequestProposal(event.target.value); setRequestError(''); }}
                  />
                </div>
                {requestError && <p role="alert" className="text-sm text-destructive">{requestError}</p>}
              </div>
            ) : (
              <div className="space-y-3">
                <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Jenis</dt>
                    <dd>{KIND_LABEL[requestKind] ?? requestKind}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Referensi</dt>
                    <dd className="break-words">{requestRef.trim()}</dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Alasan</dt>
                    <dd className="break-words whitespace-pre-wrap">{requestReason.trim()}</dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Usulan perubahan</dt>
                    <dd className="break-words whitespace-pre-wrap">{requestProposal.trim()}</dd>
                  </div>
                </dl>
                {requestError && <p role="alert" className="text-sm text-destructive">{requestError}</p>}
              </div>
            )}

            <DialogFooter className="gap-2 sm:flex-wrap">
              {requestStep === 'form' ? (
                <>
                  <Button variant="outline" size="sm" disabled={pending} onClick={closeRequest}>Batal</Button>
                  <Button size="sm" disabled={!readyToRequest} onClick={() => { setRequestError(''); setRequestStep('confirm'); }}>
                    Tinjau permintaan
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" disabled={pending} onClick={() => setRequestStep('form')}>Kembali</Button>
                  <Button size="sm" disabled={pending || !readyToRequest} onClick={() => void submitRequest()}>
                    {pending ? 'Mengirim…' : 'Konfirmasi pengajuan'}
                  </Button>
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
