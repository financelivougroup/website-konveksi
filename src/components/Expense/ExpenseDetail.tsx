import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { DetailRow, ExpenseSection } from '@/components/Expense/ExpenseRows';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDate } from '@/lib/dateFormat';
import { shownPic } from '@/lib/expenseList';
import type { ExpenseEntry } from '@/lib/expenseEntries';
import { formatCurrency } from '@/lib/utils';

/** Detail satu catatan biaya, hanya dibaca. Tindakannya ada di kaki dialog. */
export function ExpenseDetail({ entry, actions, onClose }: { entry: ExpenseEntry; actions?: ReactNode; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      {/* Fokus awal di dialognya: tombol pertama di sini adalah Hapus. */}
      <DialogContent aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }} className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
          <DialogTitle className="min-w-0 break-words">{entry.vendorName || entry.namaBarang || 'Catatan biaya'}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-4">
          <ExpenseSection number="01" title="Tanggal & penerima">
            <DetailRow label="Date Invoice">{entry.entryDate && formatDate(entry.entryDate)}</DetailRow>
            <DetailRow label={entry.staffId === null ? 'Vendor' : 'Karyawan'}>{entry.vendorName}</DetailRow>
            <DetailRow label="PIC">{shownPic(entry.pic)}</DetailRow>
          </ExpenseSection>
          <ExpenseSection number="02" title="Kategori & rincian barang">
            <DetailRow label="Division">{entry.typeName}</DetailRow>
            <DetailRow label="Main Category">{entry.mainCategoryName}</DetailRow>
            <DetailRow label="Sub Category">{entry.subCategoryName}</DetailRow>
            <DetailRow label="Item">{entry.itemName}</DetailRow>
            <DetailRow label="Nama Barang">{entry.namaBarang}</DetailRow>
            <DetailRow label="Jumlah">{entry.quantity.toLocaleString('id-ID')}</DetailRow>
            <DetailRow label="Harga/Item">{formatCurrency(entry.unitPrice)}</DetailRow>
            <DetailRow label="Total">{formatCurrency(entry.total)}</DetailRow>
          </ExpenseSection>
          <ExpenseSection number="03" title="Pembayaran & invoice">
            <DetailRow label="Ongkir + Admin">{formatCurrency(entry.shippingAdmin)}</DetailRow>
            <DetailRow label="Discount/Cashback">{formatCurrency(entry.discountCashback)}</DetailRow>
            <DetailRow label="Total Payment" strong>{formatCurrency(entry.totalPayment)}</DetailRow>
            <DetailRow label="Flow Transaction">{entry.flowTransaction}</DetailRow>
            <DetailRow label="Invoice">{entry.proofUrl && <FileLink url={entry.proofUrl} />}</DetailRow>
            {entry.proofPaymentUrl && <DetailRow label="Proof Payment from PIC"><FileLink url={entry.proofPaymentUrl} /></DetailRow>}
          </ExpenseSection>
        </div>
        {actions && <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t bg-background px-5 py-3 sm:space-x-0">{actions}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

function FileLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 underline underline-offset-2">
      Lihat berkas<ExternalLink className="size-3.5" aria-hidden="true" />
    </a>
  );
}
