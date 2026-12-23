import { useEffect, useRef, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { RefreshCw, Search } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as catalog from '@/services/materialCatalog';
import type { MaterialRegisterRow } from '@/services/materialCatalog';
import type { AccessLevel } from '@/lib/dashboardAccess';

const formatQty = (value: number) => value.toLocaleString('id-ID', { maximumFractionDigits: 3 });
const formatRupiah = (value: number | null) => value == null ? '—' : `Rp ${value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
const searchText = (row: MaterialRegisterRow) => [
  row.name, row.category, row.unit, formatQty(row.qty), formatRupiah(row.avgPrice), formatRupiah(row.totalValue),
  formatQty(row.usedQty), formatRupiah(row.usedValue), formatQty(row.remainingQty), formatRupiah(row.remainingValue),
].join(' ').toLocaleLowerCase('id-ID');

export function RegisterMaterialPage({ access = 'full' }: { access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  const canRead = access !== 'none' && ['owner', 'inventory', 'finance', 'staff', 'supervisor'].includes(profile.role);
  const [rows, setRows] = useState<MaterialRegisterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const request = ++generation.current;
    if (canRead) void catalog.listRegister().then(result => {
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
    busy.current = true;
    setLoading(true); setError(null);
    const result = await catalog.listRegister();
    busy.current = false;
    if (request !== generation.current) return;
    if (result.error) setError(result.error.message);
    else setRows(result.data);
    setLoading(false);
  }

  const query = search.trim().toLocaleLowerCase('id-ID');
  const visible = rows.filter(row => searchText(row).includes(query));
  if (!canRead) return <p role="alert" className="p-4 text-sm text-destructive">Akses Register Material tidak tersedia.</p>;
  return <div className="flex min-h-0 flex-1 flex-col gap-4 px-3 py-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-lg font-semibold"><MobilePageTitle>Register Material</MobilePageTitle></h1>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Muat ulang material" disabled={loading} onClick={() => void refresh()}><RefreshCw className="size-4" /></Button>
        <ActivityLogButton />
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-4">
      <div className="relative w-64"><Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" /><Input aria-label="Cari material" placeholder="Cari material..." value={search} onChange={event => setSearch(event.target.value)} className="h-8 rounded-lg pl-8 text-xs shadow-none" /></div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">Gagal memuat material: {error}</p>}
    {/* Template FINAL manual (tanpa mengubah ui/table global): header #F2F4F7/#101828 font-medium 12px h-10 px-3 sticky; zebra genap #F9FAFA + separator #F0F0F0; body 12px font-normal neutral-950. */}
    <div className="flex-1 min-h-0 overflow-auto rounded-lg border-0"><Table>
      <TableHeader className="sticky top-0 z-10 bg-[#F2F4F7] dark:bg-card [&_tr]:border-b-[#F0F0F0] [&_th]:h-10 [&_th]:px-3 [&_th]:text-[12px] [&_th]:font-medium [&_th]:text-[#101828] dark:[&_th]:text-foreground"><TableRow className="border-b-[#F0F0F0] hover:bg-transparent dark:hover:bg-transparent"><TableHead>Nama Material</TableHead><TableHead>Kategori</TableHead><TableHead>Satuan</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Harga/Qty</TableHead><TableHead className="text-right">Total Nilai</TableHead><TableHead className="text-right">Terpakai Qty</TableHead><TableHead className="text-right">Terpakai Nilai</TableHead><TableHead className="text-right">Sisa Qty</TableHead><TableHead className="text-right">Sisa Nilai</TableHead></TableRow></TableHeader>
      <TableBody className="[&_td]:px-3 [&_td]:py-2 [&_td]:text-[12px] [&_td]:font-normal [&_td]:text-neutral-950 dark:[&_td]:text-foreground">{loading ? <TableRow><TableCell colSpan={10}>Memuat material...</TableCell></TableRow> : visible.length === 0 ? <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground">Tidak ada material.</TableCell></TableRow> : visible.map((row, index) => <TableRow key={row.id} className={`border-b-[#F0F0F0] hover:bg-[#F2F4F7] dark:hover:bg-muted/40 ${index % 2 === 1 ? 'bg-[#F9FAFA] dark:bg-muted/40' : 'bg-[#FFFFFF] dark:bg-card'}`}>
        <TableCell>{row.name}</TableCell><TableCell>{row.category || '—'}</TableCell><TableCell>{row.unit}</TableCell><TableCell className="text-right tabular-nums">{formatQty(row.qty)}</TableCell><TableCell className="text-right tabular-nums">{formatRupiah(row.avgPrice)}</TableCell><TableCell className="text-right tabular-nums">{formatRupiah(row.totalValue)}</TableCell><TableCell className="text-right tabular-nums">{formatQty(row.usedQty)}</TableCell><TableCell className="text-right tabular-nums">{formatRupiah(row.usedValue)}</TableCell><TableCell className="text-right tabular-nums">{formatQty(row.remainingQty)}</TableCell><TableCell className="text-right tabular-nums">{formatRupiah(row.remainingValue)}</TableCell>
      </TableRow>)}</TableBody>
    </Table></div>
  </div>;
}
