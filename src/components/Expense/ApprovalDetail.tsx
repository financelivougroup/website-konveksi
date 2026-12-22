import { useRef, useState, type ReactNode } from 'react';
import { Check, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { acceptedFiles, approvalTotal, canAdvance, canReject, stageNames } from '@/lib/expenseApproval';
import { computeTotal } from '@/lib/expenseTotals';
import { cn, formatCurrency } from '@/lib/utils';
import type { Profile } from '@/lib/auth';
import { canReviseRequest } from '@/lib/expenseList';
import { ExpenseRequestDialog, type RequestFormData } from './ExpenseRequestDialog';
import { downloadEvidence, sendBackApproval, stepApproval, type ExpenseApproval } from '@/services/expenseApprovals';

const actions = { REVIEW: 'Approve', PAYMENT: 'Konfirmasi pembayaran', RECEIVE: 'Konfirmasi penerimaan', FINANCE: 'Validasi & catat Expense' };

// Stepper mengikuti alur persetujuan (tanpa tahap REVISION/REJECTED sebagai
// langkah): Review Approval → Awaiting Payment → Receive Confirmation →
// Finance Validate. POSTED berarti semua langkah selesai.
const FLOW_STEPS = [
  { stage: 'REVIEW', label: 'Review Approval' },
  { stage: 'PAYMENT', label: 'Awaiting Payment' },
  { stage: 'RECEIVE', label: 'Receive Confirmation' },
  { stage: 'FINANCE', label: 'Finance Validate' },
] as const;

function field(label: string, value: ReactNode, options?: { wide?: boolean; strong?: boolean }) {
  return (
    <div className={cn('min-w-0', options?.wide && 'sm:col-span-2')}>
      <dt className="mb-1.5 text-[12px] font-semibold leading-none text-neutral-900">{label}</dt>
      <dd className={cn(
        'flex min-h-[40px] w-full items-center rounded-[10px] border border-neutral-200 bg-white px-3 py-2 text-[13px] break-words text-neutral-900',
        options?.strong ? 'font-semibold tabular-nums' : 'font-normal',
      )}>
        {value === '' || value === null || value === undefined ? '—' : value}
      </dd>
    </div>
  );
}

export function ApprovalDetail({row, profile, canEdit, form, onClose, onSaved}: {
  row: ExpenseApproval; form: RequestFormData; profile: Profile; canEdit: boolean; onClose: () => void; onSaved: (posted: boolean) => void;
}) {
  const { payload: p, stage } = row;
  const [decision, setDecision] = useState<'reject' | 'return' | null>(null);
  const [editing, setEditing] = useState(false);
  const revise = canEdit && canReviseRequest(row, profile);
  const sendBack = canEdit && stage === 'REVIEW' && profile.role === 'owner';
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const advance = canEdit && canAdvance(stage, profile.role, profile.id === row.creatorId);
  const reject = canEdit && canReject(stage, profile.role);
  const upload = stage === 'REVIEW' && !row.invoiceName ? 'Invoice' : stage === 'PAYMENT' && !row.paymentName ? 'Bukti pembayaran' : null;

  const requestNo = row.requestNo ?? '—';
  const counterpart = p.vendor_name || p.nama_barang || '';
  const title = counterpart ? `${requestNo} — ${counterpart}` : requestNo;
  const flowIndex = stage === 'POSTED' ? FLOW_STEPS.length : FLOW_STEPS.findIndex((step) => step.stage === stage);
  const requester = [row.createdBy, p.pic && p.pic !== row.createdBy ? p.pic : ''].filter(Boolean).join(' · ');
  const tglPo = row.createdAt
    ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(row.createdAt))
    : '';
  const subtotal = computeTotal(p.quantity, p.unit_price);
  const grandTotal = approvalTotal(p);

  async function act(kind?: 'invoice' | 'payment') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      if (kind) return await downloadEvidence(row, kind);
      if (decision) {
        if (!reason.trim()) return;
        if (decision === 'return' && sendBack) await sendBackApproval(row, reason.trim());
        else if (decision === 'reject' && reject) await stepApproval(row, reason.trim(), null);
        else return;
      } else {
        if (!advance || (upload && !file)) return;
        await stepApproval(row, null, file);
      }
      onSaved(!decision && stage === 'FINANCE');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aksi gagal.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (editing && revise) return <ExpenseRequestDialog {...form} initial={null} request={row}
    onClose={() => setEditing(false)} onSubmitted={onSaved} />;

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="max-h-[92dvh] gap-0 overflow-y-auto rounded-2xl p-0 sm:max-w-[820px]">
      <div className="px-5 pt-5 sm:px-7 sm:pt-6">
        <div className="flex flex-wrap items-center gap-y-2 pr-9" aria-label="Tahap approval">
          {FLOW_STEPS.map((step, index) => {
            const done = stage === 'POSTED' || (flowIndex >= 0 && index < flowIndex);
            const current = flowIndex === index;
            return (
              <div key={step.stage} className="flex items-center">
                <span className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold sm:h-7 sm:w-7 sm:text-[12px]',
                  done || current ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white text-neutral-400',
                )}>
                  {done ? <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" strokeWidth={2.5} aria-hidden="true" /> : index + 1}
                </span>
                <span className={cn(
                  'ml-1.5 whitespace-nowrap text-[11px] font-semibold sm:ml-2 sm:text-[12px]',
                  done || current ? 'text-neutral-900' : 'text-neutral-400',
                )}>{step.label}</span>
                {index < FLOW_STEPS.length - 1 && (
                  <span className={cn('mx-1.5 hidden h-[2px] w-3 sm:mx-2 sm:inline-block sm:w-5', done ? 'bg-neutral-900' : 'bg-neutral-200')} aria-hidden="true" />
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-4 border-b border-neutral-200" />
        <DialogHeader className="mt-4 mb-4 text-left">
          <DialogTitle className="break-words pr-4 text-[19px] leading-snug font-semibold text-neutral-950 sm:text-[21px]">{title}</DialogTitle>
          {(stage === 'REVISION' || stage === 'REJECTED') && (
            <span className="mt-1 inline-flex w-fit items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
              {stageNames[stage]}
            </span>
          )}
        </DialogHeader>
      </div>

      <div className="space-y-4 px-5 pb-5 sm:px-7 sm:pb-7">
        <dl className="grid grid-cols-1 gap-x-5 gap-y-4 rounded-2xl border border-neutral-200 bg-white p-4 sm:grid-cols-2 sm:p-5">
          {field('No. PO', requestNo)}
          {field('Tgl PO', tglPo)}
          {field('Date', p.entry_date)}
          {field('Type', row.transactionType)}
          {field('Requester / PIC', requester)}
          {field(p.staff_id ? 'Karyawan' : 'Vendor', p.vendor_name)}
          {field('Division', p.type_name)}
          {field('Payment Type', row.paymentType)}
          {field('Main Category', p.main_category_name)}
          {field('Sub Category', p.sub_category_name)}
          {field('Item', p.item_name)}
          {field('Nama Barang', p.nama_barang)}
          {field('Quantity', p.quantity != null ? String(p.quantity) : '')}
          {field('Harga per Item', formatCurrency(p.unit_price))}
          {field('Subtotal', formatCurrency(subtotal))}
          {field('Ongkir + Admin', formatCurrency(p.shipping_admin))}
          {field('Discount/Cashback', formatCurrency(p.discount_cashback))}
          {field('Grand Total', formatCurrency(grandTotal), { strong: true })}
          {field('Flow Transaction', p.flow_transaction)}
          {p.invoice_number ? field('No. Invoice', p.invoice_number) : null}
        </dl>

        <div className="space-y-2">
          <p className="text-[12px] font-semibold text-neutral-900">Attachment Invoice</p>
          {row.invoiceName ? (
            <Button variant="outline" className="h-auto min-h-[42px] w-full justify-start gap-2 rounded-[10px] px-3 py-2 text-[13px] font-normal" disabled={pending} onClick={() => void act('invoice')}>
              <Download className="h-4 w-4 shrink-0" /><span className="truncate">Invoice · {row.invoiceName}</span>
            </Button>
          ) : (
            <div className="flex min-h-[42px] items-center rounded-[10px] border border-dashed border-neutral-200 px-3 py-2 text-[13px] text-neutral-400">Belum ada lampiran invoice</div>
          )}
          {row.paymentName && (
            <>
              <p className="pt-1 text-[12px] font-semibold text-neutral-900">Bukti Pembayaran</p>
              <Button variant="outline" className="h-auto min-h-[42px] w-full justify-start gap-2 rounded-[10px] px-3 py-2 text-[13px] font-normal" disabled={pending} onClick={() => void act('payment')}>
                <Download className="h-4 w-4 shrink-0" /><span className="truncate">Bukti pembayaran · {row.paymentName}</span>
              </Button>
            </>
          )}
        </div>

        {!row.receiptOnly && !!row.history?.length && <div className="space-y-1 break-words text-xs">
          <strong>Riwayat</strong>
          {row.history.map(({ at, from, to, actor, reason, changed }, index) => <p key={`${at}-${index}`}>
            {new Date(at).toLocaleString('id-ID')} · {actor} · {from} → {to}
            {reason && ` · ${reason}`}{!!changed?.length && ` · ${changed.join(', ')}`}
          </p>)}
        </div>}
        {row.reason && <p className="break-words text-sm text-destructive">{stage === 'REVISION' ? 'Catatan revisi' : 'Alasan penolakan'}: {row.reason}</p>}
        {decision && <div className="space-y-1"><Label htmlFor="reject-reason">{decision === 'return' ? 'Catatan revisi (wajib)' : 'Alasan penolakan'}</Label>
          <Textarea required maxLength={2000} id="reject-reason" value={reason} onChange={e => setReason(e.target.value)} disabled={pending} /></div>}
        {advance && upload && <div hidden={!!decision} className="min-w-0 space-y-1"><Label htmlFor="evidence">{upload} · maks. 3 MB</Label>
          <Input id="evidence" type="file" accept={acceptedFiles.join(',')} disabled={pending} onChange={e => setFile(e.target.files?.[0] ?? null)} /></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {(reject || advance || revise || sendBack) && <DialogFooter className="gap-2 pt-1 sm:flex-wrap">
          {decision ? <>
            <Button variant="outline" disabled={pending} onClick={() => { setDecision(null); setReason(''); }}>Batal</Button>
            <Button variant={decision === 'reject' ? 'destructive' : 'default'} disabled={pending || !reason.trim()} onClick={() => void act()}>
              {decision === 'return' ? 'Konfirmasi Send Back' : 'Konfirmasi penolakan'}
            </Button>
          </> : <>
            {reject && <Button variant="outline" disabled={pending} onClick={() => setDecision('reject')}>Tolak</Button>}
            {sendBack && <Button variant="outline" disabled={pending} onClick={() => setDecision('return')}>Send Back</Button>}
            {revise && <Button variant="outline" disabled={pending} onClick={() => setEditing(true)}>Edit</Button>}
            {advance && stage !== 'POSTED' && stage !== 'REJECTED' && stage !== 'REVISION' &&
              <Button disabled={pending || (!!upload && !file)} onClick={() => void act()}>{actions[stage]}</Button>}
          </>}
        </DialogFooter>}
      </div>
    </DialogContent>
  </Dialog>;
}