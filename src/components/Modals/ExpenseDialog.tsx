import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { ExpenseCategoryCascade } from '@/components/ExpenseCategoryCascade';
import { DetailRow, ExpenseSection, FormRow } from '@/components/Expense/ExpenseRows';
import { PayeeCombobox } from '@/components/Expense/PayeeCombobox';
import { RupiahInput } from '@/components/RupiahInput';
import { toOptions } from '@/components/selectOptions';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { flowOptions } from '@/lib/expenseApproval';
import type { ExpenseCategory } from '@/lib/expenseCategories';
import { selectionFromEntry } from '@/lib/expenseCategorySelection';
import { applyExpenseEdit, categoryTrail, editFormOf, savedPayee, type ExpenseEditForm } from '@/lib/expenseEdit';
import type { ExpenseEntry } from '@/lib/expenseEntries';
import { friendlyError } from '@/lib/friendlyError';
import { formatCurrency } from '@/lib/utils';
import type { VendorRow } from '@/services/vendors';
import * as expenseSvc from '@/services/expenseEntries';

interface ExpenseDialogProps {
  entry: ExpenseEntry;
  categories: readonly ExpenseCategory[];
  vendors: readonly VendorRow[];
  staffNames: readonly string[];
  staffs: readonly { id: number; nama: string }[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

const PROOF_FILES = 'image/jpeg,image/png,image/webp';
const FIELD = 'h-9 text-[13px]';

/** Penolakan server yang bisa ditindaklanjuti; sisanya memakai kalimat bersama. */
function saveError(error: Error | null) {
  const message = error?.message ?? '';
  if (message.includes('VALIDATED_EXPENSE_LOCKED')) return 'Catatan hasil approval hanya bisa diubah owner.';
  if (message.includes('foreign key')) return 'Kategori atau penerimanya sudah tidak ada. Pilih ulang.';
  return friendlyError(error, 'Catatan gagal disimpan.');
}

/** Edit satu catatan biaya. Bagian yang tidak disentuh tetap seperti tersimpan. */
export function ExpenseDialog({ entry, categories, vendors, staffNames, staffs, onClose, onSaved }: ExpenseDialogProps) {
  const [form, setForm] = useState<ExpenseEditForm>(() => editFormOf(entry));
  const [invoice, setInvoice] = useState<File | null>(null);
  const [paymentProof, setPaymentProof] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const patch = (next: Partial<ExpenseEditForm>) => setForm(current => ({ ...current, ...next }));
  const { input, errors } = applyExpenseEdit(categories, entry, form);
  // Pesan merah baru muncul setelah mencoba menyimpan, lalu hilang begitu isiannya benar.
  const shown = tried ? errors : {};
  const hasTotal = !errors.quantity && !errors.unitPrice;
  const trail = categoryTrail(entry);
  const needsPaymentProof = form.flowTransaction === 'REIMBURSEMENT' || Boolean(entry.proofPaymentPath);

  async function save() {
    if (saving) return;
    setTried(true);
    setError('');
    if (Object.keys(errors).length > 0) return;
    setSaving(true);

    // Berkas diunggah lebih dulu supaya catatan dan lampirannya tersimpan dalam
    // satu penulisan. Kalau gagal, berkas yang terlanjur naik dibersihkan.
    const next = { ...input };
    const uploaded: string[] = [];
    const replaced: string[] = [];
    const fail = async (message: string) => {
      await Promise.all(uploaded.map(path => expenseSvc.removeProofObject(path).catch(() => undefined)));
      setError(message);
      setSaving(false);
    };
    for (const [file, pathKey, urlKey] of [
      [invoice, 'proofPath', 'proofUrl'],
      [needsPaymentProof ? paymentProof : null, 'proofPaymentPath', 'proofPaymentUrl'],
    ] as const) {
      if (!file) continue;
      const result = await expenseSvc.uploadProof(entry.id, file);
      if (result.error || !result.path || !result.url) {
        await fail(friendlyError(result.error, 'Berkas gagal diunggah.'));
        return;
      }
      uploaded.push(result.path);
      const previous = entry[pathKey];
      if (previous) replaced.push(previous);
      next[pathKey] = result.path;
      next[urlKey] = result.url;
    }

    const { data, error: updateError } = await expenseSvc.update(entry.id, next);
    if (updateError || !data) {
      await fail(saveError(updateError));
      return;
    }
    // Berkas lama dibersihkan paling akhir; kegagalannya tidak membatalkan simpan.
    await Promise.all(replaced.map(path => expenseSvc.removeProofObject(path).catch(() => undefined)));
    onSaved(`Catatan ${formatCurrency(data.totalPayment)} diperbarui.`);
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left"><DialogTitle>Edit catatan biaya</DialogTitle></DialogHeader>
        <form noValidate className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); void save(); }}>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            <fieldset disabled={saving} className="m-0 min-w-0 space-y-7 border-0 p-0">
              <ExpenseSection number="01" title="Tanggal & penerima">
                <FormRow htmlFor="expense-date" label="Date Invoice" error={shown.date}>
                  <AppDatePicker id="expense-date" value={form.date} onChange={date => patch({ date })} disabled={saving} />
                </FormRow>
                <FormRow htmlFor="expense-payee" label="Vendor / Karyawan">
                  <PayeeCombobox id="expense-payee" value={form.payee ?? savedPayee(entry)} onChange={payee => patch({ payee })}
                    vendors={vendors} staffs={staffs} fallbackLabel={entry.vendorName} disabled={saving} />
                </FormRow>
                <FormRow htmlFor="expense-pic-trigger" label="PIC" error={shown.pic}>
                  <AppSelect id="expense-pic" value={form.pic} onValueChange={pic => patch({ pic })} options={toOptions(staffNames)}
                    placeholder="Pilih PIC" showPlaceholderOption={false} emptyMessage="Belum ada karyawan aktif."
                    disabled={saving} className="gap-0" triggerClassName={FIELD} />
                </FormRow>
              </ExpenseSection>

              <ExpenseSection number="02" title="Kategori & rincian barang">
                <FormRow label="Kategori" error={shown.category}>
                  <div className="flex min-h-9 min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 break-words text-[13px]">{trail || '—'}</span>
                    <Button type="button" variant="outline" size="sm"
                      onClick={() => patch({ category: form.category ? null : selectionFromEntry(categories, entry) })}>
                      {form.category ? 'Batal ganti' : 'Ganti'}
                    </Button>
                  </div>
                  {form.category && <ExpenseCategoryCascade className="mt-3 grid gap-3" rows={categories} value={form.category}
                    onChange={category => patch({ category })} disabled={saving} idPrefix="expense" labels={{ type: 'Division' }} />}
                </FormRow>
                <FormRow htmlFor="expense-nama-barang" label="Nama Barang" error={shown.namaBarang}>
                  <Input id="expense-nama-barang" className={FIELD} value={form.namaBarang} aria-invalid={Boolean(shown.namaBarang) || undefined}
                    onChange={event => patch({ namaBarang: event.target.value })} />
                </FormRow>
                <FormRow htmlFor="expense-quantity" label="Jumlah" error={shown.quantity}>
                  <RupiahInput id="expense-quantity" className={`${FIELD} tabular-nums`} value={form.quantity} aria-invalid={Boolean(shown.quantity) || undefined}
                    onValueChange={quantity => patch({ quantity })} />
                </FormRow>
                <FormRow htmlFor="expense-unit-price" label="Harga/Item" error={shown.unitPrice}>
                  <RupiahInput id="expense-unit-price" className={`${FIELD} tabular-nums`} value={form.unitPrice} aria-invalid={Boolean(shown.unitPrice) || undefined}
                    onValueChange={unitPrice => patch({ unitPrice })} />
                </FormRow>
                <DetailRow label="Total">{hasTotal && formatCurrency(input.total)}</DetailRow>
              </ExpenseSection>

              <ExpenseSection number="03" title="Pembayaran & invoice">
                <FormRow htmlFor="expense-shipping" label="Ongkir + Admin" error={shown.shippingAdmin}>
                  <RupiahInput id="expense-shipping" className={`${FIELD} tabular-nums`} placeholder="0" value={form.shippingAdmin}
                    onValueChange={shippingAdmin => patch({ shippingAdmin })} />
                </FormRow>
                <FormRow htmlFor="expense-discount" label="Discount/Cashback" error={shown.discountCashback}>
                  <RupiahInput id="expense-discount" className={`${FIELD} tabular-nums`} placeholder="0" value={form.discountCashback}
                    aria-invalid={Boolean(shown.discountCashback) || undefined} onValueChange={discountCashback => patch({ discountCashback })} />
                </FormRow>
                <FormRow htmlFor="expense-flow-trigger" label="Flow Transaction" error={shown.flowTransaction}>
                  <AppSelect id="expense-flow" value={form.flowTransaction} onValueChange={flowTransaction => patch({ flowTransaction })}
                    options={toOptions(flowOptions)} placeholder="Pilih sumber dana" showPlaceholderOption={false}
                    disabled={saving} className="gap-0" triggerClassName={FIELD} />
                </FormRow>
                <FormRow htmlFor="expense-invoice" label="Invoice">
                  <StoredFile url={entry.proofUrl} hidden={Boolean(invoice)} />
                  <FileField id="expense-invoice" file={invoice} onChange={setInvoice} accept={PROOF_FILES} maxMb={5} disabled={saving} />
                </FormRow>
                {needsPaymentProof && <FormRow htmlFor="expense-payment-proof" label="Proof Payment from PIC">
                  <StoredFile url={entry.proofPaymentUrl} hidden={Boolean(paymentProof)} />
                  <FileField id="expense-payment-proof" file={paymentProof} onChange={setPaymentProof} accept={PROOF_FILES} maxMb={5} disabled={saving} />
                </FormRow>}
              </ExpenseSection>
            </fieldset>
          </div>
          {error && <p role="alert" className="shrink-0 px-5 pb-2 text-[13px] text-destructive">{error}</p>}
          <DialogFooter className="shrink-0 flex-row flex-wrap items-center gap-2 border-t bg-background px-5 py-3 sm:space-x-0">
            <span className="mr-auto text-[13px] tabular-nums">Total Payment <strong>{hasTotal ? formatCurrency(input.totalPayment) : '—'}</strong></span>
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>Batal</Button>
            <Button type="submit" size="sm" disabled={saving} aria-busy={saving}>{saving && <Loader2 className="animate-spin" />}Simpan</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StoredFile({ url, hidden }: { url: string | null; hidden: boolean }) {
  if (!url || hidden) return null;
  return <a href={url} target="_blank" rel="noreferrer" className="mb-1 inline-block text-[12px] text-muted-foreground underline underline-offset-2 hover:text-foreground">Lihat berkas tersimpan</a>;
}
