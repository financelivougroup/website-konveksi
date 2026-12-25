import { useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectValue, SelectTrigger } from '@/components/ui/select';
import { accountRoles, manageAccount, type AccountRole } from '@/services/adminAccounts';
import type { AccessConfig } from '@/services/dashboardAccess';

export type AccountTarget = 'new' | AccessConfig['users'][number];
export function AccountDialog({ target, close, saved }: {
  target: AccountTarget; close: () => void; saved: (id: string) => void;
}) {
  const [role, setRole] = useState<AccountRole>('staff');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = target === 'new';
  if (!creating && target.base === 'owner') return null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get('password') ?? '');
    if (password !== fields.get('confirm')) return setError('Konfirmasi password tidak sama.');
    if (password.trim().length < 12 || new TextEncoder().encode(password).length > 72) return setError('Password minimal 12 karakter dan maksimal 72 byte.');
    const displayName = String(fields.get('displayName') ?? '').trim();
    const username = String(fields.get('username') ?? '').trim();
    if (creating && !displayName) return setError('Nama wajib diisi.');
    setBusy(true);
    setError('');
    try {
      const id = await manageAccount(target === 'new' ? { action: 'create', displayName, username, role, password }
        : { action: 'reset', userId: target.id, password });
      form.reset();
      saved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Akun belum terkonfirmasi.');
      setBusy(false);
    }
  }
  const title = creating ? 'Buat Akun' : 'Reset Password';
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm">
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription className={creating ? 'sr-only' : 'text-xs'}>{creating ? 'Akun non-Owner' : `${target.name} · @${target.username}`}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <fieldset disabled={busy} className="grid gap-3 [&_input]:h-9 [&_label]:text-xs">
          {creating && <>
            <Label className="grid gap-1.5">Nama<Input name="displayName" required maxLength={80} autoComplete="off" /></Label>
            <Label className="grid gap-1.5">Username<Input name="username" required pattern="[a-z][a-z0-9_]{2,39}" title="3–40 karakter, awali dengan huruf kecil, gunakan huruf kecil, angka atau garis bawah" autoCapitalize="none" autoComplete="off" /></Label>
            <div className="grid gap-1.5"><Label htmlFor="account-role">Peran</Label>
              <Select value={role} disabled={busy} onValueChange={value => setRole(value as AccountRole)}>
                <SelectTrigger id="account-role" className="h-9 w-full capitalize"><SelectValue /></SelectTrigger>
                <SelectContent>{accountRoles.map(value => <SelectItem key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </>}
          <Label className="grid gap-1.5">{creating ? 'Password' : 'Password baru'}<Input type="password" required placeholder="Minimal 12 karakter" name="password" minLength={12} maxLength={72} autoComplete="new-password" /></Label>
          <Label className="grid gap-1.5">Konfirmasi password<Input type="password" required name="confirm" autoComplete="new-password" /></Label>
        </fieldset>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter><Button size="sm" variant="outline" type="button" disabled={busy} onClick={close}>Batal</Button>
          <Button size="sm" type="submit" disabled={busy}>{busy ? 'Menyimpan…' : title}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
