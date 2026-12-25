import { useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { FileField } from '@/components/Upload/FileField';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { uploadToR2 } from '@/services/r2Storage';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';
import type { WorkOrder } from '@/types/pipeline';
import { randomUuid } from '@/lib/utils';

export interface CuttingEvidence { evidencePath: string; executionDate: string; executionPic: string; quantity: number }
export function CuttingEvidenceDialog({ workOrder, onClose, onSave, defaultDate, people }: { defaultDate?: string;
  people: readonly Pick<RegisterPenjahitRow, 'picPenjahit'>[];
  workOrder: WorkOrder; onClose: () => void; onSave: (value: CuttingEvidence) => Promise<void>;
}) {
  const [quantity, setQuantity] = useState('');
  const [pic, setPic] = useState('');
  const [date, setDate] = useState(defaultDate ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const uploaded = useRef<{ file: File; path: string } | null>(null);
  const picNames = Array.from(new Set(people.map(person => person.picPenjahit.trim()).filter(Boolean)));
  async function submit() {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    try {
      const qty = Number(quantity);
      if (!Number.isSafeInteger(qty) || qty <= 0 || !pic.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Qty bulat positif, PIC dan tanggal eksekusi wajib.');
      if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Foto JPG/PNG/WebP maksimal 10 MB wajib diunggah.');
      if (!uploaded.current || uploaded.current.file !== file) {
        const path = `${workOrder.sourceOrderId}/cutting/${workOrder.id}/${randomUuid()}.${file.type.split('/')[1]}`;
        const result = await uploadToR2({ logicalBucket: 'product-photos', path, file });
        if (result.error) throw result.error;
        uploaded.current = { file, path };
      }
      await onSave({ quantity: qty, executionPic: pic.trim(), executionDate: date, evidencePath: uploaded.current.path });
      onClose();
    } catch (failure) { setError((failure as { message?: string }).message ?? 'Cutting gagal. Muat ulang hasil sebelum retry.'); }
    finally { guard.current = false; setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="sm:max-w-[480px]">
      <DialogHeader><DialogTitle>Actual Cutting · {workOrder.warna} / {workOrder.size}</DialogTitle></DialogHeader>
      <div className="space-y-3.5">
        <div className="space-y-1.5">
          <Label htmlFor="cutting-evidence-quantity">Actual Cutting (pcs)</Label>
          <Input id="cutting-evidence-quantity" type="number" min={1} step={1} disabled={busy} value={quantity} onChange={event => setQuantity(event.target.value)} />
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="cutting-evidence-pic">PIC pelaksanaan</Label>
            <Select value={pic || undefined} onValueChange={setPic} disabled={busy}>
              <SelectTrigger id="cutting-evidence-pic" aria-label="PIC pelaksanaan">
                <SelectValue placeholder="Pilih PIC" />
              </SelectTrigger>
              <SelectContent>
                {picNames.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                {pic && !picNames.includes(pic) && <SelectItem value={pic}>{pic}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="cutting-evidence-date">Tanggal pelaksanaan</Label>
            <AppDatePicker id="cutting-evidence-date" aria-label="Tanggal pelaksanaan" disabled={busy} value={date} onChange={setDate} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cutting-evidence-photo">Foto bukti</Label>
          <FileField id="cutting-evidence-photo" file={file} onChange={setFile} accept="image/jpeg,image/png,image/webp" maxMb={10} disabled={busy} />
        </div>
        {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>Batal</Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => { void submit(); }}>{busy ? 'Menyimpan…' : 'Simpan realisasi'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
