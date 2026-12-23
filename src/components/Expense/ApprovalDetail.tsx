import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Download } from 'lucide-react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { acceptedFiles, approvalTotal, canAdvance, canReject, isShopeeFlow, receivePhotoFiles, stageNames, validateReceivePhoto } from '@/lib/expenseApproval';
import { computeTotal } from '@/lib/expenseTotals';
import { cn, formatCurrency } from '@/lib/utils';
import type { Profile } from '@/lib/auth';
import { canReviseRequest } from '@/lib/expenseList';
import { ExpenseRequestDialog, type RequestFormData } from './ExpenseRequestDialog';
import { downloadEvidence, sendBackApproval, stepApproval, type ExpenseApproval } from '@/services/expenseApprovals';

const actions = { REVIEW: 'Approve', PAYMENT: 'Konfirmasi pembayaran', RECEIVE: 'Konfirmasi penerimaan', FINANCE: 'Validasi & catat Expense' };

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

// Baris read-only 49:51 — label + helper pendek di kiri, nilai putih di kanan.
function field(label: string, value: ReactNode, hint: string, options?: { strong?: boolean; bare?: boolean }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[49fr_51fr] sm:items-center">
      <dt className="min-w-0">
        <span className="block text-[12px] font-semibold leading-tight text-neutral-900">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-tight text-neutral-500">{hint}</span>
      </dt>
      <dd className={cn(
        'flex min-h-[36px] w-full min-w-0 items-center text-[13px] break-words text-neutral-900 sm:min-h-[38px]',
        options?.bare
          ? 'bg-transparent'
          : 'rounded-[10px] border border-neutral-200 bg-white px-3 py-1.5',
        options?.strong ? 'font-semibold tabular-nums' : 'font-normal',
      )}>
        {value === '' || value === null || value === undefined ? '—' : value}
      </dd>
    </div>
  );
}

function DetailSection({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight text-neutral-900">
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">{number}</span>
        {title}
      </h2>
      <dl className="grid min-w-0 grid-cols-1 gap-y-2 sm:gap-y-2.5">{children}</dl>
    </section>
  );
}

function dateKey(value: string) {
  if (!value) return '';
  const iso = value.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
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
  return String(Number(value.toFixed(4)));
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
  const title = counterpart ? `${requestNo} — ${counterpart}` : requestNo;
  const flowIndex = stage === 'POSTED' ? steps.length : steps.findIndex((step) => step.stage === stage);
  const requester = [row.createdBy, p.pic && p.pic !== row.createdBy ? p.pic : ''].filter(Boolean).join(' · ');
  const tglPo = row.createdAt
    ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(row.createdAt))
    : '';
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
  const showConversion = Boolean(conversion.unit || conversion.conversion_unit || hasFactor || conversion.converted_qty != null);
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
      const message = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
      setError(message || 'Lampiran tidak valid.');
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
      setError(err instanceof Error ? err.message : 'Aksi gagal.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (editing && revise) return <ExpenseRequestDialog {...form} initial={null} request={row}
    onClose={() => setEditing(false)} onSubmitted={onSaved} />;

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[820px]">
      <div className="shrink-0 px-5 pt-5 sm:px-7 sm:pt-6">
        <div className="flex flex-wrap items-center gap-y-2 pr-9" aria-label="Tahap approval">
          {steps.map((step, index) => {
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
                {index < steps.length - 1 && (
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

      <div className="min-h-0 flex-1 overflow-y-auto space-y-[18px] px-5 pb-5 sm:space-y-5 sm:px-7 sm:pb-7">
        <DetailSection number="01" title="Pengajuan & penerima">
          {field('No. PO', requestNo, 'Nomor pengajuan')}
          {sameDate
            ? field('Tgl PO / Date', tglPo || p.entry_date, 'Tanggal PO & pengajuan')
            : <>{field('Tgl PO', tglPo, 'Tanggal PO dibuat')}{field('Date', p.entry_date, 'Tanggal pengajuan')}</>}
          {field('Type', row.transactionType, 'Jenis pengajuan')}
          {field('Requester / PIC', requester, 'Pembuat & PIC')}
          {field(p.staff_id ? 'Karyawan' : 'Vendor', p.vendor_name, p.staff_id ? 'Karyawan penerima' : 'Vendor penerima')}
        </DetailSection>

        <DetailSection number="02" title="Kategori & rincian barang">
          {field('Division', p.type_name, 'Divisi')}
          {field('Main Category', p.main_category_name, 'Kategori utama')}
          {field('Sub Category', p.sub_category_name, 'Sub kategori')}
          {field('Item', p.item_name, 'Item kategori')}
          {field('Nama Barang', p.nama_barang, 'Nama barang atau jasa')}
          {p.material_type ? field('Jenis', materialLabel, 'Material atau non-material') : null}
          {field('Quantity', p.quantity != null ? String(p.quantity) : '', 'Jumlah')}
          {showConversion && conversion.unit ? field('Satuan', conversion.unit, 'Satuan asal') : null}
          {showConversion && hasFactor && conversion.conversion_unit ? field('Konversi', `1 pcs = ${formatQty(factor)} ${conversion.conversion_unit}`, 'Nilai konversi') : null}
          {showConversion && conversionResult ? field('Qty Hasil Konversi', conversionResult, 'Jumlah setelah konversi') : null}
          {field('Harga per Item', formatCurrency(p.unit_price), 'Harga satuan')}
          {field('Subtotal', formatCurrency(subtotal), 'Jumlah harga')}
        </DetailSection>

        <DetailSection number="03" title="Pembayaran & invoice">
          {field('Payment Type', row.paymentType, 'Metode pembayaran')}
          {field('Ongkir + Admin', formatCurrency(p.shipping_admin), 'Biaya pengiriman')}
          {field('Discount/Cashback', formatCurrency(p.discount_cashback), 'Potongan')}
          {field('Grand Total', formatCurrency(grandTotal), 'Total akhir', { strong: true })}
          {field('Flow Transaction', p.flow_transaction, 'Sumber dana')}
          {p.invoice_number ? field('No. Invoice', p.invoice_number, 'Nomor faktur') : null}
          {field('Attachment Invoice', row.invoiceName ? (
            <Button variant="outline" className="h-auto min-h-[36px] w-full justify-start gap-2 rounded-[10px] px-3 py-2 text-[13px] font-normal sm:min-h-[38px]" disabled={pending} onClick={() => void act('invoice')}>
              <Download className="h-4 w-4 shrink-0" /><span className="truncate">Invoice · {row.invoiceName}</span>
            </Button>
          ) : (
            <div className="flex min-h-[36px] w-full items-center rounded-[10px] border border-dashed border-neutral-200 bg-white px-3 py-2 text-[13px] text-neutral-400 sm:min-h-[38px]">Belum ada lampiran invoice</div>
          ), 'Lampiran invoice', { bare: true })}
          {row.paymentName && field('Bukti Pembayaran', (
            <Button variant="outline" className="h-auto min-h-[36px] w-full justify-start gap-2 rounded-[10px] px-3 py-2 text-[13px] font-normal sm:min-h-[38px]" disabled={pending} onClick={() => void act('payment')}>
              <Download className="h-4 w-4 shrink-0" /><span className="truncate">Bukti pembayaran · {row.paymentName}</span>
            </Button>
          ), 'Bukti transfer', { bare: true })}
        </DetailSection>

        {showReceive && <DetailSection number="04" title="Penerimaan Barang">
          {receiveEditable ? <>
            {field('Tanggal Diterima', (
              <AppDatePicker id="receive-date" value={receiveDate} onChange={setReceiveDate} disabled={pending} />
            ), 'Tanggal barang diterima', { bare: true })}
            {field('Bukti Barang', (
              <div className="min-w-0 w-full space-y-1">
                {row.receiveName && <p className="truncate text-xs">Tersimpan · {row.receiveName}</p>}
                <Input id="receive-proof" type="file" accept={receivePhotoFiles.join(',')} disabled={pending}
                  onChange={e => chooseReceiveFile(e.target.files?.[0] ?? null)} />
                {receivePreview && <div className="flex min-w-0 items-center gap-2">
                  <img src={receivePreview} alt="Pratinjau Bukti Barang" className="h-12 w-12 shrink-0 rounded-[8px] border border-neutral-200 object-cover" />
                  <span className="truncate text-xs text-neutral-600">{receiveFile?.name}</span>
                </div>}
              </div>
            ), 'Foto JPG, PNG, atau WebP, maks. 3 MB', { bare: true })}
          </> : <>
            {field('Tanggal Diterima', displayDate(row.receiveDate), 'Tanggal barang diterima')}
            {field('Bukti Barang', row.receiveName ? (
              <Button variant="outline" className="h-auto min-h-[36px] w-full justify-start gap-2 rounded-[10px] px-3 py-2 text-[13px] font-normal sm:min-h-[38px]" disabled={pending} onClick={() => void act('receive')}>
                <Download className="h-4 w-4 shrink-0" /><span className="truncate">Bukti barang · {row.receiveName}</span>
              </Button>
            ) : (
              <div className="flex min-h-[36px] w-full items-center rounded-[10px] border border-dashed border-neutral-200 bg-white px-3 py-2 text-[13px] text-neutral-400 sm:min-h-[38px]">Belum ada bukti barang</div>
            ), 'Lampiran bukti barang', { bare: true })}
          </>}
        </DetailSection>}

        {row.reason && <p className="break-words text-sm text-destructive">{stage === 'REVISION' ? 'Catatan revisi' : 'Alasan penolakan'}: {row.reason}</p>}
        {decision && <div className="space-y-1"><Label htmlFor="reject-reason">{decision === 'return' ? 'Catatan revisi (wajib)' : 'Alasan penolakan'}</Label>
          <Textarea required maxLength={2000} id="reject-reason" value={reason} onChange={e => setReason(e.target.value)} disabled={pending} /></div>}
        {advance && upload && <div hidden={!!decision} className="min-w-0 space-y-1"><Label htmlFor="evidence">{upload} · maks. 3 MB</Label>
          <Input id="evidence" type="file" accept={acceptedFiles.join(',')} disabled={pending} onChange={e => setFile(e.target.files?.[0] ?? null)} /></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      {(reject || advance || revise || sendBack) && <DialogFooter className="shrink-0 gap-2 border-t bg-background px-5 py-3 sm:flex-wrap sm:px-7">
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
            <Button disabled={pending || (!!upload && !file) || receiveBlocked} onClick={() => void act()}>{actions[stage]}</Button>}
        </>}
      </DialogFooter>}
    </DialogContent>
  </Dialog>;
}