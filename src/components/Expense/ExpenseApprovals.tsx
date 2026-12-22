import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { KanbanPagination } from '@/components/KanbanPagination';
import { approvalStages, approvalTotal, stageNames, type ActiveStage } from '@/lib/expenseApproval';
import type { Profile } from '@/lib/auth';
import { formatCurrency } from '@/lib/utils';
import { type ExpenseApproval } from '@/services/expenseApprovals';
import type { RequestFormData } from './ExpenseRequestDialog';
import { ApprovalDetail } from './ApprovalDetail';

const dots = { REVISION: 'bg-amber-500', REVIEW: 'bg-orange-500', PAYMENT: 'bg-violet-500', RECEIVE: 'bg-teal-500', FINANCE: 'bg-green-500' };
function initials(name: string | undefined) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function formatRequestDate(value: string | undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}
function Lane({stage, rows, open}: { stage: ActiveStage; rows: ExpenseApproval[]; open: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const start = (Math.min(page, Math.max(1, Math.ceil(rows.length / 10))) - 1) * 10;
  return <section className="min-w-0 space-y-3 rounded-xl border bg-muted/40 p-3">
    <h2 className="flex items-center gap-2 text-[13px] font-semibold"><span className={`size-2 shrink-0 rounded-full ${dots[stage]}`} />
      {stageNames[stage]}<Badge variant="secondary" className="ml-auto">{rows.length}</Badge></h2>
    {!rows.length && <p className="py-3 text-center text-xs text-muted-foreground">Tidak ada kartu.</p>}
    {rows.slice(start,start + 10).map(row => {
      const { id, payload: p, invoiceName, createdBy, requestNo, createdAt } = row;
      const requestDate = formatRequestDate(p.entry_date || createdAt);
      return <Button key={id} variant="outline" onClick={() => open(id)} className="grid h-auto w-full min-w-0 grid-cols-1 justify-items-start gap-0 rounded-xl bg-card p-3 text-left text-[13px] font-normal shadow-sm">
        <span className="w-full truncate text-[13px] font-semibold tabular-nums">{requestNo ?? '—'}</span>
        <span className="mt-0.5 w-full truncate text-[14px] leading-snug text-neutral-900">{p.vendor_name || p.nama_barang}</span>
        <span className="mt-3 grid w-full min-w-0 grid-cols-2 gap-2">
          <span className="min-w-0">
            <span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Main Category</span>
            <span className="mt-0.5 block truncate text-[13px] font-semibold">{p.main_category_name || '—'}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Sub Category</span>
            <span className="mt-0.5 block truncate text-[13px] font-semibold">{p.sub_category_name || '—'}</span>
          </span>
        </span>
        <span className="mt-3 flex w-full min-w-0 items-center justify-between gap-2 border-t pt-2.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Total</span>
          <strong className="text-[13px] tabular-nums">{formatCurrency(approvalTotal(p))}</strong>
        </span>
        {invoiceName && <Badge variant="outline" className="mt-2 text-xs font-normal">Invoice terlampir</Badge>}
        <span className="mt-2.5 flex w-full min-w-0 items-center justify-between gap-2">
          <span className="truncate text-[11px] text-muted-foreground">{requestDate}</span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-medium text-muted-foreground">{initials(createdBy)}</span>
            <span className="truncate text-[11px] text-muted-foreground">{createdBy}</span>
          </span>
        </span>
      </Button>;
    })}
    <KanbanPagination lane={stageNames[stage]} page={page} total={rows.length} onPageChange={setPage} />
  </section>;
}

export function ExpenseApprovals({profile, canEdit, form, rows, kanban, selected, onSelect, onPosted, onChanged}: {
  profile: Profile; form: RequestFormData; canEdit: boolean; rows: ExpenseApproval[]; kanban: boolean; selected: string | null;
  onSelect: (id: string | null) => void; onPosted: () => void; onChanged: () => void;
}) {
  const current = rows.find(row => row.id === selected);
  const stages = approvalStages.filter(stage => stage !== 'REVISION' || rows.some(row => row.stage === stage));
  return <>
    {kanban && <div className="min-h-0 flex-1 overflow-auto px-4 pb-3 pt-5 sm:px-6">
      <div className={`grid items-start gap-3 sm:grid-cols-2 ${stages.length === 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4'}`}>
        {stages.map(stage => <Lane key={stage} stage={stage} rows={rows.filter(row => row.stage === stage)} open={onSelect} />)}
      </div>
    </div>}
    {current && <ApprovalDetail key={`${current.id}-${current.stage}-${current.revision}`} form={form} row={current} profile={profile} canEdit={canEdit} onClose={() => onSelect(null)}
      onSaved={posted => { onSelect(null); if (posted) onPosted(); else onChanged(); }} />}
  </>;
}