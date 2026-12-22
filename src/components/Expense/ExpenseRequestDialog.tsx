import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AppSelect } from '@/components/AppSelect';
import { toOptions } from '@/components/selectOptions';
import { acceptedFiles, flowOptions } from '@/lib/expenseApproval';
import { ExpenseCategoryCascade } from '@/components/ExpenseCategoryCascade';
import { PayeeCombobox, type Payee } from '@/components/Expense/PayeeCombobox';
import {
  EMPTY_SELECTION,
  selectionFromEntry,
  selectionNames,
  type CategorySelection,
} from '@/lib/expenseCategorySelection';
import type { ExpenseCategory } from '@/lib/expenseCategories';
import { parseAmount, type ExpenseEntry } from '@/lib/expenseEntries';
import { computeTotal, computeTotalPayment, parseOptionalAmount, validateAmounts } from '@/lib/expenseTotals';
import { formatCurrency, randomUuid } from '@/lib/utils';
import { requestFields } from '@/lib/expenseList';
import { reviseApproval, submitApproval, type ExpenseApproval } from '@/services/expenseApprovals';
import type { VendorRow } from '@/services/vendors';

export interface RequestFormData {
  history: readonly ExpenseEntry[];
  categories: readonly ExpenseCategory[];
  vendors: readonly VendorRow[];
  staffNames: readonly string[];
  staffs: readonly {id: number; nama: string}[];
  actor: string;
}

interface Props extends RequestFormData {
  initial: ExpenseEntry | null;
  request?: ExpenseApproval;
  onClose: () => void;
  onSubmitted: (posted: boolean) => void;
}

function SuggestedInput({label, suggestions, value, onChange, placeholder, required = true}: {
  label: string; suggestions: string[]; value: string; onChange: (next: string) => void; placeholder?: string; required?: boolean;
}) {
  const id = `request-${label.replaceAll(' ', '-')}`;
  return <div className="min-w-0 space-y-1 sm:col-span-2">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} list={`${id}-options`} autoComplete="off" placeholder={placeholder ?? `Select ${label.toLowerCase()}`}
      value={value} required={required} onChange={e => onChange(e.target.value)} />
    <datalist id={`${id}-options`}>{suggestions.map(text => <option key={text} value={text} />)}</datalist>
  </div>;
}

/** Satu blok bernomor seperti opsi A: Pengajuan & penerima, Kategori & rincian barang, Pembayaran & invoice. */
function FormSection({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return <section className="min-w-0 space-y-3 border-b border-border pb-4 last:border-0 last:pb-0">
    <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight">
      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">{number}</span>
      {title}
    </h2>
    <div className="grid min-w-0 gap-x-4 gap-y-3 sm:grid-cols-6">{children}</div>
  </section>;
}

export function ExpenseRequestDialog({categories, vendors, staffNames, staffs, actor, initial: copy, request, onClose, onSubmitted}: Props) {
  const initial = request ? requestFields(request) : copy;
  const finance = request?.stage === 'FINANCE';
  const [id] = useState(() => request?.id ?? randomUuid());
  const [type, setType] = useState<ExpenseApproval['transactionType']>(request?.transactionType ?? 'Procurement');
  const [payment, setPayment] = useState(request?.paymentType ?? 'Fully Paid');
  const [flow, setFlow] = useState(initial?.flowTransaction || flowOptions[0]);
  const [selection, setSelection] = useState<CategorySelection>(() =>
    initial ? selectionFromEntry(categories, initial) : EMPTY_SELECTION);
  const pickedNames = selectionNames(categories, selection);
  const fallbackNames = [initial?.typeName ?? '', initial?.mainCategoryName ?? '', initial?.subCategoryName ?? '', initial?.itemName ?? ''];
  const usingFallback = selection.typeId === null && selection.mainId === null && selection.subId === null && selection.itemId === null;
  const names = usingFallback
    ? fallbackNames
    : [pickedNames.typeName, pickedNames.mainCategoryName, pickedNames.subCategoryName, pickedNames.itemName];

  const savedStaffId = initial?.staffId ?? null;
  const savedVendorId = initial?.vendorId ?? null;
  const savedVendorName = (initial?.vendorName ?? '').trim();
  // Karyawan tersimpan yang sudah non-aktif tetap ditampilkan agar edit tidak
  // kehilangan penerimanya; nama saja, tanpa menempelkan id.
  const recipientStaffs = savedStaffId && !staffs.some(person => person.id === savedStaffId)
    ? [...staffs, { id: savedStaffId, nama: savedVendorName }] : staffs;
  const [payee, setPayee] = useState<Payee | null>(() => {
    if (savedStaffId) return { kind: 'staff', id: savedStaffId, nama: savedVendorName };
    if (savedVendorId != null) {
      const vendor = vendors.find(row => row.id === savedVendorId);
      if (vendor) return { kind: 'vendor', id: vendor.id, nama: vendor.nama };
    }
    return null;
  });
  // Vendor lama yang tidak lagi ada di master aktif tetap ditampilkan sebagai
  // nilai tersimpan sampai user memilih pengganti.
  const fallbackPayeeLabel = payee ? undefined : savedVendorName || undefined;
  const recipient = payee?.kind === 'staff' ? recipientStaffs.find(person => person.id === payee.id) : undefined;
  const selectedVendor = payee?.kind === 'vendor' ? vendors.find(row => row.id === payee.id) : undefined;
  const [pic, setPic] = useState(initial?.pic || actor);
  const [quantity, setQuantity] = useState(String(initial?.quantity ?? 1));
  const [price, setPrice] = useState(String(initial?.unitPrice ?? ''));
  const [shipping, setShipping] = useState(String(initial?.shippingAdmin || ''));
  const [discount, setDiscount] = useState(String(initial?.discountCashback || ''));
  const [invoice, setInvoice] = useState<File | null>(null);
  const [paymentFile, setPaymentFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const amounts = { quantity: parseAmount(quantity) ?? 0, unitPrice: parseAmount(price) ?? 0,
    shippingAdmin: parseOptionalAmount(shipping) ?? -1, discountCashback: parseOptionalAmount(discount) ?? -1 };
  const total = computeTotalPayment(amounts);
  const warning = price && quantity ? validateAmounts(amounts) : null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const post = finance && (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'post';
    const data = new FormData(event.currentTarget);
    const [division, main, sub, item] = names.map(value => value.trim());
    const goods = String(data.get('goods') ?? '').trim() || item;
    const saved = request?.payload;
    const payeeName = payee?.kind === 'staff'
      ? (recipient?.nama || payee.nama || savedVendorName).trim()
      : payee?.kind === 'vendor'
        ? (selectedVendor?.nama || payee.nama || savedVendorName).trim()
        : savedVendorName;
    if (!division || !main || !sub || !goods || !pic.trim() || !payeeName || !flow.trim()) {
      setError('Lengkapi kategori, item atau nama barang, penerima, sumber dana dan PIC.');
      return;
    }
    if (warning || !amounts.quantity || !amounts.unitPrice || !Number.isSafeInteger(total)) {
      setError(warning || 'Periksa jumlah dan harga.');
      return;
    }
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const sameCategory = saved && division === saved.type_name && main === saved.main_category_name && sub === saved.sub_category_name;
      const sameItem = sameCategory && (item || goods) === saved.item_name;
      const staffId = payee?.kind === 'staff' ? payee.id : null;
      const vendorId = payee?.kind === 'vendor'
        ? payee.id
        : staffId === null && saved && !saved.staff_id && saved.vendor_name.trim() === payeeName
          ? saved.vendor_id ?? null
          : null;
      const input = { transactionType: type, paymentType: payment, payload: {
        entry_date: String(data.get('date')), category_id: sameCategory ? saved.category_id : selection.subId,
        item_id: sameItem ? saved.item_id : selection.itemId,
        ...(request && { invoice_number: String(data.get('invoiceNumber') ?? '').trim() || null }),
        type_name: division, main_category_name: main, sub_category_name: sub, item_name: item || goods,
        category_path: sameItem ? saved.category_path : [division, main, sub, item || goods].filter(Boolean).join(' › '),
        vendor_name: payeeName, staff_id: staffId, vendor_id: vendorId,
        nama_barang: goods, pic: pic.trim(), note: request?.payload?.note ?? '',
        quantity: amounts.quantity, unit_price: amounts.unitPrice, shipping_admin: amounts.shippingAdmin,
        discount_cashback: amounts.discountCashback, flow_transaction: flow.trim(),
      } };
      if (request) await reviseApproval(request, input, invoice, finance ? paymentFile : null, post);
      else await submitApproval({ id, ...input }, invoice);
      onSubmitted(post);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pengajuan gagal.');
      busy.current = false;
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="max-h-[94dvh] gap-3 overflow-y-auto p-4 sm:max-w-[680px] sm:p-5">
      <DialogHeader><DialogTitle className="text-base">{finance ? 'Edit transaksi' : request ? 'Revisi pengajuan' : 'New transaction request'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="min-w-0 space-y-4">
        <fieldset disabled={saving} className="min-w-0 space-y-4 [&_label]:text-[13px] [&_input]:min-w-0 [&_input]:text-[13px]">
          <FormSection number="01" title="Pengajuan & penerima">
            <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-date">Date</Label>
              <Input id="request-date" name="date" type="date" required defaultValue={initial?.entryDate ?? new Date().toLocaleDateString('sv-SE')} /></div>
            <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-type-trigger">Type</Label>
              <AppSelect id="request-type" value={type} onValueChange={v => setType(v === 'Expense' ? v : 'Procurement')} options={toOptions(['Procurement', 'Expense'])} /></div>
            <SuggestedInput label="PIC" suggestions={[...staffNames]} value={pic} onChange={setPic} />
            <div className="min-w-0 space-y-1 sm:col-span-3">
              <Label htmlFor="request-payee">Penerima</Label>
              <PayeeCombobox id="request-payee" value={payee} onChange={setPayee} vendors={vendors}
                staffs={recipientStaffs} fallbackLabel={fallbackPayeeLabel} disabled={saving} />
            </div>
          </FormSection>

          <FormSection number="02" title="Kategori & rincian barang">
            <ExpenseCategoryCascade
              rows={categories}
              value={selection}
              onChange={setSelection}
              disabled={saving}
              idPrefix="request-category"
              hiddenLevels={['type']}
              className="grid min-w-0 gap-x-4 gap-y-2 sm:col-span-6 sm:grid-cols-3"
            />
            <div className="min-w-0 space-y-1 sm:col-span-6"><Label htmlFor="request-goods">Nama Barang</Label>
              <Input id="request-goods" name="goods" defaultValue={initial?.namaBarang} required={!names[3].trim()} placeholder={names[3] || 'Nama barang atau jasa'} /></div>
            <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-qty">Quantity</Label>
              <Input id="request-qty" type="number" required min={1} value={quantity} onChange={e => setQuantity(e.target.value)} /></div>
          </FormSection>

          <FormSection number="03" title="Pembayaran & invoice">
            <div className="min-w-0 space-y-1 sm:col-span-3"><Label htmlFor="request-price">Harga per Item (IDR)</Label>
              <Input id="request-price" type="number" inputMode="numeric" min={1} required placeholder="0" value={price} onChange={e => setPrice(e.target.value)} /></div>
            <div className="min-w-0 space-y-1 text-[13px] sm:col-span-3"><span>Subtotal</span>
              <p id="request-subtotal" className="flex h-9 items-center tabular-nums">{formatCurrency(computeTotal(amounts.quantity,amounts.unitPrice))}</p></div>
            <div className="min-w-0 space-y-1 sm:col-span-3"><Label htmlFor="request-shipping">Ongkir + Admin</Label>
              <Input id="request-shipping" type="number" min={0} placeholder="0" value={shipping} onChange={e => setShipping(e.target.value)} /></div>
            <div className="min-w-0 space-y-1 sm:col-span-3"><Label htmlFor="request-discount">Discount/Cashback</Label>
              <Input id="request-discount" type="number" min={0} placeholder="0" value={discount} onChange={e => setDiscount(e.target.value)} /></div>
            <div className="min-w-0 space-y-1 sm:col-span-3"><Label htmlFor="request-payment-trigger">Payment Type</Label>
              <AppSelect id="request-payment" value={payment} onValueChange={setPayment} options={toOptions([...new Set(['Fully Paid', 'Down Payment', payment])])} /></div>
            <div className="min-w-0 space-y-1 sm:col-span-3"><Label htmlFor="request-flow-trigger">Flow Transaction</Label>
              <AppSelect id="request-flow" value={flow} onValueChange={setFlow} options={toOptions([...new Set([...flowOptions,flow])])} /></div>
            {request && <div className="min-w-0 space-y-1 sm:col-span-6"><Label htmlFor="request-invoice-number">No. Invoice</Label>
              <Input id="request-invoice-number" name="invoiceNumber" defaultValue={initial?.invoiceNumber ?? ''} /></div>}
            <div className="min-w-0 space-y-1 sm:col-span-6"><Label htmlFor="request-invoice">Attachment Invoice</Label>
              {request?.invoiceName && !invoice && <p className="truncate text-xs">Tersimpan · {request.invoiceName}</p>}
              <Input id="request-invoice" type="file" accept={acceptedFiles.join(',')} onChange={e => setInvoice(e.target.files?.[0] ?? null)} /></div>
            {finance && <div className="min-w-0 space-y-1 sm:col-span-6"><Label htmlFor="request-proof">Bukti pembayaran</Label>
              {request.paymentName && !paymentFile && <p className="truncate text-xs">Tersimpan · {request.paymentName}</p>}
              <Input id="request-proof" type="file" accept={acceptedFiles.join(',')} onChange={e => setPaymentFile(e.target.files?.[0] ?? null)} /></div>}
          </FormSection>
        </fieldset>
        {(warning || error) && <p role="alert" className="text-sm text-destructive">{warning || error}</p>}
        <DialogFooter className="gap-2 sm:flex-wrap sm:items-center">
          <span className="mr-auto text-[13px] tabular-nums">Grand Total <strong>{formatCurrency(total)}</strong></span>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Batal</Button>
          <Button type="submit" disabled={saving || !!warning}>{saving ? 'Mengirim…' : finance ? 'Simpan' : request ? 'Ajukan ulang' : 'Submit Approval Request'}</Button>
          {finance && <Button type="submit" value="post" disabled={saving || !!warning}>Simpan & validasi</Button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
