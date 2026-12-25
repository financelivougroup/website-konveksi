import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DetailRow, FormRow } from '@/components/Expense/ExpenseRows';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ExpenseEntry } from '@/lib/expenseEntries';
import { friendlyError } from '@/lib/friendlyError';
import { formatCurrency } from '@/lib/utils';
import * as expenseSvc from '@/services/expenseEntries';

interface AttachReceiptDialogProps {
  entry: ExpenseEntry;
  onClose: () => void;
  onDone: (message: string) => void;
}

/**
 * Lampirkan, ganti, atau lepas invoice tanpa membuka form penuh. Berkas lama
 * dihapus setelah yang baru tersimpan, dan kegagalan pembersihannya tidak
 * membatalkan perubahan.
 */
export function AttachReceiptDialog({ entry, onClose, onDone }: AttachReceiptDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function store(proofPath: string | null, proofUrl: string | null) {
    const { error: updateError } = await expenseSvc.update(entry.id, { ...entry, proofPath, proofUrl });
    if (updateError) {
      if (proofPath) await expenseSvc.removeProofObject(proofPath).catch(() => undefined);
      setError(friendlyError(updateError, 'Invoice gagal disimpan.'));
      setSaving(false);
      return false;
    }
    if (entry.proofPath) await expenseSvc.removeProofObject(entry.proofPath).catch(() => undefined);
    return true;
  }

  async function save() {
    if (!file || saving) return;
    setSaving(true);
    setError('');
    const uploaded = await expenseSvc.uploadProof(entry.id, file);
    if (uploaded.error || !uploaded.path || !uploaded.url) {
      setError(friendlyError(uploaded.error, 'Invoice gagal diunggah.'));
      setSaving(false);
      return;
    }
    if (await store(uploaded.path, uploaded.url)) onDone('Invoice tersimpan.');
  }

  async function detach() {
    if (saving) return;
    setSaving(true);
    setError('');
    if (await store(null, null)) onDone('Invoice dilepas dari catatan.');
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="gap-3 sm:max-w-[480px]">
        <DialogHeader className="pr-8 text-left"><DialogTitle className="min-w-0 break-words">Invoice · {entry.vendorName || entry.namaBarang}</DialogTitle></DialogHeader>
        <div className="divide-y divide-border/60">
          <DetailRow label="Total Payment">{formatCurrency(entry.totalPayment)}</DetailRow>
          {entry.proofUrl && <DetailRow label="Tersimpan">
            <a href={entry.proofUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">Lihat berkas</a>
          </DetailRow>}
          <FormRow htmlFor="attach-receipt-file" label={entry.proofUrl ? 'Ganti dengan' : 'Invoice'}>
            <FileField id="attach-receipt-file" file={file} onChange={setFile} accept="image/jpeg,image/png,image/webp" maxMb={5} disabled={saving} />
          </FormRow>
        </div>
        {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
        <DialogFooter className="flex-row flex-wrap justify-end gap-2 sm:space-x-0">
          {entry.proofUrl && <Button type="button" size="sm" variant="outline" className="mr-auto text-destructive" disabled={saving} onClick={() => void detach()}>Lepas invoice</Button>}
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>Batal</Button>
          <Button type="button" size="sm" disabled={!file || saving} aria-busy={saving} onClick={() => void save()}>{saving && <Loader2 className="animate-spin" />}Simpan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
