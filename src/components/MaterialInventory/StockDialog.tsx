import { useRef, useState } from 'react';
import { AppSelect } from '@/components/AppSelect';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { countStock, decideCount, move, type MaterialBalance } from '@/services/materialInventory';
import { movementLabels, qty, retryKeys, stockChange, stockLimit, type Count } from './inventory';

export type StockTask = { lot: MaterialBalance } & (
  | { mode: 'move' | 'count' }
  | { mode: 'decision'; count: Count; approve: boolean }
);

interface Props {
  task: StockTask;
  close: () => void;
  saved: (message: string) => void;
}

export function StockDialog({ task, close, saved }: Props) {
  const { lot } = task;
  const [kind, setKind] = useState(lot.orderId ? 'RESERVE' : 'RETURN_CLIENT');
  const [raw, setRaw] = useState('');
  const [memo, setMemo] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [keyFor] = useState(retryKeys);
  const count = task.mode === 'count';
  const decision = task.mode === 'decision';
  const change = stockChange(lot, count ? 'COUNT' : kind, raw, memo);
  const reasonRequired = count || kind === 'WASTE' || kind === 'RETURN_CLIENT';
  const validQty = stockChange(lot, count ? 'COUNT' : kind, raw, 'valid') !== null;
  const title = decision ? (task.approve ? 'Setujui' : 'Tolak') + ' stok opname' : count ? 'Ajukan stok opname' : 'Catat mutasi';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || (!decision && !change)) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      if (decision) {
        const result = await decideCount({ id: task.count.id, approve: task.approve });
        if (result.data !== true) throw result.error;
        saved(task.approve ? 'Stok opname disetujui.' : 'Stok opname ditolak.');
      } else if (change && 'expected' in change && change.expected !== undefined) {
        const result = await countStock({ ...change, id: keyFor(change) });
        if (result.data !== true) throw result.error;
        saved('Stok opname diajukan.');
      } else if (change && change.kind) {
        const result = await move({ ...change, actionKey: keyFor(change) });
        if (!result.data) throw result.error;
        saved('Mutasi tersimpan.');
      }
    } catch {
      setError('Belum terkonfirmasi. Coba lagi atau muat ulang untuk memeriksa stok.');
      busy.current = false;
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy.current) close(); }}>
    <DialogContent showCloseButton={!saving} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="break-words">{lot.owner} · {lot.material} · Lot {lot.lot} · Order {lot.orderId ?? '—'}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4 text-sm" onSubmit={submit}>
        {decision ? <div className="space-y-2 break-words">
          <p>Stok sistem: {qty(task.count.expected)} {lot.unit} · Fisik: {qty(task.count.actual)} {lot.unit}</p>
          <p>Alasan: {task.count.reason}</p>
        </div> : <>
          {!count && <AppSelect id="stock-kind" label="Jenis mutasi" value={kind} disabled={saving}
            options={Object.entries(movementLabels).map(([value, label]) => ({ value, label, disabled: !lot.orderId && value !== 'RETURN_CLIENT' }))}
            onValueChange={value => { setKind(value); setRaw(''); setMemo(''); setError(''); }} />}
          <div className="space-y-2">
            <Label htmlFor="stock-qty">{count ? `Stok fisik (sistem: ${qty(lot.onHand)} ${lot.unit})` : `Jumlah (maks. ${qty(stockLimit(lot, kind))} ${lot.unit})`}</Label>
            <Input id="stock-qty" inputMode="decimal" required disabled={saving} value={raw} aria-invalid={!!raw && !validQty}
              onChange={event => { setRaw(event.target.value); setError(''); }} />
            {raw && !validQty && <p className="text-xs text-destructive">{count
              ? `Masukkan jumlah berbeda dari stok sistem, minimal ${qty(lot.reserved)} ${lot.unit}.`
              : 'Jumlah harus positif dan tidak melebihi batas.'}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="stock-note">{reasonRequired ? 'Alasan (wajib)' : 'Catatan'}</Label>
            <Input id="stock-note" required={reasonRequired} maxLength={1000} disabled={saving} value={memo}
              onChange={event => { setMemo(event.target.value); setError(''); }} />
          </div>
        </>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>Batal</Button>
          <Button type="submit" disabled={saving || (!decision && !change)}>{saving ? 'Menyimpan…' : error ? 'Coba lagi' : title}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
