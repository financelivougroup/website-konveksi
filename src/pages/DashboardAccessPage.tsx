import { useEffect, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { Check, ChevronLeft, LockKeyhole, Plus, Search, ShieldCheck, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandInput, CommandItem, CommandList, CommandEmpty } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { sidebarModules } from '@/data/navigation';
import { effectiveRules, type AccessLevel, type Rules } from '@/lib/dashboardAccess';
import { readAccess, saveAccess, type AccessConfig, type RoleDraft } from '@/services/dashboardAccess';

const modules = sidebarModules.filter(group => group.id !== 'sistem');
const entries = modules.flatMap(group => group.items);
const choices = ['full', 'edit', 'view', 'none'] as const;
const labels = { full: 'Full Access', edit: 'Can Edit', view: 'View Only', none: 'No Access' };
const descriptions = {
  full: 'Semua tindakan yang diizinkan peran dasar.',
  edit: 'Tambah dan ubah sesuai peran, tanpa hapus.',
  view: 'Lihat data tanpa mengubahnya.',
  none: 'Menu dan halaman tidak dapat dibuka.',
};

function summary(level: AccessLevel = 'full') {
  return labels[level];
}

function draftFor(config: AccessConfig, id: string): RoleDraft {
  const row = config.roles.find(r => r.id === id);
  if (!row) return { id:null, base:'staff', name:'', revision:0, rules:{}, members:[] };
  return { id:row.id, base:row.base, name:row.name, revision:row.revision, rules:row.rules,
    members:config.users.filter(u => u.custom === id).map(u => u.id) };
}

export function DashboardAccessPage() {
  const [data,setData] = useState<AccessConfig>();
  const [error,setError] = useState(false);
  useEffect(() => {
    let active = true;
    readAccess().then(result => { if (active) setData(result); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  if (error) return <div role="alert" className="space-y-3 p-6 text-sm"><p>Gagal memuat pengaturan akses.</p><Button onClick={() => location.reload()}>Muat ulang</Button></div>;
  if (!data) return <p role="status" className="p-6 text-sm">Memuat pengaturan akses…</p>;
  return <RoleEditor initial={data} />;
}

function RoleEditor({ initial }: {initial: AccessConfig}) {
  const [data,setData] = useState(initial);
  const [selected,setSelected] = useState(initial.roles[0].id);
  const [draft,setDraft] = useState(() => draftFor(initial,selected));
  const [current,setCurrent] = useState('sampling');
  const [query,setQuery] = useState('');
  const [tab,setTab] = useState('modules');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const owner = selected === 'owner';
  const system = owner || data.roles.some(r => r.id === selected && r.system);
  const builtin = data.roles.some(r => r.id === selected && r.builtin);
  const bases = data.roles.filter(r => r.system);
  const base = bases.find(r => r.base === draft.base);
  const inherited: Rules = system ? {} : base?.rules ?? {};
  const effective = effectiveRules(inherited,draft.rules);
  const users = data.users.filter(u => u.base === (owner ? 'owner' : draft.base));
  const members = system ? users : users.filter(u => draft.members.includes(u.id));
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const visible = members.filter(u => `${u.name} ${u.username} ${u.department ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const dirty = !owner && (!draft.id || JSON.stringify(draft) !== JSON.stringify(draftFor(data,selected)));
  const title = owner ? 'Owner' : draft.name || 'Peran baru';
  // Before the levels rollout, only Sampling supports View Only and full is implicit.
  const available: AccessLevel[] = data.levels?.[current] ?? [...choices];
  const ceiling = inherited[current] ?? 'full';
  const selectedLevel = effective[current] ?? 'full';
  const canSet = (level: AccessLevel) => !owner && !busy && available.includes(level) &&
    effectiveRules(inherited, { [current]: level })[current] === level;
  const item = entries.find(e => e.id === current)!;
  const update = (patch: Partial<RoleDraft>) => { setDraft({ ...draft,...patch }); setMessage(''); };
  function setLevel(value: string) {
    const level = choices.find(choice => choice === value);
    if (!level || !canSet(level)) return;
    const rules = { ...draft.rules };
    if (level === ceiling) delete rules[current];
    else rules[current] = level;
    update({ rules });
  }
  function select(id:string) {
    if (busy || (dirty && !window.confirm('Buang perubahan yang belum disimpan?'))) return;
    setSelected(id); setDraft(draftFor(data,id)); setTab('modules'); setMessage(''); setQuery(''); setSearch(''); setAdding(false);
  }
  async function save() {
    if (busy || !dirty) return;
    setBusy(true); setMessage('');
    try {
      const { fresh,saved } = await saveAccess({ ...draft,name:draft.name.trim() });
      setData(fresh); setSelected(saved); setDraft(draftFor(fresh,saved)); setMessage('Akses tersimpan.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Gagal menyimpan. Muat ulang untuk memeriksa.'); }
    finally { setBusy(false); }
  }
  const tabStyle = 'h-11 rounded-none border-b-2 border-transparent px-0 py-0 text-[13px] font-normal text-slate-600 data-[state=active]:border-blue-600 data-[state=active]:bg-transparent data-[state=active]:text-blue-600 data-[state=active]:shadow-none';
  const roleButton = (id:string,label:string) => <Button key={id} variant={selected === id ? 'secondary' : 'ghost'}
    aria-pressed={selected === id} className="h-9 shrink-0 justify-start gap-2 overflow-hidden rounded-md px-3 text-[13px] font-normal aria-pressed:bg-blue-50 aria-pressed:text-blue-700 md:h-10 md:w-full" onClick={() => select(id)}>
    {id === 'owner' ? <ShieldCheck /> : <Users />}<span className="truncate">{label}</span>
  </Button>;
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-[13px]">
    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3 md:px-5 md:py-4">
      <h1 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="size-5" />Atur Akses</h1>
      <ActivityLogButton />
    </div>
    <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[224px_minmax(0,1fr)] md:grid-rows-1 xl:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="flex shrink-0 min-w-0 items-center gap-1 overflow-x-auto border-b p-2.5 md:block md:overflow-y-auto md:border-b-0 md:border-r md:px-4 md:py-3">
        <h2 className="hidden whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground md:block">Peran sistem</h2>
        {roleButton('owner','Owner')}{bases.map(r => roleButton(r.id,r.name))}
        {data.roles.filter(r => r.builtin && !r.system).map(r => roleButton(r.id,r.name))}
        <h2 className="hidden whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground md:mt-4 md:block md:border-t">Peran khusus</h2>
        {data.roles.filter(r => !r.system && !r.builtin).map(r => roleButton(r.id,r.name))}
        <Button variant="ghost" className="h-9 shrink-0 justify-start gap-2 overflow-hidden rounded-md px-3 text-[13px] font-normal aria-pressed:bg-blue-50 aria-pressed:text-blue-700 md:h-10 md:w-full" onClick={() => select('new')}><Plus /><span className="truncate">Tambah peran</span></Button>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b px-4 md:px-6">
          {system || builtin ? null : <div className="flex flex-wrap gap-2 pt-3">
            <Input className="min-w-36 flex-1 text-xs md:text-[13px]" aria-label="Nama peran" maxLength={50} placeholder="Nama peran" value={draft.name} disabled={busy} onChange={e => update({ name:e.target.value })} />
            <Select value={draft.base} disabled={busy || !!draft.id} onValueChange={value => update({ base:value as RoleDraft['base'],members:[],rules:{} })}>
              <SelectTrigger className="w-44" aria-label="Peran dasar"><SelectValue /></SelectTrigger>
              <SelectContent>{bases.map(r => <SelectItem key={r.id} value={r.base}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-11 justify-start gap-7 rounded-none bg-transparent p-0">
              <TabsTrigger value="modules" className={tabStyle}>Modul</TabsTrigger>
              <TabsTrigger value="users" className={tabStyle}>Pengguna ({members.length})</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {tab === 'modules' ? <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(270px,40%)_1fr] lg:grid-rows-1">
          <div className="max-h-56 shrink-0 space-y-2 overflow-y-auto border-b p-3 lg:max-h-none lg:border-b-0 lg:border-r">
            <Input className="h-8 text-xs md:text-[13px]" aria-label="Cari modul" placeholder="Cari modul" value={query} onChange={e => setQuery(e.target.value)} />
            {modules.map(group => {
              const items = group.items.filter(e => e.label.toLowerCase().includes(query.toLowerCase()));
              return items.length > 0 && <div key={group.id}><h3 className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{group.label}</h3>
                {items.map(e => <Button key={e.id} variant={current === e.id ? 'secondary' : 'ghost'} aria-pressed={current === e.id}
                  className="w-full justify-between px-2 text-[13px]" onClick={() => setCurrent(e.id)}><span className="truncate">{e.label}</span>
                  <span className="text-xs font-normal text-muted-foreground">{summary(effective[e.id])}</span></Button>)}
              </div>;
            })}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-4">
            <div className="rounded-xl border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <h3 className="font-semibold">{item.label}</h3>
                <span className="text-xs text-muted-foreground">{owner ? 'Owner · terkunci' : `Batas ${base?.name}: ${summary(ceiling)}`}</span>
              </div>
              <RadioGroup className="gap-1 p-2" aria-label={`Akses ${item.label}`} value={selectedLevel} onValueChange={setLevel}>
                {choices.map(level => {
                  const enabled = canSet(level);
                  return <Label key={level} className="flex items-center gap-3 rounded-lg p-3 text-[13px] font-normal has-[[data-state=checked]]:bg-muted has-[:disabled]:cursor-default has-[:disabled]:text-muted-foreground">
                    <RadioGroupItem aria-label={labels[level]} value={level} disabled={!enabled} />
                    <span className="grid gap-1">
                      <span className="font-medium">{labels[level]}</span>
                      <span className="text-xs leading-4 text-muted-foreground">{!available.includes(level) ? 'Tidak tersedia untuk modul ini.' : descriptions[level]}</span>
                    </span>
                  </Label>;
                })}
              </RadioGroup>
            </div>
          </div>
        </div> : <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 pt-5">
            <div className="flex min-w-0 items-center gap-2">
              <Button variant="ghost" size="icon" className="-ml-1 size-7" aria-label="Kembali ke modul" onClick={() => setTab('modules')}><ChevronLeft /></Button>
              <h2 className="truncate text-[14px] font-medium">Pengguna · {title}</h2>
            </div>
            {system ? <div className="relative w-full sm:w-72">
              <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
              <Input aria-label="Cari pengguna" placeholder="Cari pengguna" value={search} onChange={e=>setSearch(e.target.value)} className="h-8 pl-8 text-xs shadow-none md:text-[13px]" />
            </div> : <Popover open={adding} onOpenChange={setAdding}>
              <PopoverTrigger asChild><Button disabled={busy} variant="outline" className="h-8 w-full justify-start gap-2 px-2.5 text-xs font-normal text-muted-foreground shadow-none sm:w-72"><Search />Cari dan tambahkan pengguna</Button></PopoverTrigger>
              <PopoverContent align="end" className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput placeholder="Cari nama atau username" className="h-9 text-xs" />
                  <CommandList>
                    <CommandEmpty className="p-4 text-xs">Tidak ada pengguna yang cocok.</CommandEmpty>
                    {users.filter(u => !draft.members.includes(u.id)).map(u => {
                      const assigned = u.custom && u.custom !== selected ? data.roles.find(r => r.id === u.custom) : null;
                      return <CommandItem key={u.id} value={`${u.name} ${u.username}`} disabled={busy || !!assigned} className="text-xs" onSelect={() => {
                        if (busy || assigned) return;
                        update({members:[...draft.members,u.id]}); setAdding(false); setSearch('');
                      }}>
                        <span className="min-w-0 truncate">{u.name || u.username}</span>
                        <span className="ml-auto text-muted-foreground">{assigned ? assigned.name : <Plus className="size-4" />}</span>
                      </CommandItem>;
                    })}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>}
          </div>
          <Table aria-label={`Pengguna ${title}`} className="table-fixed text-[13px]">
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead className="h-9 w-[56%] pl-0 text-xs font-normal">Anggota ({members.length})</TableHead>
              <TableHead className="h-9 text-xs font-normal">Departemen</TableHead>
              <TableHead className="w-10 p-0"><span className="sr-only">Aksi</span></TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {visible.map(u => <TableRow key={u.id} className="h-[50px] border-b border-slate-100 last:border-b">
                <TableCell className="py-2 pl-0"><div className="flex items-center gap-2.5">
                  <Avatar className="size-8"><AvatarFallback className="bg-blue-50 text-[11px] font-medium text-blue-700">{(u.name || u.username).trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</AvatarFallback></Avatar>
                  <span title={u.username} className="truncate">{u.name || u.username}</span>
                </div></TableCell>
                <TableCell className="break-words py-2 text-muted-foreground">{u.department || '—'}</TableCell>
                <TableCell className="p-0 text-right">{system ? <LockKeyhole className="ml-auto mr-2 size-3.5 text-slate-400" aria-label="Mengikuti akun sistem" /> :
                  <Button variant="ghost" size="icon" className="size-8 text-slate-500 hover:text-red-600" disabled={busy} aria-label={`Lepaskan ${u.name} dari ${title}`} onClick={() => update({members:draft.members.filter(id => id !== u.id)})}><Trash2 /></Button>}
                </TableCell>
              </TableRow>)}
              {!visible.length && <TableRow><TableCell colSpan={3} className="py-8 text-center text-xs text-muted-foreground">{search ? 'Tidak ada hasil.' : 'Belum ada anggota.'}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>}
      </div>
    </div>
    <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
      <span className="mr-auto text-xs" role="status">{message || (dirty ? 'Perubahan belum disimpan' : '')}</span>
      <Button variant="outline" className="h-8 text-xs" disabled={busy || !dirty} onClick={() => { const id = draft.id ?? bases[0].id; setSelected(id); setDraft(draftFor(data,id)); setMessage(''); }}>Batal</Button>
      <Button className="h-8 bg-blue-600 text-xs text-white hover:bg-blue-700" disabled={busy || !dirty || !draft.name.trim()} onClick={save}><Check />{busy ? 'Menyimpan…' : 'Simpan'}</Button>
    </footer>
  </section>;
}