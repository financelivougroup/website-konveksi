import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Plus } from 'lucide-react';
import { ContactAvatar } from './ContactAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { PillTabs } from '@/components/Production/PillTabs';
import { QrAdminLabel, QrLabelPrintButton } from '@/components/Production/QrAdminLabel';
import { cn } from '@/lib/utils';
import '@/components/Production/qrAdminLight.css';

const AVATARS = ['Jingga', 'Hijau', 'Biru', 'Ungu'];
const filters = [{ id: 'all', label: 'ALL' }, { id: 'client', label: 'Client' }, { id: 'tailor', label: 'Penjahit' }, { id: 'supplier', label: 'Supplier' }] as const;
type Kind = Exclude<typeof filters[number]['id'], 'all'>;
type Contact = { name: string; code: string; kind: Kind; avatar?: number; joined?: string; labels?: number; labelCreated?: string };
const kindLabel: Record<Kind, string> = { tailor: 'Penjahit', client: 'Client', supplier: 'Supplier' };
let contacts: Contact[] = [
  { name: 'Iman', code: 'PNJ-01', kind: 'tailor', avatar: 0, joined: '2025-01-05', labels: 100, labelCreated: '05/01/2025 08:00' },
  { name: 'Bu Siti', code: 'PNJ-02', kind: 'tailor', avatar: 1, joined: '2025-01-05', labels: 100, labelCreated: '05/01/2025 08:00' },
  { name: 'Pak Darto', code: 'PNJ-03', kind: 'tailor', avatar: 2, joined: '2025-03-12', labels: 100, labelCreated: '12/03/2025 09:15' },
  { name: 'Mbak Rini', code: 'PNJ-04', kind: 'tailor', avatar: 3, joined: '2025-05-20', labels: 100, labelCreated: '20/05/2025 10:30' },
  { name: 'Cassca', code: 'CSC', kind: 'client' }, { name: 'Livou', code: 'LVU', kind: 'client' },
  { name: 'Supplier demo', code: 'SUP-01', kind: 'supplier' },
];
// Memory only: retain the draft demo roster while moving between sidebar pages.
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getContacts = () => contacts;
function replaceContacts(next: Contact[]) { contacts = next; listeners.forEach(listener => listener()); }

function formatJoinDate(iso: string) { return iso.split('-').reverse().join('/'); }

function AddTailor({ onAdd }: { onAdd: (contact: Contact) => void }) {
  const [open, setOpen] = useState(false);
  const [avatar, setAvatar] = useState('0');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = new FormData(event.currentTarget);
    const name = String(draft.get('name')).trim();
    const code = String(draft.get('code')).trim();
    const joined = String(draft.get('joined'));
    if (!name || !/^[A-Z0-9-]{1,24}$/.test(code) || !joined) { setError('Isi nama, tanggal bergabung, dan kode (huruf kapital, angka, atau tanda hubung).'); return; }
    if (getContacts().some(contact => contact.code === code)) { setError('Kode sudah dipakai.'); return; }
    onAdd({ kind: 'tailor', name, avatar: Number(avatar), code, joined, labels: 0 });
    setOpen(false);
  }

  return <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) { setError(''); setAvatar('0'); } }}>
    <DialogTrigger asChild><Button variant="outline" size="sm"><Plus aria-hidden="true" />Tambah penjahit demo</Button></DialogTrigger>
    <DialogContent data-qr-admin-light className="text-foreground">
      <DialogHeader><DialogTitle>Tambah penjahit demo</DialogTitle><DialogDescription>Kontak demo hanya disimpan selama pratinjau ini.</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-1.5"><Label htmlFor="qr-admin-name">Nama</Label><Input id="qr-admin-name" name="name" required maxLength={80} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5"><Label htmlFor="qr-admin-code">Kode penjahit</Label><Input id="qr-admin-code" name="code" placeholder="PNJ-05" required maxLength={24} /></div>
          <div className="grid gap-1.5"><Label htmlFor="qr-admin-join">Tanggal bergabung</Label><AppDatePicker id="qr-admin-join" name="joined" value="" onChange={() => {}} required /></div>
        </div>
        <div className="space-y-2"><Label id="qr-admin-avatar-label">Avatar</Label><RadioGroup value={avatar} onValueChange={setAvatar} aria-labelledby="qr-admin-avatar-label" className="grid-cols-4 gap-2">
          {AVATARS.map((item, index) => <Label key={item} htmlFor={`qr-admin-avatar-${index}`} className="flex cursor-pointer flex-col items-center gap-2 rounded-md border p-2 text-xs">
            <ContactAvatar name={item} avatar={index} className="size-8" /><RadioGroupItem id={`qr-admin-avatar-${index}`} aria-label={item} value={String(index)} />{item}
          </Label>)}
        </RadioGroup></div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button className="justify-self-end" type="submit">Simpan penjahit demo</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

function TailorLabels({ tailor }: { tailor: Contact }) {
  const [quantity, setQuantity] = useState('100');
  const count = Number(quantity);
  const valid = Number.isSafeInteger(count) && count >= 1 && count <= 1000;
  const label = { title: tailor.name, code: tailor.code };
  return <Card className="space-y-4 p-4" aria-label="Label Penjahit">
    <h2 className="text-sm font-semibold">Label Penjahit</h2>
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-28 flex-1 space-y-1.5"><Label htmlFor="qr-stock-quantity" className="text-xs">Jumlah stiker</Label><Input id="qr-stock-quantity" type="number" min={1} max={1000} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} className="h-9" /></div>
      <QrLabelPrintButton count={valid ? count : 0} labels={() => label} className="h-9" onPrint={() => {
        const now = new Date();
        const time = `${now.toLocaleDateString('id-ID', { dateStyle: 'short' })} ${now.toLocaleTimeString('id-ID', { timeStyle: 'short' }).replace('.', ':')}`;
        replaceContacts(getContacts().map(item => item.code === tailor.code ? { ...item, labelCreated: time, labels: (item.labels ?? 0) + count } : item));
      }}>Buat label baru</QrLabelPrintButton>
    </div>
    <div className="grid grid-cols-2 gap-3" aria-label="Pratinjau stiker penjahit">
      {Array.from({ length: valid ? Math.min(count, 2) : 0 }, (_, index) => <QrAdminLabel key={index} {...label} />)}
    </div>
  </Card>;
}

export default function QrContactDemo() {
  const roster = useSyncExternalStore(subscribe, getContacts);
  const [filter, setFilter] = useState<typeof filters[number]['id']>('tailor');
  const [code, setCode] = useState('PNJ-01');
  const visible = roster.filter(contact => filter === 'all' || filter === contact.kind);
  const selected = visible.find(contact => contact.code === code) ?? visible[0];
  const stats = [
    ['Total Kontak', roster.length, 'client, penjahit, supplier'],
    ['Penjahit', roster.filter(contact => contact.kind === 'tailor').length, 'punya label barcode'],
    ['Client', roster.filter(contact => contact.kind === 'client').length, 'Cassca, Livou'],
    ['Stiker Tercetak', roster.reduce((sum, contact) => sum + (contact.labels ?? 0), 0), 'semua penjahit'],
  ] as const;
  return <section data-qr-admin-light className="flex min-h-0 flex-1 flex-col overflow-auto bg-background px-6 pb-4 pt-4 text-foreground" aria-label="Contact demo QR">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h1 className="text-[17px] font-semibold tracking-tight">Contact</h1><AddTailor onAdd={contact => { replaceContacts([...getContacts(), contact]); setFilter('tailor'); setCode(contact.code); }} /></div>
    <div className="mb-5"><PillTabs items={[...filters]} active={filter} onChange={setFilter} aria-label="Filter Contact" className="[&>button]:h-[34px] [&>button[aria-selected=true]]:bg-accent [&>button[aria-selected=true]]:text-foreground [&>button[aria-selected=true]]:shadow-none" /></div>
    <ResizablePanelGroup orientation="horizontal" className="min-h-[460px] flex-1 md:min-h-0">
      <ResizablePanel defaultSize="32%" minSize="25%" maxSize="50%" className="min-w-0">
        <div className="h-full space-y-2 overflow-y-auto rounded-xl border bg-card p-2.5">
          {visible.map(contact => <Button key={contact.code} variant="outline" onClick={() => setCode(contact.code)} aria-pressed={contact.code === selected?.code} className={cn('h-auto min-h-[84px] w-full items-start justify-start gap-3 whitespace-normal px-3 py-3 text-left', contact.code === selected?.code && 'border-slate-500 bg-accent')}>
            <ContactAvatar name={contact.name} avatar={contact.avatar} className="mt-0.5 size-10" />
            <span className="grid min-w-0 flex-1 gap-0.5"><span className="truncate text-sm font-semibold">{contact.name}</span><span className="text-xs text-muted-foreground">{contact.code}</span>{contact.labelCreated && <span className="text-[11px] text-muted-foreground">Label dibuat {contact.labelCreated}</span>}</span>
            <Badge className="hidden bg-emerald-100 px-2 text-[10px] text-emerald-900 hover:bg-emerald-100 md:inline-flex">{kindLabel[contact.kind]}</Badge>
          </Button>)}
        </div>
      </ResizablePanel>
      <ResizableHandle withHandle className="mx-2" />
      <ResizablePanel defaultSize="68%" minSize="45%" className="min-w-0">
        <div className="h-full space-y-4 overflow-y-auto pl-2">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{stats.map(([title, total, context]) => <Card key={title} className="min-w-0 space-y-1 p-3.5"><p className="text-xs font-semibold">{title}</p><p className="text-2xl font-semibold tabular-nums text-blue-700">{total}</p><p className="text-[11px] text-muted-foreground">{context}</p></Card>)}</div>
          {selected && <Card className="flex items-center gap-4 p-4"><ContactAvatar name={selected.name} avatar={selected.avatar} className="size-16" /><div className="min-w-0 space-y-1"><h2 className="break-words text-base font-semibold">{selected.name}</h2><p className="text-xs text-muted-foreground">{selected.code}{selected.joined && ` · terdaftar ${formatJoinDate(selected.joined)}`}</p></div></Card>}
          {selected?.kind === 'tailor' && <TailorLabels key={selected.code} tailor={selected} />}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  </section>;
}
