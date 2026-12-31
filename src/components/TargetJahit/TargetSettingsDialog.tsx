import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import { FormRow } from '@/components/Expense/ExpenseRows';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { notify } from '@/lib/notify';
import { fetchTargetLeaveTypes, saveTargetLeaveType, type TargetLeaveType } from '@/services/targetLeave';

export function TargetSettingsDialog({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<TargetLeaveType[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const code = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const duplicate = items?.some(item => item.code === code);
  const invalid = !/^[A-Z][A-Z0-9_]{0,63}$/.test(code);

  async function reload(change?: TargetLeaveType) {
    setBusy(true);
    setError('');
    try {
      if (change) await saveTargetLeaveType(change);
      const rows = await fetchTargetLeaveTypes();
      if (change && !rows.some(row => row.code === change.code && row.enabled === change.enabled && row.name === change.name)) {
        throw new Error('Hasil penyimpanan berbeda. Muat ulang pengaturan.');
      }
      setItems(rows);
      if (change) {
        if (!items?.some(item => item.code === change.code)) setName('');
        notify.success('Pengaturan target tersimpan.');
      }
    } catch (reason) {
      setItems(null);
      setError(reason instanceof Error ? reason.message : 'Pengaturan belum terkonfirmasi.');
    } finally {
      if (change) onChanged();
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (busy) return;
    setOpen(next);
    if (next) { setName(''); setItems(null); void reload(); }
  }}>
    <DialogTrigger asChild><Button variant="outline" size="sm"><Settings2 />Pengaturan Target</Button></DialogTrigger>
    <DialogContent showCloseButton={!busy} className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto]">
      <DialogHeader>
        <DialogTitle>Pengaturan Target</DialogTitle>
        <DialogDescription>Jenis izin aktif mengurangi target Rp penjahit mulai hari ini (WIB).</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto px-1" aria-busy={busy}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {items?.map(item => <div key={item.code} className="flex items-center justify-between gap-3 border-b py-3 text-sm">
          <span className="min-w-0 break-words">{item.name}</span>
          <Switch aria-label={item.name} checked={item.enabled} disabled={busy}
            onCheckedChange={enabled => void reload({ ...item, enabled })} />
        </div>)}
        {items && <form id="target-leave-add" onSubmit={event => {
          event.preventDefault();
          if (!busy && !invalid && !duplicate) void reload({ name: name.trim(), code, enabled: true });
        }}>
          <FormRow label="Jenis izin baru" htmlFor="target-leave-name"
            error={duplicate ? 'Jenis izin sudah ada.' : name.trim() && invalid ? 'Awali dengan huruf. Maksimal 64 karakter.' : undefined}>
            <Input id="target-leave-name" maxLength={64} disabled={busy} value={name} onChange={event => setName(event.target.value)} />
          </FormRow>
        </form>}
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Tutup</Button>
        {items ? <Button type="submit" form="target-leave-add" disabled={busy || invalid || duplicate}>Tambah</Button>
          : <Button disabled={busy} onClick={() => void reload()}>Muat ulang</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
