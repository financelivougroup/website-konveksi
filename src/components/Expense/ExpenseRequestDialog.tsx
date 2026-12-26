import { useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { AppSelect } from '@/components/AppSelect';
import { ExpenseSection, FormRow } from '@/components/Expense/ExpenseRows';
import { RupiahInput } from '@/components/RupiahInput';
import { FileField } from '@/components/Upload/FileField';
import { toOptions } from '@/components/selectOptions';
import { acceptedFiles, flowOptions } from '@/lib/expenseApproval';
import { PayeeCombobox, type Payee } from '@/components/Expense/PayeeCombobox';
import {
  EMPTY_SELECTION,
  selectionFromEntry,
  selectionNames,
  type CategorySelection,
} from '@/lib/expenseCategorySelection';
import { categoriesForType, childrenOf, type ExpenseCategory } from '@/lib/expenseCategories';
import { parseAmount, type ExpenseEntry } from '@/lib/expenseEntries';
import { computeTotal, computeTotalPayment, parseOptionalAmount, validateAmounts } from '@/lib/expenseTotals';
import { friendlyError } from '@/lib/friendlyError';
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

/** `''` (placeholder dikosongkan) dipetakan kembali ke `null`. */
function toCategoryId(raw: string): number | null {
  if (raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function ExpenseRequestDialog({categories, vendors, staffNames, staffs, actor, initial: copy, request, onClose, onSubmitted}: Props) {
  const initial = request ? requestFields(request) : copy;
  const finance = request?.stage === 'FINANCE';
  const [id] = useState(() => request?.id ?? randomUuid());
  const [type, setType] = useState<ExpenseApproval['transactionType']>(request?.transactionType ?? 'Procurement');
  const [typeChanged, setTypeChanged] = useState(false);
  const [date, setDate] = useState(() => initial?.entryDate ?? new Date().toLocaleDateString('sv-SE'));
  const [payment, setPayment] = useState(request?.paymentType ?? 'Fully Paid');
  const [flow, setFlow] = useState(initial?.flowTransaction || flowOptions[0]);
  const [selection, setSelection] = useState<CategorySelection>(() =>
    initial ? selectionFromEntry(categories, initial) : EMPTY_SELECTION);
  const pickedNames = selectionNames(categories, selection);
  const fallbackNames = [initial?.typeName ?? '', initial?.mainCategoryName ?? '', initial?.subCategoryName ?? '', initial?.itemName ?? ''];
  const hasPickedId = selection.typeId !== null || selection.mainId !== null
    || selection.subId !== null || selection.itemId !== null;
  // Setelah user mengganti Type, nama kategori lama tidak boleh ikut terkirim
  // diam-diam — pilihan harus disusun ulang dari master cabang baru.
  const names = hasPickedId
    ? [pickedNames.typeName, pickedNames.mainCategoryName, pickedNames.subCategoryName, pickedNames.itemName]
    : !typeChanged && request
      ? fallbackNames
      : ['', '', '', ''];

  const typeRows = categoriesForType(categories, type === 'Procurement' ? 'PROCUREMENT' : 'EXPENSE');
  const rootType = typeRows.find(row => row.level === 'type') ?? null;
  const mainOptions = rootType ? childrenOf(typeRows, rootType.id) : [];
  const subOptions = selection.mainId === null ? [] : childrenOf(typeRows, selection.mainId);
  const itemOptions = selection.subId === null ? [] : childrenOf(typeRows, selection.subId);

  function changeType(next: string) {
    const normalized = next === 'Expense' ? 'Expense' : 'Procurement';
    if (normalized === type) return;
    setType(normalized);
    setSelection(EMPTY_SELECTION);
    setTypeChanged(true);
  }

  function changeMain(raw: string) {
    const mainId = toCategoryId(raw);
    const main = mainId === null ? undefined : typeRows.find(row => row.id === mainId && row.level === 'main');
    if (main) setSelection({ typeId: main.parentId, mainId: main.id, subId: null, itemId: null });
    else setSelection({ ...EMPTY_SELECTION, typeId: selection.typeId });
  }

  function changeSub(raw: string) {
    const subId = toCategoryId(raw);
    setSelection(prev => ({ ...prev, subId, itemId: null }));
  }

  function changeItem(raw: string) {
    const itemId = toCategoryId(raw);
    setSelection(prev => ({ ...prev, itemId }));
  }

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
  const [materialType, setMaterialType] = useState<'' | 'MATERIAL' | 'NON_MATERIAL'>(() => request?.payload?.material_type ?? '');
  const [unit, setUnit] = useState(request?.payload?.unit ?? '');
  const [conversionFactor, setConversionFactor] = useState(() =>
    request?.payload?.conversion_factor != null ? String(request.payload.conversion_factor) : '');
  const [conversionUnit, setConversionUnit] = useState(request?.payload?.conversion_unit ?? '');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const amounts = { quantity: parseAmount(quantity) ?? 0, unitPrice: parseAmount(price) ?? 0,
    shippingAdmin: parseOptionalAmount(shipping) ?? -1, discountCashback: parseOptionalAmount(discount) ?? -1 };
  const total = computeTotalPayment(amounts);
  const warning = price && quantity ? validateAmounts(amounts) : null;
  const conversion = conversionFactor.trim() === '' ? 1 : Number(conversionFactor);
  const factor = Number.isFinite(conversion) && conversion > 0 ? conversion : 1;
  const convertedQty = amounts.quantity * factor;
  const convertedLabel = `${convertedQty.toLocaleString('id-ID', { maximumFractionDigits: 3 })}${(conversionUnit.trim() || unit.trim()) ? ` ${conversionUnit.trim() || unit.trim()}` : ''}`;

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
    if (type === 'Procurement' && !materialType) {
      setError('Pilih jenis barang: Material atau Non-Material.');
      return;
    }
    if (type === 'Procurement' && conversionFactor.trim() !== ''
      && (!Number.isFinite(Number(conversionFactor)) || Number(conversionFactor) <= 0)) {
      setError('Faktor konversi harus angka lebih dari 0.');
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
        ...(type === 'Procurement' ? {
          material_type: materialType as 'MATERIAL' | 'NON_MATERIAL',
          unit: unit.trim() || null, conversion_factor: factor,
          conversion_unit: conversionUnit.trim() || null, converted_qty: convertedQty,
        } : {}),
      } };
      if (request) await reviseApproval(request, input, invoice, null, post);
      else await submitApproval({ id, ...input }, invoice);
      onSubmitted(post);
    } catch (err) {
      setError(friendlyError(err, 'Pengajuan gagal dikirim.'));
      busy.current = false;
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]">
      <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left"><DialogTitle>{finance ? 'Edit transaksi' : request ? 'Revisi pengajuan' : 'Pengajuan baru'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          <fieldset disabled={saving} className="m-0 min-w-0 space-y-7 border-0 p-0">
            <ExpenseSection number="01" title="Pengajuan & penerima">
              <FormRow htmlFor="request-date" label="Tanggal">
                <AppDatePicker id="request-date" name="date" value={date} onChange={setDate} required disabled={saving} />
              </FormRow>
              <FormRow htmlFor="request-type-trigger" label="Type">
                <AppSelect id="request-type" value={type} onValueChange={changeType}
                  options={toOptions(['Procurement', 'Expense'])} className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              {type === 'Procurement' && <FormRow htmlFor="request-material-type-trigger" label="Jenis barang">
                <AppSelect id="request-material-type" value={materialType} placeholder="Pilih jenis"
                  onValueChange={v => setMaterialType(v === 'MATERIAL' || v === 'NON_MATERIAL' ? v : '')}
                  options={[{ value: 'MATERIAL', label: 'Material' }, { value: 'NON_MATERIAL', label: 'Non-Material' }]}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>}
              <FormRow htmlFor="request-pic" label="PIC">
                <Input id="request-pic" list="request-pic-options" autoComplete="off" placeholder="Nama PIC"
                  className="h-9 text-[13px]" value={pic} required onChange={e => setPic(e.target.value)} />
                <datalist id="request-pic-options">{staffNames.map(text => <option key={text} value={text} />)}</datalist>
              </FormRow>
              <FormRow htmlFor="request-payee" label="Penerima">
                <PayeeCombobox id="request-payee" value={payee} onChange={setPayee} vendors={vendors}
                  staffs={recipientStaffs} fallbackLabel={fallbackPayeeLabel} disabled={saving} />
              </FormRow>
            </ExpenseSection>

            <ExpenseSection number="02" title="Kategori & rincian barang">
              <FormRow htmlFor="request-category-main-trigger" label="Main Category">
                <AppSelect id="request-category-main" value={selection.mainId === null ? '' : String(selection.mainId)}
                  onValueChange={changeMain} options={mainOptions.map(row => ({ value: String(row.id), label: row.name }))}
                  placeholder="Pilih Main Category…" disabled={saving || !rootType}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              <FormRow htmlFor="request-category-sub-trigger" label="Sub Category">
                <AppSelect id="request-category-sub" value={selection.subId === null ? '' : String(selection.subId)}
                  onValueChange={changeSub} options={subOptions.map(row => ({ value: String(row.id), label: row.name }))}
                  placeholder="Pilih Main Category dulu" disabled={saving || selection.mainId === null}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              <FormRow htmlFor="request-category-item-trigger" label="Item">
                <AppSelect id="request-category-item" value={selection.itemId === null ? '' : String(selection.itemId)}
                  onValueChange={changeItem} options={itemOptions.map(row => ({ value: String(row.id), label: row.name }))}
                  placeholder="Pilih Sub Category dulu" disabled={saving || selection.subId === null}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              <FormRow htmlFor="request-goods" label="Nama Barang">
                <Input id="request-goods" name="goods" defaultValue={initial?.namaBarang} required={!names[3].trim()}
                  placeholder={names[3] || 'Nama barang atau jasa'} className="h-9 text-[13px]" />
              </FormRow>
              <FormRow htmlFor="request-qty" label="Quantity">
                <RupiahInput id="request-qty" required value={quantity} onValueChange={setQuantity} className="h-9 text-[13px] tabular-nums" />
              </FormRow>
              {type === 'Procurement' && <>
                <FormRow htmlFor="request-unit" label="Satuan">
                  <Input id="request-unit" list="request-units" autoComplete="off" placeholder="pcs / pack / roll / m" value={unit}
                    className="h-9 text-[13px]" onChange={e => setUnit(e.target.value)} />
                  <datalist id="request-units">{['pcs', 'pack', 'roll', 'm', 'yard', 'kg', 'lembar', 'liter', 'lusin'].map(text => <option key={text} value={text} />)}</datalist>
                </FormRow>
                <FormRow htmlFor="request-conversion-factor" label="Konversi">
                  <div className="flex min-w-0 items-center gap-2">
                    <Input id="request-conversion-factor" inputMode="decimal" placeholder="1" aria-label="Faktor konversi" value={conversionFactor}
                      className="h-9 w-24 text-[13px]" onChange={e => setConversionFactor(e.target.value)} />
                    <span className="shrink-0 text-xs text-muted-foreground">satuan tujuan</span>
                    <Input id="request-conversion-unit" list="request-units" autoComplete="off" placeholder="m" aria-label="Satuan hasil konversi" value={conversionUnit}
                      className="h-9 text-[13px]" onChange={e => setConversionUnit(e.target.value)} />
                  </div>
                </FormRow>
                <FormRow htmlFor="request-converted-qty" label="Qty Hasil Konversi">
                  <p id="request-converted-qty" className="flex h-9 items-center text-[13px] tabular-nums">{convertedLabel}</p>
                </FormRow>
              </>}
            </ExpenseSection>

            <ExpenseSection number="03" title="Pembayaran & invoice">
              <FormRow htmlFor="request-price" label="Harga per Item (IDR)">
                <RupiahInput id="request-price" required placeholder="0" value={price} onValueChange={setPrice} className="h-9 text-[13px] tabular-nums" />
              </FormRow>
              <FormRow htmlFor="request-subtotal" label="Subtotal">
                <p id="request-subtotal" className="flex h-9 items-center text-[13px] tabular-nums">{formatCurrency(computeTotal(amounts.quantity,amounts.unitPrice))}</p>
              </FormRow>
              <FormRow htmlFor="request-shipping" label="Ongkir + Admin">
                <RupiahInput id="request-shipping" placeholder="0" value={shipping} onValueChange={setShipping} className="h-9 text-[13px] tabular-nums" />
              </FormRow>
              <FormRow htmlFor="request-discount" label="Discount/Cashback">
                <RupiahInput id="request-discount" placeholder="0" value={discount} onValueChange={setDiscount} className="h-9 text-[13px] tabular-nums" />
              </FormRow>
              <FormRow htmlFor="request-payment-trigger" label="Payment Type">
                <AppSelect id="request-payment" value={payment} onValueChange={setPayment}
                  options={toOptions([...new Set(['Fully Paid', 'Down Payment', payment])])}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              <FormRow htmlFor="request-flow-trigger" label="Flow Transaction">
                <AppSelect id="request-flow" value={flow} onValueChange={setFlow}
                  options={toOptions([...new Set([...flowOptions, flow])])}
                  className="gap-0" triggerClassName="h-9 text-[13px]" />
              </FormRow>
              {request && <FormRow htmlFor="request-invoice-number" label="No. Invoice">
                <Input id="request-invoice-number" name="invoiceNumber" defaultValue={initial?.invoiceNumber ?? ''}
                  className="h-9 text-[13px]" />
              </FormRow>}
              <FormRow htmlFor="request-invoice" label="Invoice">
                {request?.invoiceName && !invoice && <p className="mb-1 truncate text-[12px] text-muted-foreground">Tersimpan · {request.invoiceName}</p>}
                <FileField id="request-invoice" file={invoice} onChange={setInvoice} accept={acceptedFiles.join(',')} maxMb={3} disabled={saving} />
              </FormRow>
            </ExpenseSection>
          </fieldset>
        </div>
        {(warning || error) && <p role="alert" className="shrink-0 px-5 pb-2 text-[13px] text-destructive">{warning || error}</p>}
        <DialogFooter className="shrink-0 flex-row flex-wrap items-center gap-2 border-t bg-background px-5 py-3 sm:space-x-0">
          <span className="mr-auto text-[13px] tabular-nums">Grand Total <strong>{formatCurrency(total)}</strong></span>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>Batal</Button>
          <Button type="submit" size="sm" variant={finance ? 'outline' : 'default'} disabled={saving || !!warning}>{saving ? 'Mengirim…' : finance || request?.stage === 'REVIEW' ? 'Simpan' : request ? 'Ajukan ulang' : 'Ajukan'}</Button>
          {finance && <Button type="submit" size="sm" value="post" disabled={saving || !!warning}>Simpan & validasi</Button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
