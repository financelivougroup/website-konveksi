import { useEffect, useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AttachmentButton, DetailRow, ExpenseSection, FormRow } from '@/components/Expense/ExpenseRows';
import { StepTrail } from '@/components/StepTrail';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { acceptedFiles, approvalTotal, canAdvance, canReject, isShopeeFlow, receivePhotoFiles, stageNames, stageTones, validateReceivePhoto } from '@/lib/expenseApproval';
import { softBadgeClass } from '@/lib/tableStyles';
import { computeTotal } from '@/lib/expenseTotals';
import { friendlyError } from '@/lib/friendlyError';
import { formatCurrency } from '@/lib/utils';
import type { Profile } from '@/lib/auth';
import { canReviseRequest } from '@/lib/expenseList';
import { ExpenseRequestDialog, type RequestFormData } from './ExpenseRequestDialog';
import { downloadEvidence, sendBackApproval, stepApproval, type ExpenseApproval } from '@/services/expenseApprovals';

const actions = { REVIEW: 'Setujui', PAYMENT: 'Konfirmasi pembayaran', RECEIVE: 'Konfirmasi penerimaan', FINANCE: 'Validasi & catat Expense' };

// Stepper mengikuti alur persetujuan (tanpa tahap REVISION/REJECTED sebagai
// langkah): Review Approval → Awaiting Payment → Receive Confirmation →
// Finance Validate. POSTED berarti semua langkah selesai. Receive Confirmation
// kini langsung POSTED (rekonsiliasi mutasi bank belum ada); Finance Validate
// hanya tersisa untuk approval legacy. SALDO SHOPEE melewati Awaiting Payment
// sehingga langkahnya disembunyikan.
const FLOW_STEPS = [
  { stage: 'REVIEW', label: 'Review Approval' },
  { stage: 'PAYMENT', label: 'Awaiting Payment' },
  { stage: 'RECEIVE', label: 'Receive Confirmation' },
  { stage: 'FINANCE', label: 'Finance Validate' },
] as const;

type ConversionPayload = {
  unit?: string | null;
  conversion_factor?: number | string | null;
  conversion_unit?: string | null;
  converted_qty?: number | string | null;
};

function dateKey(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  // Selebihnya cap waktu; harinya dibaca menurut jam pengguna, bukan UTC.
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? ''
    : new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
}

// Tanggal tersimpan tampil dd/mm/yyyy, sama seperti AppDatePicker.
function displayDate(value: string | null) {
  const key = value ? dateKey(value) : '';
  return key ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : '';
}

function formatQty(value: number) {
  return value.toLocaleString('id-ID', { maximumFractionDigits: 4 });
}

export function ApprovalDetail({row, profile, canEdit, form, onClose, onSaved}: {
  row: ExpenseApproval; form: RequestFormData; profile: Profile; canEdit: boolean; onClose: () => void; onSaved: (posted: boolean) => void;
}) {
  const { payload: p, stage } = row;
  const [decision, setDecision] = useState<'reject' | 'return' | null>(null);
  const [editing, setEditing] = useState(false);
  // Inventory tidak pernah mengubah pengajuan; mereka hanya mengisi penerimaan.
  const revise = canEdit && profile.role !== 'inventory' && canReviseRequest(row, profile);
  const sendBack = canEdit && stage === 'REVIEW' && profile.role === 'owner';
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [receiveDate, setReceiveDate] = useState(row.receiveDate ?? '');
  const [receiveFile, setReceiveFile] = useState<File | null>(null);
  const [receivePreview, setReceivePreview] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  // Pratinjau gambar memakai object URL; lepaskan saat berkas diganti atau ditutup.
  useEffect(() => () => { if (receivePreview) URL.revokeObjectURL(receivePreview); }, [receivePreview]);
  const advance = canEdit && canAdvance(stage, profile.role, profile.id === row.creatorId);
  const reject = canEdit && canReject(stage, profile.role);
  const upload = stage === 'REVIEW' && !row.invoiceName ? 'Invoice' : stage === 'PAYMENT' && !row.paymentName ? 'Bukti pembayaran' : null;
  const shopee = isShopeeFlow(p.flow_transaction);
  const receiveEditable = canEdit && stage === 'RECEIVE' && (profile.role === 'inventory' || profile.role === 'owner');
  const showReceive = stage === 'RECEIVE' || Boolean(row.receiveDate || row.receiveName);
  const receiveBlocked = stage === 'RECEIVE' && (!receiveDate || !receiveFile);
  const steps = shopee && stage !== 'PAYMENT' ? FLOW_STEPS.filter((step) => step.stage !== 'PAYMENT') : FLOW_STEPS;

  const requestNo = row.requestNo ?? '—';
  const counterpart = p.vendor_name || p.nama_barang || '';
  const title = counterpart ? `${requestNo} · ${counterpart}` : requestNo;
  const flowIndex = stage === 'POSTED' ? steps.length : steps.findIndex((step) => step.stage === stage);
  const requester = [row.createdBy, p.pic && p.pic !== row.createdBy ? p.pic : ''].filter(Boolean).join(' · ');
  const poDateKey = row.createdAt ? dateKey(row.createdAt) : '';
  const sameDate = Boolean(poDateKey) && poDateKey === dateKey(p.entry_date);
  const subtotal = computeTotal(p.quantity, p.unit_price);
  const grandTotal = approvalTotal(p);
  const materialLabel = p.material_type === 'MATERIAL' ? 'Material' : p.material_type === 'NON_MATERIAL' ? 'Non-Material' : '';
  const conversion = p as typeof p & ConversionPayload;
  const factor = conversion.conversion_factor == null ? NaN : Number(conversion.conversion_factor);
  const hasFactor = Number.isFinite(factor) && factor > 0;
  const conversionUnit = conversion.conversion_unit || conversion.unit || '';
  const convertedQty = conversion.converted_qty != null ? Number(conversion.converted_qty) : hasFactor ? Number(p.quantity) * factor : NaN;
  const conversionResult = Number.isFinite(convertedQty) ? `${formatQty(convertedQty)}${conversionUnit ? ` ${conversionUnit}` : ''}` : '';

  function chooseReceiveFile(next: File | null) {
    setError('');
    if (!next) { setReceiveFile(null); setReceivePreview(''); return; }
    try {
      validateReceivePhoto(next);
      setReceiveFile(next);
      setReceivePreview(URL.createObjectURL(next));
    } catch (err) {
      setReceiveFile(null);
      setReceivePreview('');
      setError(friendlyError(err, 'Lampiran tidak valid.'));
    }
  }

  async function act(kind?: 'invoice' | 'payment' | 'receive') {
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
        if (!advance || (upload && !file) || receiveBlocked) return;
        await stepApproval(row, null, stage === 'RECEIVE' ? receiveFile : file, stage === 'RECEIVE' ? receiveDate : null);
      }
      onSaved(!decision && (stage === 'FINANCE' || stage === 'RECEIVE'));
    } catch (err) {
      setError(friendlyError(err, 'Aksi gagal.'));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (editing && revise) return <ExpenseRequestDialog {...form} initial={null} request={row}
    onClose={() => setEditing(false)} onSubmitted={onSaved} />;

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
      <DialogHeader className="shrink-0 space-y-2 border-b px-5 pb-3 pt-4 text-left">
        <div className="flex flex-wrap items-center gap-2 pr-9">
          <DialogTitle className="min-w-0 break-words">{title}</DialogTitle>
          {(stage === 'REVISION' || stage === 'REJECTED') && <span className={softBadgeClass(stageTones[stage])}>{stageNames[stage]}</span>}
        </div>
        <StepTrail
          aria-label="Tahap approval"
          active={steps[flowIndex]?.stage ?? null}
          steps={steps.map((step, index) => ({ id: step.stage, label: step.label, state: flowIndex >= 0 && index < flowIndex ? 'done' : 'open' }))}
        />
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-4">
        {row.reason && <p className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{stage === 'REVISION' ? 'Catatan revisi' : 'Alasan penolakan'}: {row.reason}</p>}
        <ExpenseSection number="01" title="Pengajuan & penerima">
          <DetailRow label="No. PO">{requestNo}</DetailRow>
          {!sameDate && <DetailRow label="Tanggal PO">{displayDate(row.createdAt)}</DetailRow>}
          <DetailRow label="Tanggal">{displayDate(p.entry_date)}</DetailRow>
          <DetailRow label="Type">{row.transactionType}</DetailRow>
          <DetailRow label="Requester / PIC">{requester}</DetailRow>
          <DetailRow label={p.staff_id ? 'Karyawan' : 'Vendor'}>{p.vendor_name}</DetailRow>
        </ExpenseSection>

        <ExpenseSection number="02" title="Kategori & rincian barang">
          <DetailRow label="Division">{p.type_name}</DetailRow>
          <DetailRow label="Main Category">{p.main_category_name}</DetailRow>
          <DetailRow label="Sub Category">{p.sub_category_name}</DetailRow>
          <DetailRow label="Item">{p.item_name}</DetailRow>
          <DetailRow label="Nama Barang">{p.nama_barang}</DetailRow>
          {p.material_type && <DetailRow label="Jenis barang">{materialLabel}</DetailRow>}
          <DetailRow label="Quantity">{p.quantity != null ? Number(p.quantity).toLocaleString('id-ID') : ''}</DetailRow>
          {conversion.unit && <DetailRow label="Satuan">{conversion.unit}</DetailRow>}
          {hasFactor && conversion.conversion_unit && <DetailRow label="Konversi">{`1 ${conversion.unit || 'pcs'} = ${formatQty(factor)} ${conversion.conversion_unit}`}</DetailRow>}
          {conversionResult && <DetailRow label="Qty Hasil Konversi">{conversionResult}</DetailRow>}
          <DetailRow label="Harga per Item">{formatCurrency(p.unit_price)}</DetailRow>
          <DetailRow label="Subtotal">{formatCurrency(subtotal)}</DetailRow>
        </ExpenseSection>

        <ExpenseSection number="03" title="Pembayaran & invoice">
          <DetailRow label="Payment Type">{row.paymentType}</DetailRow>
          <DetailRow label="Ongkir + Admin">{formatCurrency(p.shipping_admin)}</DetailRow>
          <DetailRow label="Discount/Cashback">{formatCurrency(p.discount_cashback)}</DetailRow>
          <DetailRow label="Grand Total" strong>{formatCurrency(grandTotal)}</DetailRow>
          <DetailRow label="Flow Transaction">{p.flow_transaction}</DetailRow>
          {p.invoice_number && <DetailRow label="No. Invoice">{p.invoice_number}</DetailRow>}
          <DetailRow label="Invoice">{row.invoiceName && <AttachmentButton name={row.invoiceName} disabled={pending} onClick={() => void act('invoice')} />}</DetailRow>
          {row.paymentName && <DetailRow label="Bukti pembayaran"><AttachmentButton name={row.paymentName} disabled={pending} onClick={() => void act('payment')} /></DetailRow>}
        </ExpenseSection>

        {showReceive && <ExpenseSection number="04" title="Penerimaan Barang">
          {receiveEditable ? <>
            <FormRow htmlFor="receive-date" label="Tanggal Diterima">
              <AppDatePicker id="receive-date" value={receiveDate} onChange={setReceiveDate} disabled={pending} />
            </FormRow>
            <FormRow htmlFor="receive-proof" label="Bukti Barang">
              {row.receiveName && !receiveFile && <p className="mb-1 truncate text-[12px] text-muted-foreground">Tersimpan · {row.receiveName}</p>}
              <div className="flex min-w-0 items-center gap-2">
                {receivePreview && <img src={receivePreview} alt="Pratinjau Bukti Barang" className="size-10 shrink-0 rounded-md border object-cover" />}
                <FileField id="receive-proof" className="flex-1" file={receiveFile} onChange={chooseReceiveFile} accept={receivePhotoFiles.join(',')} disabled={pending} />
              </div>
            </FormRow>
          </> : <>
            <DetailRow label="Tanggal Diterima">{displayDate(row.receiveDate)}</DetailRow>
            <DetailRow label="Bukti Barang">{row.receiveName && <AttachmentButton name={row.receiveName} disabled={pending} onClick={() => void act('receive')} />}</DetailRow>
          </>}
        </ExpenseSection>}

        {advance && upload && !decision && <FormRow htmlFor="evidence" label={upload}>
          <FileField id="evidence" file={file} onChange={setFile} accept={acceptedFiles.join(',')} maxMb={3} disabled={pending} />
        </FormRow>}
        {decision && <div className="space-y-1.5">
          <Label htmlFor="reject-reason">{decision === 'return' ? 'Catatan revisi' : 'Alasan penolakan'}</Label>
          <Textarea required maxLength={2000} id="reject-reason" value={reason} onChange={e => setReason(e.target.value)} disabled={pending} />
        </div>}
      </div>
      {error && <p role="alert" className="shrink-0 px-5 pb-2 text-[13px] text-destructive">{error}</p>}
      {(reject || advance || revise || sendBack) && <DialogFooter className="shrink-0 gap-2 border-t bg-background px-5 py-3 sm:flex-wrap">
        {decision ? <>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => { setDecision(null); setReason(''); }}>Batal</Button>
          <Button size="sm" variant={decision === 'reject' ? 'destructive' : 'default'} disabled={pending || !reason.trim()} onClick={() => void act()}>
            {decision === 'return' ? 'Kembalikan' : 'Tolak pengajuan'}
          </Button>
        </> : <>
          {reject && <Button size="sm" variant="outline" disabled={pending} onClick={() => setDecision('reject')}>Tolak</Button>}
          {sendBack && <Button size="sm" variant="outline" disabled={pending} onClick={() => setDecision('return')}>Minta revisi</Button>}
          {revise && <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>Edit</Button>}
          {advance && stage !== 'POSTED' && stage !== 'REJECTED' && stage !== 'REVISION' &&
            <Button size="sm" disabled={pending || (!!upload && !file) || receiveBlocked} onClick={() => void act()}>{actions[stage]}</Button>}
        </>}
      </DialogFooter>}
    </DialogContent>
  </Dialog>;
}
