import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AppSelect } from '@/components/AppSelect';
import { toOptions } from '@/components/selectOptions';
import { acceptedFiles, flowOptions } from '@/lib/expenseApproval';
import { ExpenseCategoryCascade } from '@/components/ExpenseCategoryCascade';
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
  return <div className="min-w-0 space-y-1">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} list={`${id}-options`} autoComplete="off" placeholder={placeholder ?? `Select ${label.toLowerCase()}`}
      value={value} required={required} onChange={e => onChange(e.target.value)} />
    <datalist id={`${id}-options`}>{suggestions.map(text => <option key={text} value={text} />)}</datalist>
  </div>;
}

export function ExpenseRequestDialog({categories, vendors, staffNames, staffs, actor, initial: copy, request, onClose, onSubmitted}: Props) {
  const initial = request ? requestFields(request) : copy;
  const finance = request?.stage === 'FINANCE';
  const [id] = useState(() => request?.id ?? randomUuid());
  const [type, setType] = useState<ExpenseApproval['transactionType']>(request?.transactionType ?? 'Procurement');
  const [payment, setPayment] = useState(request?.paymentType ?? 'Transfer');
  const [flow, setFlow] = useState(initial?.flowTransaction || flowOptions[0]);
  const [selection, setSelection] = useState<CategorySelection>(() =>
    initial ? selectionFromEntry(categories, initial) : EMPTY_SELECTION);
  const pickedNames = selectionNames(categories, selection);
  const fallbackNames = [initial?.typeName ?? '', initial?.mainCategoryName ?? '', initial?.subCategoryName ?? '', initial?.itemName ?? ''];
  const usingFallback = selection.typeId === null && selection.mainId === null && selection.subId === null && selection.itemId === null;
  const names = usingFallback
    ? fallbackNames
    : [pickedNames.typeName, pickedNames.mainCategoryName, pickedNames.subCategoryName, pickedNames.itemName];
  const [employee, setEmployee] = useState(String(initial?.staffId ?? ''));
  const recipients = request?.payload.staff_id && !staffs.some(person => person.id === request.payload.staff_id)
    ? [...staffs, { id: request.payload.staff_id, nama: request.payload.vendor_name }] : staffs;
  const recipient = recipients.find(person => String(person.id) === employee);
  const [vendor, setVendor] = useState(initial?.staffId ? '' : initial?.vendorName ?? '');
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
    if (!division || !main || !sub || !goods || !pic.trim() || (employee ? !recipient : !vendor.trim()) || !flow.trim()) {
      setError('Lengkapi kategori, item atau nama barang, vendor, sumber dana dan PIC.');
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
      const saved = request?.payload;
      const sameCategory = saved && division === saved.type_name && main === saved.main_category_name && sub === saved.sub_category_name;
      const sameItem = sameCategory && (item || goods) === saved.item_name;
      const input = { transactionType: type, paymentType: payment, payload: {
        entry_date: String(data.get('date')), category_id: sameCategory ? saved.category_id : selection.subId,
        item_id: sameItem ? saved.item_id : selection.itemId,
        ...(request && { invoice_number: String(data.get('invoiceNumber') ?? '').trim() || null }),
        type_name: division, main_category_name: main, sub_category_name: sub, item_name: item || goods,
        category_path: sameItem ? saved.category_path : [division, main, sub, item || goods].filter(Boolean).join(' › '),
        vendor_name: recipient?.nama ?? vendor.trim(), staff_id: recipient?.id ?? null,
        vendor_id: recipient ? null : saved && !saved.staff_id && saved.vendor_name === vendor.trim()
          ? saved.vendor_id : vendors.find(v => v.nama === vendor.trim())?.id ?? null,
        nama_barang: goods, pic: pic.trim(), note: String(data.get('notes') ?? '').trim(),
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
    <DialogContent aria-describedby={undefined} className="max-h-[94dvh] gap-3 overflow-y-auto p-4 sm:max-w-[620px] sm:p-5">
      <DialogHeader><DialogTitle className="text-base">{finance ? 'Edit transaksi' : request ? 'Revisi pengajuan' : 'New transaction request'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="min-w-0 space-y-3">
        <fieldset disabled={saving} className="grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2 [&_label]:text-[13px] [&_input]:min-w-0 [&_input]:text-[13px]">
          <div className="min-w-0 space-y-1"><Label htmlFor="request-date">Date</Label>
            <Input id="request-date" name="date" type="date" required defaultValue={initial?.entryDate ?? new Date().toLocaleDateString('sv-SE')} /></div>
          <div className="space-y-1"><Label htmlFor="request-type-trigger">Type</Label>
            <AppSelect id="request-type" value={type} onValueChange={v => setType(v === 'Expense' ? v : 'Procurement')} options={toOptions(['Procurement', 'Expense'])} /></div>
          <div className="min-w-0 sm:col-span-2">
            <ExpenseCategoryCascade
              rows={categories}
              value={selection}
              onChange={setSelection}
              disabled={saving}
              idPrefix="request-category"
              labels={{ type: 'Division' }}
              className="grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2"
            />
          </div>
          <div className="min-w-0 space-y-1">
            {employee ? <div className="space-y-1"><Label htmlFor="request-staff-trigger">Karyawan</Label>
              <AppSelect id="request-staff" value={recipient ? employee : ''} placeholder="Pilih karyawan" showPlaceholderOption={false}
                onValueChange={setEmployee} options={recipients.map(person => ({ value: String(person.id), label: `${person.nama} · ${person.id}` }))} /></div>
              : <SuggestedInput label="Vendor" suggestions={[...new Set(vendors.map(v => v.nama))]} value={vendor} onChange={setVendor} placeholder="e.g. Livou / Kouji / Haining Silk Co." />}
            {!!staffs.length && <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setEmployee(employee ? '' : 'select')}>
              {employee ? 'Pilih vendor' : 'Pilih karyawan'}</Button>}
          </div>
          <div className="space-y-1"><Label htmlFor="request-price">{quantity === '1' ? 'Amount (IDR)' : 'Harga/Item (IDR)'}</Label>
            <Input id="request-price" type="number" inputMode="numeric" min={1} required placeholder="0" value={price} onChange={e => setPrice(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="request-payment-trigger">Payment type</Label>
            <AppSelect id="request-payment" value={payment} onValueChange={setPayment} options={toOptions([...new Set(['Transfer', 'Cash', 'Reimbursement', payment])])} /></div>
          <div className="space-y-1"><Label htmlFor="request-flow-trigger">Flow Transaction</Label>
            <AppSelect id="request-flow" value={flow} onValueChange={setFlow} options={toOptions([...new Set([...flowOptions,flow])])} /></div>
          <div className="space-y-1"><Label htmlFor="request-goods">Nama Barang</Label>
            <Input id="request-goods" name="goods" defaultValue={initial?.namaBarang} required={!names[3].trim()} placeholder={names[3] || 'Nama barang atau jasa'} /></div>
          <SuggestedInput label="PIC" suggestions={[...staffNames]} value={pic} onChange={setPic} />
          <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-4">
            <div className="space-y-1"><Label htmlFor="request-qty">Jumlah</Label><Input id="request-qty" type="number" required min={1} value={quantity} onChange={e => setQuantity(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="request-shipping">Ongkir + Admin</Label><Input id="request-shipping" type="number" min={0} placeholder="0" value={shipping} onChange={e => setShipping(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="request-discount">Discount/Cashback</Label><Input id="request-discount" type="number" min={0} placeholder="0" value={discount} onChange={e => setDiscount(e.target.value)} /></div>
            <div className="space-y-1 text-[13px]"><span>Total</span><p className="flex h-9 items-center tabular-nums">{formatCurrency(computeTotal(amounts.quantity,amounts.unitPrice))}</p></div>
          </div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="request-notes">Notes</Label>
            <Textarea id="request-notes" name="notes" defaultValue={initial?.note} className="min-h-12" placeholder="Optional context" /></div>
          {request && <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-invoice-number">No. Invoice</Label>
            <Input id="request-invoice-number" name="invoiceNumber" defaultValue={initial?.invoiceNumber ?? ''} /></div>}
          <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-invoice">Invoice</Label>
            {request?.invoiceName && !invoice && <p className="truncate text-xs">Tersimpan · {request.invoiceName}</p>}
            <Input id="request-invoice" type="file" accept={acceptedFiles.join(',')} onChange={e => setInvoice(e.target.files?.[0] ?? null)} /></div>
          {finance && <div className="min-w-0 space-y-1 sm:col-span-2"><Label htmlFor="request-proof">Bukti pembayaran</Label>
            {request.paymentName && !paymentFile && <p className="truncate text-xs">Tersimpan · {request.paymentName}</p>}
            <Input id="request-proof" type="file" accept={acceptedFiles.join(',')} onChange={e => setPaymentFile(e.target.files?.[0] ?? null)} /></div>}
        </fieldset>
        {(warning || error) && <p role="alert" className="text-sm text-destructive">{warning || error}</p>}
        <DialogFooter className="gap-2 sm:flex-wrap sm:items-center">
          <span className="mr-auto text-[13px] tabular-nums">Total Payment <strong>{formatCurrency(total)}</strong></span>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Batal</Button>
          <Button type="submit" disabled={saving || !!warning}>{saving ? 'Mengirim…' : finance ? 'Simpan' : request ? 'Ajukan ulang' : 'Submit Approval Request'}</Button>
          {finance && <Button type="submit" value="post" disabled={saving || !!warning}>Simpan & validasi</Button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}