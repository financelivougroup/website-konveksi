import { useEffect, useState, type CSSProperties } from 'react';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { Check, LockKeyhole, MoreVertical, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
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
import { Toggle } from '@/components/ui/toggle';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { sidebarModules } from '@/data/navigation';
import { effectiveRules, type AccessLevel, type Rules } from '@/lib/dashboardAccess';
import { readAccess, saveAccess, type AccessConfig, type RoleDraft } from '@/services/dashboardAccess';

const modules = sidebarModules.filter(group => group.id !== 'sistem');
const entries = modules.flatMap(group => group.items);
const choices = ['full', 'edit', 'view', 'none'] as const;
const pillChoices = ['none', 'view', 'edit'] as const;
const labels = { full: 'Full Access', edit: 'Can Edit', view: 'View Only', none: 'No Access' };
const shortLabels = { none: 'Hide', view: 'View', edit: 'Edit' };
const descriptions = {
  full: 'Semua tindakan yang diizinkan peran dasar.',
  edit: 'Tambah dan ubah sesuai peran, tanpa hapus.',
  view: 'Lihat data tanpa mengubahnya.',
  none: 'Menu dan halaman tidak dapat dibuka.',
};
const palette = ['#f59e0b', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899', '#0ea5e9', '#f97316', '#14b8a6'];
const roleLabel = (role: { id: string; name: string }) => role.id === 'owner' ? 'Owner' : role.name;

type Role = AccessConfig['roles'][number];
type User = AccessConfig['users'][number];
type RoleView = 'role' | 'staff';

const ownerRole: Role = { id: 'owner', base: 'staff', name: 'Owner', system: true, rules: {}, revision: 0 };

function summary(level: AccessLevel = 'full') {
  return labels[level];
}

function draftFor(config: AccessConfig, id: string): RoleDraft {
  const row = config.roles.find(r => r.id === id);
  if (!row) return { id: null, base: 'staff', name: '', revision: 0, rules: {}, members: [] };
  return { id: row.id, base: row.base, name: row.name, revision: row.revision, rules: row.rules,
    members: config.users.filter(u => u.custom === id).map(u => u.id) };
}

export function DashboardAccessPage() {
  const [data, setData] = useState<AccessConfig>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    readAccess().then(result => { if (active) setData(result); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  if (error) return <div role="alert" className="space-y-3 p-6 text-sm"><p>Gagal memuat pengaturan akses.</p><Button onClick={() => location.reload()}>Muat ulang</Button></div>;
  if (!data) return <p role="status" className="p-6 text-sm">Memuat pengaturan akses…</p>;
  return <RoleEditor initial={data} />;
}

function RoleEditor({ initial }: { initial: AccessConfig }) {
  const [data, setData] = useState(initial);
  const [view, setView] = useState<RoleView>('role');
  const [drafts, setDrafts] = useState<Record<string, RoleDraft>>({});
  const [dialogKey, setDialogKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [staffSearch, setStaffSearch] = useState('');

  const bases = data.roles.filter(r => r.system);
  const orderedRoles: Role[] = [
    ownerRole,
    ...data.roles.filter(r => r.system && r.id !== 'owner'),
    ...data.roles.filter(r => r.builtin && !r.system && r.id !== 'owner'),
    ...data.roles.filter(r => !r.system && !r.builtin && r.id !== 'owner'),
  ];
  const colorOf = (id: string) => palette[Math.max(0, orderedRoles.findIndex(r => r.id === id)) % palette.length];
  const gridStyle: CSSProperties = {
    gridTemplateColumns: `140px repeat(${orderedRoles.length}, minmax(155px, 1fr))`,
  };
  const minWidth = Math.max(1070, 140 + orderedRoles.length * 155);

  const getDraft = (key: string) => drafts[key] ?? draftFor(data, key);
  const isDirty = (key: string, draft: RoleDraft) => key === 'new' || !draft.id ||
    JSON.stringify(draft) !== JSON.stringify(draftFor(data, key));
  const dirtyKeys = Object.keys(drafts).filter(key => isDirty(key, drafts[key]));

  function updateDraft(key: string, patch: Partial<RoleDraft>) {
    setDrafts(prev => ({ ...prev, [key]: { ...(prev[key] ?? draftFor(data, key)), ...patch } }));
    setMessage('');
  }

  function roleInfo(role: Role) {
    const draft = getDraft(role.id);
    const system = role.id === 'owner' || !!role.system;
    const base = bases.find(r => r.base === draft.base);
    const inherited: Rules = system ? {} : (drafts[base?.id ?? '']?.rules ?? base?.rules ?? {});
    const effective = role.id === 'owner' ? {} : effectiveRules(inherited, draft.rules);
    return { draft, system, base, inherited, effective };
  }

  function roleMembers(role: Role, draft: RoleDraft) {
    if (role.id === 'owner') return data.users.filter(u => u.base === 'owner');
    const users = data.users.filter(u => u.base === draft.base);
    return role.system ? users : users.filter(u => draft.members.includes(u.id));
  }

  function canSetCell(role: Role, inherited: Rules, moduleId: string, level: AccessLevel) {
    if (busy || role.id === 'owner') return false;
    const available: AccessLevel[] = data.levels?.[moduleId] ?? [...choices];
    if (!available.includes(level)) return false;
    return effectiveRules(inherited, { [moduleId]: level })[moduleId] === level;
  }

  function setCell(role: Role, moduleId: string, level: AccessLevel) {
    const { draft, inherited } = roleInfo(role);
    if (!canSetCell(role, inherited, moduleId, level)) return;
    const ceiling = inherited[moduleId] ?? 'full';
    const rules = { ...draft.rules };
    if (level === ceiling) delete rules[moduleId];
    else rules[moduleId] = level;
    updateDraft(role.id, { rules });
  }

  function openCreate() {
    setDrafts(prev => prev.new ? prev : { ...prev, new: draftFor(data, 'new') });
    setDialogKey('new');
  }

  function cancelRole(key: string) {
    setDrafts(prev => { const next = { ...prev }; delete next[key]; return next; });
    setMessage('');
    setDialogKey(null);
  }

  function cancelAll() {
    setDrafts({});
    setMessage('');
    setDialogKey(null);
  }

  async function saveAll() {
    if (busy) return false;
    const keys = Object.keys(drafts).filter(key => isDirty(key, drafts[key]));
    if (!keys.length) return false;
    setBusy(true);
    setMessage('');
    let fresh = data;
    const remaining: Record<string, RoleDraft> = { ...drafts };
    let ok = true;
    try {
      for (const key of keys) {
        const draft = drafts[key];
        try {
          const result = await saveAccess({ ...draft, name: draft.name.trim() });
          fresh = result.fresh;
          delete remaining[key];
        } catch (e) {
          setMessage(e instanceof Error ? e.message : 'Gagal menyimpan. Muat ulang untuk memeriksa.');
          ok = false;
          break;
        }
      }
    } finally {
      setData(fresh);
      setDrafts(ok ? {} : remaining);
      setBusy(false);
    }
    if (ok) setMessage('Akses tersimpan.');
    return ok;
  }

  function roleForUser(user: User) {
    if (user.custom) return orderedRoles.find(r => r.id === user.custom);
    if (user.base === 'owner') return ownerRole;
    return orderedRoles.find(r => r.id !== 'owner' && r.system && r.base === user.base);
  }

  const staffQuery = staffSearch.trim().toLowerCase();
  const visibleStaff = data.users.filter(u =>
    `${u.name} ${u.username} ${u.department ?? ''}`.toLowerCase().includes(staffQuery));
  const dialogRole = dialogKey ? orderedRoles.find(r => r.id === dialogKey) : undefined;
  const dialogDraft = dialogKey ? getDraft(dialogKey) : null;
  const saveable = dirtyKeys.every(key => getDraft(key).name.trim());

  return <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-white text-slate-900">
    <div className="mx-auto flex h-full min-h-0 w-full min-w-0 max-w-[clamp(1100px,80%,1460px)] flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-[10px] pt-[10px]">
        <h1 className="text-sm font-semibold md:hidden"><MobilePageTitle>Atur Akses</MobilePageTitle></h1>
        <Tabs value={view} onValueChange={value => setView(value as RoleView)}>
          <TabsList className="h-[37px] rounded-full border border-slate-200 bg-slate-100 p-[2px]">
            <TabsTrigger value="staff" className="h-[31px] rounded-full px-3 text-[12px] font-medium text-slate-500 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm">
              Staff <span className="ml-1 text-[10px] text-slate-400">{data.users.length}</span>
            </TabsTrigger>
            <TabsTrigger value="role" className="h-[31px] rounded-full px-3 text-[12px] font-medium text-slate-500 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm">
              Role <span className="ml-1 text-[10px] text-slate-400">{orderedRoles.length}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <ActivityLogButton className="size-8" />
          <Button type="button" variant="outline" size="icon" aria-label="Tambah peran" title="Tambah peran"
            className="size-8 rounded-full border-slate-200 bg-white p-0 shadow-none" onClick={openCreate}>
            <Plus className="size-4" />
          </Button>
        </div>
      </div>

      {view === 'role' ? <div className="min-h-0 flex-1 overflow-auto px-[10px] pb-[10px] pt-3">
        <div style={{ minWidth }}>
          <div className="sticky top-0 z-20 grid h-[58px] items-stretch overflow-clip rounded-[18px] border border-slate-200 bg-white shadow-sm" style={gridStyle}>
            <div className="sticky left-0 z-30 flex items-center rounded-l-[18px] bg-white px-3 text-[11px] font-medium text-slate-500">Akses</div>
            {orderedRoles.map(role => {
              const { draft } = roleInfo(role);
              const count = roleMembers(role, draft).length;
              return <div key={role.id} data-access-role={role.id} className="flex min-w-0 items-center gap-2 border-l border-slate-100 px-3">
                <span className="size-[9px] shrink-0 rounded-full" style={{ backgroundColor: colorOf(role.id) }} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium leading-4 text-slate-900">{roleLabel(role)}</div>
                  <div className="text-[10px] leading-3 text-slate-400">{count} staff</div>
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Detail peran ${roleLabel(role)}`} title="Detail peran"
                  className="size-6 shrink-0 text-slate-400 hover:text-slate-700" onClick={() => setDialogKey(role.id)}>
                  <MoreVertical className="size-3.5" />
                </Button>
              </div>;
            })}
          </div>

          {modules.map(group => <section key={group.id} className="mt-5">
            <h2 className="mb-2 px-1 text-[11px] font-medium text-slate-500">{group.label}</h2>
            <div className="overflow-clip rounded-[18px] border border-slate-200 bg-white">
              {group.items.map(item => <div key={item.id} data-module={item.id} className="grid h-9 items-stretch border-b border-slate-100 last:border-b-0" style={gridStyle}>
                <div className="sticky left-0 z-10 flex items-center bg-white px-3 text-[12px] font-medium text-slate-700">{item.label}</div>
                {orderedRoles.map(role => {
                  const { inherited, effective } = roleInfo(role);
                  const level: AccessLevel = effective[item.id] ?? 'full';
                  const full = level === 'full';
                  const available: AccessLevel[] = data.levels?.[item.id] ?? [...choices];
                  return <div key={role.id} data-role={role.id} className="flex items-center justify-center border-l border-slate-100 px-[7px]">
                    <div role="group" aria-label={`Akses ${item.label} untuk ${roleLabel(role)}`}
                      className="grid h-5 w-full grid-cols-3 rounded-full bg-slate-100 p-[1.5px] ring-1 ring-inset ring-slate-200">
                      {pillChoices.map(choice => {
                        const pressed = choice === 'edit' ? (level === 'edit' || level === 'full') : level === choice;
                        const enabled = canSetCell(role, inherited, item.id, choice);
                        const unavailable = !available.includes(choice);
                        return <Toggle key={choice} pressed={pressed} disabled={!enabled}
                          onPressedChange={() => setCell(role, item.id, choice)}
                          data-level={choice} aria-pressed={pressed}
                          aria-label={`${shortLabels[choice]} · ${item.label} · ${roleLabel(role)}${choice === 'edit' && full ? ' · Full Access' : ''}`}
                          title={choice === 'edit' && full ? 'Full Access — termasuk hapus' : unavailable ? 'Tidak tersedia untuk modul ini.' : shortLabels[choice]}
                          className={cn('relative h-[17px] min-w-0 w-full gap-0 rounded-full px-0 text-[10px] font-medium leading-none hover:bg-white/80 [&_svg]:size-2',
                            pressed
                              ? choice === 'none'
                                ? 'data-[state=on]:bg-[#585b62] data-[state=on]:text-white data-[state=on]:hover:bg-[#585b62]'
                                : choice === 'view'
                                  ? 'data-[state=on]:bg-[#3478f6] data-[state=on]:text-white data-[state=on]:hover:bg-[#3478f6]'
                                  : 'data-[state=on]:bg-[#21a55b] data-[state=on]:text-white data-[state=on]:hover:bg-[#21a55b]'
                              : 'text-slate-500 disabled:opacity-50')}>
                          {choice === 'edit' && full && <ShieldCheck aria-hidden="true" className="absolute left-1 top-1/2 -translate-y-1/2" />}
                          {shortLabels[choice]}
                        </Toggle>;
                      })}
                    </div>
                  </div>;
                })}
              </div>)}
            </div>
          </section>)}
        </div>
      </div> : <div className="min-h-0 flex-1 overflow-y-auto px-[10px] pb-[10px] pt-3">
        <div className="overflow-clip rounded-[18px] border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
            <h2 className="text-[12px] font-medium text-slate-700">Staff ({visibleStaff.length})</h2>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <Input aria-label="Cari staff" placeholder="Cari nama, username, atau departemen" value={staffSearch}
                onChange={e => setStaffSearch(e.target.value)} className="h-8 pl-8 text-[12px] shadow-none" />
            </div>
          </div>
          <Table aria-label="Daftar staff" className="table-fixed text-[12px]">
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead className="h-8 w-[48%] pl-3 text-[11px] font-normal">Staff</TableHead>
              <TableHead className="h-8 w-[24%] text-[11px] font-normal">Departemen</TableHead>
              <TableHead className="h-8 w-[28%] text-[11px] font-normal">Peran</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {visibleStaff.map(u => {
                const role = roleForUser(u);
                return <TableRow key={u.id} className="h-9 border-b border-slate-100 last:border-b-0">
                  <TableCell className="py-1 pl-3"><div className="flex items-center gap-2">
                    <Avatar className="size-6"><AvatarFallback className="bg-blue-50 text-[9px] font-medium text-blue-700">{(u.name || u.username).trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</AvatarFallback></Avatar>
                    <span title={u.username} className="truncate">{u.name || u.username}</span>
                  </div></TableCell>
                  <TableCell className="truncate py-1 text-slate-500">{u.department || '—'}</TableCell>
                  <TableCell className="py-1 pr-2">
                    {role ? <Button type="button" variant="ghost" size="sm" className="h-7 w-full justify-start gap-2 px-1.5 text-[12px] font-normal text-slate-700"
                      aria-label={`Atur peran ${u.name || u.username} · ${roleLabel(role)}`} onClick={() => setDialogKey(role.id)}>
                      <span className="size-[9px] shrink-0 rounded-full" style={{ backgroundColor: colorOf(role.id) }} aria-hidden="true" />
                      <span className="truncate">{roleLabel(role)}</span>
                      <MoreVertical className="ml-auto size-3.5 text-slate-400" />
                    </Button> : <span className="text-slate-400">—</span>}
                  </TableCell>
                </TableRow>;
              })}
              {!visibleStaff.length && <TableRow><TableCell colSpan={3} className="py-8 text-center text-[12px] text-slate-400">{staffQuery ? 'Tidak ada hasil.' : 'Belum ada staff.'}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
      </div>}

      <footer className="flex shrink-0 items-center justify-end gap-2 px-[10px] pb-[10px] pt-2">
        <span className="mr-auto text-[11px] text-slate-500" role="status">{message || (dirtyKeys.length ? 'Perubahan belum disimpan' : '')}</span>
        <Button variant="outline" className="h-8 text-xs" disabled={busy || !dirtyKeys.length} onClick={cancelAll}>Batal</Button>
        <Button className="h-8 bg-blue-600 text-xs text-white hover:bg-blue-700" disabled={busy || !dirtyKeys.length || !saveable} onClick={saveAll}>
          <Check />{busy ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </footer>
    </div>

    {dialogKey && dialogDraft && <RoleDetailsDialog key={dialogKey} role={dialogRole} draftKey={dialogKey} draft={dialogDraft}
      data={data} bases={bases} color={dialogRole ? colorOf(dialogRole.id) : '#94a3b8'} busy={busy} message={message}
      dirty={isDirty(dialogKey, dialogDraft)} staffCount={dialogRole ? roleMembers(dialogRole, dialogDraft).length : 0}
      onChange={patch => updateDraft(dialogKey, patch)} onClose={() => setDialogKey(null)}
      onCancel={() => cancelRole(dialogKey)} onSave={saveAll} />}
  </section>;
}

interface RoleDetailsProps {
  role?: Role;
  draftKey: string;
  draft: RoleDraft;
  data: AccessConfig;
  bases: Role[];
  color: string;
  busy: boolean;
  message: string;
  dirty: boolean;
  staffCount: number;
  onChange: (patch: Partial<RoleDraft>) => void;
  onClose: () => void;
  onCancel: () => void;
  onSave: () => Promise<boolean>;
}

function RoleDetailsDialog({ role, draftKey, draft, data, bases, color, busy, message, dirty, staffCount, onChange, onClose, onCancel, onSave }: RoleDetailsProps) {
  const [tab, setTab] = useState('modules');
  const [current, setCurrent] = useState(() => entries.find(e => e.id === 'sampling')?.id ?? entries[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const owner = role?.id === 'owner';
  const system = owner || !!role?.system;
  const builtin = !!role?.builtin;
  const base = bases.find(r => r.base === draft.base);
  const inherited: Rules = system ? {} : base?.rules ?? {};
  const effective = effectiveRules(inherited, draft.rules);
  const users = data.users.filter(u => u.base === (owner ? 'owner' : draft.base));
  const members = system ? users : users.filter(u => draft.members.includes(u.id));
  const visible = members.filter(u => `${u.name} ${u.username} ${u.department ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const title = owner ? 'Owner' : draft.name || 'Peran baru';
  const available: AccessLevel[] = data.levels?.[current] ?? [...choices];
  const ceiling = inherited[current] ?? 'full';
  const selectedLevel = effective[current] ?? 'full';
  const item = entries.find(e => e.id === current) ?? entries[0];
  const canSet = (level: AccessLevel) => !owner && !busy && available.includes(level) &&
    effectiveRules(inherited, { [current]: level })[current] === level;

  function setLevel(value: string) {
    const level = choices.find(choice => choice === value);
    if (!level || !canSet(level)) return;
    const rules = { ...draft.rules };
    if (level === ceiling) delete rules[current];
    else rules[current] = level;
    onChange({ rules });
  }

  const tabStyle = 'h-9 rounded-none border-b-2 border-transparent px-0 py-0 text-[12px] font-normal text-slate-600 data-[state=active]:border-blue-600 data-[state=active]:bg-transparent data-[state=active]:text-blue-600 data-[state=active]:shadow-none';

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-3xl gap-0 overflow-hidden p-0" showCloseButton>
      <DialogHeader className="gap-1 border-b border-slate-100 px-5 py-4 pr-12">
        <DialogTitle className="flex items-center gap-2 text-[14px] font-semibold text-slate-900">
          <span className="size-[9px] shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
          <span className="truncate">{title}</span>
          <span className="text-[11px] font-normal text-slate-400">{staffCount} staff</span>
        </DialogTitle>
        <DialogDescription className="text-[11px] text-slate-500">
          {owner ? 'Owner terkunci — semua akses penuh.' : system ? 'Peran sistem — anggota mengikuti akun sistem.' : builtin ? `Peran bawaan · basis ${base?.name ?? draft.base}` : 'Atur nama, akses modul, dan anggota peran.'}
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-[70vh] overflow-y-auto px-5 py-3">
        {!system && !builtin && <div className="flex flex-wrap gap-2 pb-3">
          <Input className="min-w-36 flex-1 text-xs" aria-label="Nama peran" maxLength={50} placeholder="Nama peran" value={draft.name} disabled={busy}
            onChange={e => onChange({ name: e.target.value })} />
          <Select value={draft.base} disabled={busy || !!draft.id}
            onValueChange={value => onChange({ base: value as RoleDraft['base'], members: [], rules: {} })}>
            <SelectTrigger className="w-44" aria-label="Peran dasar"><SelectValue /></SelectTrigger>
            <SelectContent>{bases.map(r => <SelectItem key={r.id} value={r.base}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-9 justify-start gap-7 rounded-none bg-transparent p-0">
            <TabsTrigger value="modules" className={tabStyle}>Modul</TabsTrigger>
            <TabsTrigger value="users" className={tabStyle}>Pengguna ({members.length})</TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === 'modules' ? <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(190px,36%)_1fr]">
          <div className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-slate-200 p-2 lg:max-h-[340px]">
            <Input className="h-8 text-xs" aria-label="Cari modul" placeholder="Cari modul" value={query} onChange={e => setQuery(e.target.value)} />
            {modules.map(group => {
              const items = group.items.filter(e => e.label.toLowerCase().includes(query.toLowerCase()));
              return items.length > 0 && <div key={group.id}><h3 className="px-2 py-1.5 text-[11px] font-semibold text-slate-500">{group.label}</h3>
                {items.map(e => <Button key={e.id} type="button" variant={current === e.id ? 'secondary' : 'ghost'} aria-pressed={current === e.id}
                  className="h-8 w-full justify-between px-2 text-[12px] font-normal" onClick={() => setCurrent(e.id)}><span className="truncate">{e.label}</span>
                  <span className="text-[11px] font-normal text-slate-400">{summary(effective[e.id])}</span></Button>)}
              </div>;
            })}
          </div>
          <div className="rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
              <h3 className="text-[12px] font-semibold text-slate-900">{item?.label}</h3>
              <span className="text-[11px] text-slate-400">{owner ? 'Owner · terkunci' : `Batas ${base?.name}: ${summary(ceiling)}`}</span>
            </div>
            <RadioGroup className="gap-1 p-2" aria-label={`Akses ${item?.label}`} value={selectedLevel} onValueChange={setLevel}>
              {choices.map(level => {
                const enabled = canSet(level);
                return <Label key={level} className="flex items-center gap-3 rounded-lg p-2.5 text-[12px] font-normal has-[[data-state=checked]]:bg-slate-50 has-[:disabled]:cursor-default has-[:disabled]:text-slate-400">
                  <RadioGroupItem aria-label={labels[level]} value={level} disabled={!enabled} />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{labels[level]}</span>
                    <span className="text-[11px] leading-4 text-slate-400">{!available.includes(level) ? 'Tidak tersedia untuk modul ini.' : descriptions[level]}</span>
                  </span>
                </Label>;
              })}
            </RadioGroup>
          </div>
        </div> : <div className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
            <h3 className="text-[12px] font-medium text-slate-700">Anggota ({members.length})</h3>
            {system ? <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <Input aria-label="Cari pengguna" placeholder="Cari pengguna" value={search} onChange={e => setSearch(e.target.value)} className="h-8 pl-8 text-xs shadow-none" />
            </div> : <Popover open={adding} onOpenChange={setAdding}>
              <PopoverTrigger asChild><Button type="button" disabled={busy} variant="outline" className="h-8 w-full justify-start gap-2 px-2.5 text-xs font-normal text-slate-500 shadow-none sm:w-64"><Search />Cari dan tambahkan pengguna</Button></PopoverTrigger>
              <PopoverContent align="end" className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput placeholder="Cari nama atau username" className="h-9 text-xs" />
                  <CommandList>
                    <CommandEmpty className="p-4 text-xs">Tidak ada pengguna yang cocok.</CommandEmpty>
                    {users.filter(u => !draft.members.includes(u.id)).map(u => {
                      const assigned = u.custom && u.custom !== draftKey ? data.roles.find(r => r.id === u.custom) : null;
                      return <CommandItem key={u.id} value={`${u.name} ${u.username}`} disabled={busy || !!assigned} className="text-xs" onSelect={() => {
                        if (busy || assigned) return;
                        onChange({ members: [...draft.members, u.id] }); setAdding(false); setSearch('');
                      }}>
                        <span className="min-w-0 truncate">{u.name || u.username}</span>
                        <span className="ml-auto text-slate-400">{assigned ? assigned.name : <Plus className="size-4" />}</span>
                      </CommandItem>;
                    })}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>}
          </div>
          <div className="overflow-clip rounded-xl border border-slate-200">
            <Table aria-label={`Pengguna ${title}`} className="table-fixed text-[12px]">
              <TableHeader><TableRow className="hover:bg-transparent">
                <TableHead className="h-8 w-[56%] pl-3 text-[11px] font-normal">Anggota ({members.length})</TableHead>
                <TableHead className="h-8 text-[11px] font-normal">Departemen</TableHead>
                <TableHead className="w-10 p-0"><span className="sr-only">Aksi</span></TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {visible.map(u => <TableRow key={u.id} className="h-10 border-b border-slate-100 last:border-b-0">
                  <TableCell className="py-1.5 pl-3"><div className="flex items-center gap-2.5">
                    <Avatar className="size-7"><AvatarFallback className="bg-blue-50 text-[10px] font-medium text-blue-700">{(u.name || u.username).trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</AvatarFallback></Avatar>
                    <span title={u.username} className="truncate">{u.name || u.username}</span>
                  </div></TableCell>
                  <TableCell className="break-words py-1.5 text-slate-500">{u.department || '—'}</TableCell>
                  <TableCell className="p-0 text-right">{system ? <LockKeyhole className="ml-auto mr-2 size-3.5 text-slate-400" aria-label="Mengikuti akun sistem" /> :
                    <Button type="button" variant="ghost" size="icon" className="size-8 text-slate-500 hover:text-red-600" disabled={busy} aria-label={`Lepaskan ${u.name} dari ${title}`} onClick={() => onChange({ members: draft.members.filter(id => id !== u.id) })}><Trash2 /></Button>}
                  </TableCell>
                </TableRow>)}
                {!visible.length && <TableRow><TableCell colSpan={3} className="py-8 text-center text-xs text-slate-400">{search ? 'Tidak ada hasil.' : 'Belum ada anggota.'}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </div>}
      </div>

      <DialogFooter className="items-center gap-2 border-t border-slate-100 px-5 py-3">
        <span className="mr-auto text-[11px] text-slate-500" role="status">{message || (dirty ? 'Perubahan belum disimpan' : '')}</span>
        <Button type="button" variant="outline" className="h-8 text-xs" onClick={onCancel}>Batal</Button>
        <Button type="button" className="h-8 bg-blue-600 text-xs text-white hover:bg-blue-700" disabled={busy || owner || !dirty || !draft.name.trim()}
          onClick={async () => { if (await onSave()) onClose(); }}><Check />{busy ? 'Menyimpan…' : 'Simpan'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
