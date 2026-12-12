import { useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { uploadToR2 } from '@/services/r2Storage';
import type { WorkOrder } from '@/types/pipeline';
import { randomUuid } from '@/lib/utils';

export interface CuttingEvidence { evidencePath: string; executionDate: string; executionPic: string; quantity: number }
export function CuttingEvidenceDialog({ workOrder, onClose, onSave, defaultDate}: { defaultDate?: string; 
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
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent><DialogHeader><DialogTitle>Actual Cutting · {workOrder.warna} / {workOrder.size}</DialogTitle></DialogHeader>
    <Label>Actual Cutting (pcs)<Input type="number" min={1} step={1} disabled={busy} value={quantity} onChange={event => setQuantity(event.target.value)} /></Label>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Label className="min-w-0 space-y-2">PIC pelaksanaan<Input value={pic} disabled={busy} onChange={event => setPic(event.target.value)} /></Label>
      <Label className="min-w-0 space-y-2">Tanggal pelaksanaan<AppDatePicker id="cutting-evidence-date" aria-label="Tanggal pelaksanaan" disabled={busy} value={date} onChange={setDate} /></Label>
    </div>
    <Label>Foto bukti<Input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => setFile(event.target.files?.[0] ?? null)} /></Label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <p className="text-xs text-muted-foreground">Foto wajib berhasil diunggah; tidak menerima URL ketikan. Jika penyimpanan gagal, periksa hasil yang sudah tersimpan sebelum retry.</p>
    <Button disabled={busy} onClick={() => { void submit(); }}>{busy ? 'Menyimpan…' : 'Simpan realisasi'}</Button>
  </DialogContent></Dialog>;
}
