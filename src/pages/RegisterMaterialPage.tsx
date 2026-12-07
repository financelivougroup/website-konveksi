import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, RefreshCw, Search } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as catalog from '@/services/materialCatalog';
import type { MaterialCatalogRow } from '@/services/materialCatalog';

const emptyDraft = { materialId: '', name: '', category: '', unit: '', active: true };
export function RegisterMaterialPage() {
  const { profile } = useAuth();
  const canRead = ['owner', 'inventory', 'finance', 'staff', 'supervisor'].includes(profile.role);
  const canManage = ['owner', 'inventory', 'finance'].includes(profile.role);
  const [rows, setRows] = useState<MaterialCatalogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<MaterialCatalogRow | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const request = ++generation.current;
    if (canRead) void catalog.list({ includeInactive: true }).then(result => {
      if (cancelled || request !== generation.current) return;
      if (result.error) setError(result.error.message);
      else setRows(result.data);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [canRead]);

  async function refresh() {
    if (busy.current) return;
    const request = ++generation.current;
    setLoading(true); setError(null);
    const result = await catalog.list({ includeInactive: true });
    if (request !== generation.current) return;
    if (result.error) setError(result.error.message);
    else { setRows(result.data); setNeedsReload(false); }
    setLoading(false);
  }
  function edit(row: MaterialCatalogRow | null) {
    if (!canManage || busy.current || needsReload) return;
    setTarget(row); setDraft(row ? { materialId: row.materialId, name: row.name, category: row.category, unit: row.unit, active: row.active } : { ...emptyDraft });
    setSaveError(null); setOpen(true);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canManage || busy.current || needsReload) return;
    if (!draft.materialId || draft.materialId !== draft.materialId.trim() || !draft.name.trim() || !draft.category.trim() || !draft.unit.trim()) {
      setSaveError('Semua field wajib diisi. Material ID tidak boleh diawali/diakhiri spasi.'); return;
    }
    busy.current = true; setSaving(true); setSaveError(null);
    const result = await catalog.save({ ...draft, id: target?.id ?? null, materialId: target?.materialId ?? draft.materialId, expectedRevision: target?.revision ?? null });
    busy.current = false; setSaving(false);
    if (result.error) {
      setSaveError(`Simpan belum terverifikasi: ${result.error.message}. Tutup dan muat ulang katalog sebelum mencoba lagi; periksa apakah material sudah tersimpan.`);
      setNeedsReload(true); return;
    }
    generation.current++;
    setRows(previous => previous.some(row => row.id === result.data.id) ? previous.map(row => row.id === result.data.id ? result.data : row) : [...previous, result.data]);
    setOpen(false);
  }
  const query = search.trim().toLocaleLowerCase('id-ID');
  const visible = rows.filter(row => (includeInactive || row.active) && [row.materialId, row.name, row.category, row.unit].some(value => value.toLocaleLowerCase('id-ID').includes(query)));
  if (!canRead) return <p role="alert" className="p-4 text-sm text-destructive">Akses Register Material tidak tersedia.</p>;
  return <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-lg font-semibold">Register Material</h1>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Muat ulang material" disabled={loading || saving} onClick={() => void refresh()}><RefreshCw className="size-4" /></Button>
        {canManage && <Button size="sm" disabled={loading || saving || needsReload} onClick={() => edit(null)}><Plus className="mr-1 size-4" />Tambah Material</Button>}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-4">
      <div className="relative w-64"><Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" /><Input aria-label="Cari material" placeholder="Cari material..." value={search} onChange={event => setSearch(event.target.value)} className="h-8 rounded-lg pl-8 text-xs shadow-none" /></div>
      <div className="flex items-center gap-2"><Switch id="material-inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} /><Label htmlFor="material-inactive">Tampilkan nonaktif</Label></div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">Gagal memuat material: {error}</p>}
    {needsReload && !open && <p role="alert" className="text-sm text-destructive">Muat ulang katalog dan periksa material sebelum menyimpan lagi.</p>}
    <div className="flex-1 min-h-0 overflow-auto rounded-md border"><Table>
      <TableHeader><TableRow><TableHead>Material ID</TableHead><TableHead>Nama Material</TableHead><TableHead>Kategori</TableHead><TableHead>Satuan</TableHead><TableHead>Status</TableHead>{canManage && <TableHead className="w-16"><span className="sr-only">Aksi</span></TableHead>}</TableRow></TableHeader>
      <TableBody>{loading ? <TableRow><TableCell colSpan={canManage ? 6 : 5}>Memuat material...</TableCell></TableRow> : visible.length === 0 ? <TableRow><TableCell colSpan={canManage ? 6 : 5} className="text-center text-muted-foreground">Tidak ada material.</TableCell></TableRow> : visible.map(row => <TableRow key={row.id}>
        <TableCell>{row.materialId}</TableCell><TableCell>{row.name}</TableCell><TableCell>{row.category}</TableCell><TableCell>{row.unit}</TableCell><TableCell><Badge variant={row.active ? 'secondary' : 'outline'}>{row.active ? 'Aktif' : 'Nonaktif'}</Badge></TableCell>
        {canManage && <TableCell><Button size="icon" variant="ghost" aria-label={`Edit ${row.materialId}`} disabled={saving || needsReload} onClick={() => edit(row)}><Pencil className="size-4" /></Button></TableCell>}
      </TableRow>)}</TableBody>
    </Table></div>
    <Dialog open={open && canManage} onOpenChange={value => { if (!busy.current) setOpen(value); }}>
      <DialogContent onEscapeKeyDown={event => { if (busy.current) event.preventDefault(); }} onPointerDownOutside={event => { if (busy.current) event.preventDefault(); }}>
        <DialogHeader><DialogTitle>{target ? 'Edit Material' : 'Tambah Material'}</DialogTitle><DialogDescription>Identitas katalog material, tanpa pencatatan stok. Material ID tetap setelah disimpan.</DialogDescription></DialogHeader>
        <form onSubmit={event => void submit(event)} className="space-y-4">
          {(['materialId', 'name', 'category', 'unit'] as const).map(key => <div key={key} className="space-y-2"><Label htmlFor={`material-${key}`}>{({ materialId: 'Material ID', name: 'Nama Material', category: 'Kategori', unit: 'Satuan' })[key]}</Label><Input id={`material-${key}`} required value={draft[key]} disabled={saving || needsReload || (key === 'materialId' && target !== null)} onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))} /></div>)}
          <div className="flex items-center gap-2"><Switch id="material-active" checked={draft.active} disabled={saving || needsReload} onCheckedChange={active => setDraft(previous => ({ ...previous, active }))} /><Label htmlFor="material-active">Aktif</Label></div>
          {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Tutup</Button><Button type="submit" disabled={saving || needsReload || !canManage}>{saving ? 'Menyimpan...' : 'Simpan'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
