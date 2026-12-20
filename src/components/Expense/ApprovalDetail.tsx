import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { acceptedFiles, approvalTotal, canAdvance, canReject, stageNames } from '@/lib/expenseApproval';
import { computeTotal } from '@/lib/expenseTotals';
import { formatCurrency } from '@/lib/utils';
import type { Profile } from '@/lib/auth';
import { canReviseRequest } from '@/lib/expenseList';
import { ExpenseRequestDialog, type RequestFormData } from './ExpenseRequestDialog';
import { downloadEvidence, sendBackApproval, stepApproval, type ExpenseApproval } from '@/services/expenseApprovals';

const actions = { REVIEW: 'Approve', PAYMENT: 'Konfirmasi pembayaran', RECEIVE: 'Konfirmasi penerimaan', FINANCE: 'Validasi & catat Expense' };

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
  const details = [
    ['Tahap', stageNames[stage]], ['Pengaju', row.createdBy], ['Date', p.entry_date], ['Type', row.transactionType],
    [p.staff_id ? 'Karyawan' : 'Vendor', p.vendor_name], ['PIC', p.pic], ['Kategori', p.category_path],
    ...(p.invoice_number ? [['No. Invoice', p.invoice_number]] : []),
    ['Payment type', row.paymentType], ['Flow Transaction', p.flow_transaction],
    ...(!row.receiptOnly ? [['Notes', p.note]] : []),
    ['Jumlah × Harga/Item', `${p.quantity} × ${formatCurrency(p.unit_price)}`], ['Total', formatCurrency(computeTotal(p.quantity, p.unit_price))],
    ['Ongkir + Admin', formatCurrency(p.shipping_admin)], ['Discount/Cashback', formatCurrency(p.discount_cashback)],
    ['Total Payment', formatCurrency(approvalTotal(p))],
  ];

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
    <DialogContent aria-describedby={undefined} className="max-h-[92dvh] overflow-y-auto p-5 sm:max-w-[550px]">
      <DialogHeader><DialogTitle className="break-words pr-6 text-base">{p.nama_barang || p.item_name}</DialogTitle></DialogHeader>
      <dl className="grid grid-cols-2 gap-2 text-[13px] tabular-nums">
        {details.map(([label,value]) => <div key={label} className="min-w-0 break-words"><dt className="text-xs text-muted-foreground">{label}</dt><dd>{value || '—'}</dd></div>)}
      </dl>
      {!row.receiptOnly && !!row.history?.length && <div className="space-y-1 break-words text-xs">
        <strong>Riwayat</strong>
        {row.history.map(({ at, from, to, actor, reason, changed }, index) => <p key={`${at}-${index}`}>
          {new Date(at).toLocaleString('id-ID')} · {actor} · {from} → {to}
          {reason && ` · ${reason}`}{!!changed?.length && ` · ${changed.join(', ')}`}
        </p>)}
      </div>}
      {row.reason && <p className="break-words text-sm text-destructive">{stage === 'REVISION' ? 'Catatan revisi' : 'Alasan penolakan'}: {row.reason}</p>}
      {(['invoice','payment'] as const).map(kind => {
        const name = kind === 'invoice' ? row.invoiceName : row.paymentName;
        return name && <Button key={kind} variant="outline" className="min-w-0 justify-start" disabled={pending} onClick={() => void act(kind)}>
          <Download /><span className="truncate">{kind === 'invoice' ? 'Invoice' : 'Bukti pembayaran'} · {name}</span></Button>;
      })}
      {decision && <div className="space-y-1"><Label htmlFor="reject-reason">{decision === 'return' ? 'Catatan revisi (wajib)' : 'Alasan penolakan'}</Label>
        <Textarea required maxLength={2000} id="reject-reason" value={reason} onChange={e => setReason(e.target.value)} disabled={pending} /></div>}
      {advance && upload && <div hidden={!!decision} className="min-w-0 space-y-1"><Label htmlFor="evidence">{upload} · maks. 3 MB</Label>
        <Input id="evidence" type="file" accept={acceptedFiles.join(',')} disabled={pending} onChange={e => setFile(e.target.files?.[0] ?? null)} /></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {(reject || advance || revise || sendBack) && <DialogFooter className="gap-2 sm:flex-wrap">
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
    </DialogContent>
  </Dialog>;
}
