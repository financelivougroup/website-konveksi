import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { KanbanPagination } from '@/components/KanbanPagination';
import { approvalStages, approvalTotal, stageNames, type ActiveStage } from '@/lib/expenseApproval';
import type { Profile } from '@/lib/auth';
import { formatCurrency } from '@/lib/utils';
import { type ExpenseApproval } from '@/services/expenseApprovals';
import { ApprovalDetail } from './ApprovalDetail';

const dots = { REVIEW: 'bg-orange-500', PAYMENT: 'bg-violet-500', RECEIVE: 'bg-teal-500', FINANCE: 'bg-green-500' };
function Lane({stage, rows, open}: { stage: ActiveStage; rows: ExpenseApproval[]; open: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const start = (Math.min(page, Math.max(1, Math.ceil(rows.length / 10))) - 1) * 10;
  return <section className="min-w-0 space-y-3 rounded-xl border bg-muted/40 p-3">
    <h2 className="flex items-center gap-2 text-[13px] font-semibold"><span className={`size-2 shrink-0 rounded-full ${dots[stage]}`} />
      {stageNames[stage]}<Badge variant="secondary" className="ml-auto">{rows.length}</Badge></h2>
    {!rows.length && <p className="py-3 text-center text-xs text-muted-foreground">Tidak ada kartu.</p>}
    {rows.slice(start,start + 10).map(({ id, payload: p, invoiceName, createdBy }) =>
      <Button key={id} variant="outline" onClick={() => open(id)} className="grid h-auto w-full min-w-0 grid-cols-1 justify-items-start gap-2 rounded-xl bg-card p-3 text-left text-[13px] font-normal shadow-sm">
        <span className="w-full truncate font-semibold">{p.nama_barang || p.item_name}</span>
        <span className="w-full truncate text-xs text-muted-foreground">{[p.vendor_name,p.main_category_name,p.sub_category_name].filter(Boolean).join(' · ')}</span>
        <Progress className="h-1 bg-muted" aria-label={stageNames[stage]} value={(approvalStages.indexOf(stage) + 1) * 25} />
        <Badge variant="outline" className={invoiceName ? 'text-xs font-normal' : 'border-red-200 text-xs font-normal text-red-600'}>
          {invoiceName ? 'Invoice terlampir' : 'Invoice belum dilampirkan'}</Badge>
        <span className="flex w-full min-w-0 items-center justify-between gap-2"><strong className="tabular-nums">{formatCurrency(approvalTotal(p))}</strong>
          <span className="truncate text-xs text-muted-foreground">{createdBy}</span></span>
      </Button>)}
    <KanbanPagination lane={stageNames[stage]} page={page} total={rows.length} onPageChange={setPage} />
  </section>;
}

export function ExpenseApprovals({profile, rows, kanban, selected, onSelect, onPosted, onChanged}: {
  profile: Profile; rows: ExpenseApproval[]; kanban: boolean; selected: string | null;
  onSelect: (id: string | null) => void; onPosted: () => void; onChanged: () => void;
}) {
  const current = rows.find(row => row.id === selected);
  return <>
    {kanban && <div className="min-h-0 flex-1 overflow-auto px-4 py-3 sm:px-6">
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {approvalStages.map(stage => <Lane key={stage} stage={stage} rows={rows.filter(row => row.stage === stage)} open={onSelect} />)}
      </div>
    </div>}
    {current && <ApprovalDetail key={`${current.id}-${current.stage}`} row={current} profile={profile} onClose={() => onSelect(null)}
      onSaved={posted => { onSelect(null); if (posted) onPosted(); else onChanged(); }} />}
  </>;
}
