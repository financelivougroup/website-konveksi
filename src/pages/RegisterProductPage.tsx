import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ImageOff, Pencil, RefreshCw, Search } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate } from '@/lib/dateFormat';
import { canManageRegisterProduct, REGISTER_PRODUCT_EDIT_HINT } from '@/lib/permissions';
import {
  clientLabel,
  clientOptions,
  KODE_TERTUNDA_HINT,
  NO_APPROVAL_LABEL,
  parseClientId,
  sortByApprovalDate,
} from '@/lib/registerProduct';
import * as registerClient from '@/services/registerClient';
import type { RegisterClientRow } from '@/services/registerClient';
import { list, update } from '@/services/clientProducts';
import type { ClientProduct } from '@/services/clientProducts';

/**
 * Register Product — daftar produk yang lahir dari sampling yang sudah
 * di-approve. TIDAK ada tambah produk manual dan tidak ada input tanggal
 * approve: keduanya berasal dari data sampling.
 *
 * Aturan tampilan:
 * - Urut tanggal approve, approve paling awal = P001.
 * - Kode, nama, client, dan tanggal approve read-only. Edit hanya kategori,
 *   PIC, dan foto (foto masih nonaktif karena Worker R2 belum aktif).
 * - Flag `kode_tertunda` dari server ditampilkan sebagai peringatan; UI tidak
 *   menebak status kode sendiri.
 */

interface ProductDraft {
  kategori: string;
  pic: string;
}

const emptyDraft: ProductDraft = { kategori: '', pic: '' };

function nullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

type LoadedProducts =
  | { data: ClientProduct[]; error: null }
  | { data: null; error: Error };

/** IO + parse untuk satu kali muat; dipanggil dari effect lewat callback async. */
async function loadRows(filter: string): Promise<LoadedProducts> {
  const parsed = filter === '' ? null : parseClientId(filter);
  if (filter !== '' && parsed === null) return { data: null, error: new Error('Filter client tidak valid.') };
  const result = await list(parsed);
  if (result.error) {
    return { data: null, error: result.error instanceof Error ? result.error : new Error(result.error.message) };
  }
  return { data: sortByApprovalDate(result.data), error: null };
}

export function RegisterProductPage() {
  const { profile } = useAuth();
  const canWrite = canManageRegisterProduct(profile.role);

  const [clients, setClients] = useState<RegisterClientRow[]>([]);
  const [clientsError, setClientsError] = useState<string | null>(null);
  const [rows, setRows] = useState<ClientProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<ClientProduct | null>(null);
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void registerClient.fetchAll().then(result => {
      if (cancelled) return;
      if (result.error) setClientsError(result.error.message);
      else setClients(result.data ?? []);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const request = ++generation.current;
    void loadRows(clientFilter).then(result => {
      if (cancelled || request !== generation.current) return;
      if (result.error) setError(result.error.message);
      else {
        setRows(result.data);
        setError(null);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [clientFilter]);

  async function reload() {
    const request = ++generation.current;
    setLoading(true);
    setError(null);
    const result = await loadRows(clientFilter);
    if (request !== generation.current) return;
    if (result.error) setError(result.error.message);
    else {
      setRows(result.data);
      setError(null);
    }
    setLoading(false);
  }

  function changeClientFilter(value: string) {
    setLoading(true);
    setError(null);
    setClientFilter(value);
  }

  function resetFilters() {
    setSearch('');
    if (clientFilter === '') {
      setError(null);
      return;
    }
    changeClientFilter('');
  }

  function edit(row: ClientProduct) {
    if (!canWrite || busy.current || needsReload) return;
    setTarget(row);
    setDraft({ kategori: row.kategori ?? '', pic: row.pic ?? '' });
    setSaveError(null);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || busy.current || needsReload || !target) return;
    const payload = {
      id: target.id,
      kategori: nullable(draft.kategori),
      pic: nullable(draft.pic),
      // Foto belum bisa diunggah (Worker R2 belum aktif); nilai lama dipertahankan.
      foto_url: target.foto_url,
    };
    busy.current = true;
    setSaving(true);
    setSaveError(null);
    const result = await update(payload);
    busy.current = false;
    setSaving(false);
    if (result.error) {
      setSaveError(`Simpan belum terverifikasi: ${result.error.message}. Muat ulang daftar dan periksa produk sebelum mencoba lagi.`);
      setNeedsReload(true);
      return;
    }
    setRows(previous => sortByApprovalDate(previous.map(row => (row.id === result.data.id ? result.data : row))));
    setOpen(false);
  }

  const clientMap = useMemo(() => clientOptions(clients), [clients]);
  const query = search.trim().toLocaleLowerCase('id-ID');
  const visible = rows.filter(row => {
    if (query === '') return true;
    const namaClient = clientLabel(row.client_id, clients) ?? '';
    return [row.kode_produk, row.nama_produk, row.kategori ?? '', row.pic ?? '', namaClient, row.status ?? '']
      .some(value => value.toLocaleLowerCase('id-ID').includes(query));
  });
  const filtered = search.trim() !== '' || clientFilter !== '';
  const columnCount = canWrite ? 8 : 7;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Register Product</h1>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            Produk terdaftar dari sampling yang sudah di-approve. Kode produk (P001, P002, …) diterbitkan
            otomatis mengikuti tanggal approve — approve paling awal mendapat nomor paling kecil — dan tidak
            dapat diubah dari halaman ini. Tidak ada penambahan produk manual.
          </p>
        </div>
        <Button variant="outline" size="sm" aria-label="Muat ulang produk" disabled={loading || saving} onClick={() => void reload()}>
          <RefreshCw className={`mr-1 size-4 ${loading ? 'animate-spin' : ''}`} />Muat ulang
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Cari produk"
            placeholder="Cari nama atau kode produk…"
            value={search}
            onChange={event => setSearch(event.target.value)}
            className="h-8 rounded-lg pl-8 text-xs shadow-none"
          />
        </div>
        <AppSelect
          id="register-product-client"
          label="Client / Brand"
          className="w-full sm:w-64"
          value={clientFilter}
          onValueChange={changeClientFilter}
          options={clientMap}
          placeholder="Semua client"
        />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>Reset filter</Button>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-destructive">Gagal memuat produk: {error}</p>}
      {clientsError && <p role="alert" className="text-sm text-destructive">Gagal memuat daftar client: {clientsError}</p>}
      {!canWrite && (
        <p className="text-xs text-muted-foreground">{REGISTER_PRODUCT_EDIT_HINT} Anda hanya dapat melihat daftar ini.</p>
      )}
      {needsReload && !open && (
        <p role="alert" className="text-sm text-destructive">Muat ulang daftar dan periksa produk sebelum menyimpan lagi.</p>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-lg border-0">
        <Table>
          {/* Template FINAL manual (tanpa mengubah ui/table global): header #F2F4F7/#101828 font-medium 12px h-10 px-3 sticky; zebra genap #F9FAFA + separator horizontal #F0F0F0; body 12px font-normal neutral-950. */}
          <TableHeader className="sticky top-0 z-10 bg-[#F2F4F7] dark:bg-card [&_tr]:border-b-[#F0F0F0] [&_th]:h-10 [&_th]:px-3 [&_th]:text-[12px] [&_th]:font-medium [&_th]:text-[#101828] dark:[&_th]:text-foreground">
            <TableRow className="border-b-[#F0F0F0] hover:bg-transparent dark:hover:bg-transparent">
              <TableHead className="w-36">Kode Produk</TableHead>
              <TableHead>Nama Produk</TableHead>
              <TableHead>Client / Brand</TableHead>
              <TableHead className="w-36">Tanggal Approve</TableHead>
              <TableHead>PIC</TableHead>
              <TableHead className="w-20">Foto</TableHead>
              <TableHead className="w-28">Status</TableHead>
              {canWrite && <TableHead className="w-16"><span className="sr-only">Aksi</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody className="[&_td]:px-3 [&_td]:py-2 [&_td]:text-[12px] [&_td]:font-normal [&_td]:text-neutral-950 dark:[&_td]:text-foreground">
            {loading ? (
              <TableRow><TableCell colSpan={columnCount}>Memuat produk…</TableCell></TableRow>
            ) : visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columnCount} className="py-8 text-center text-muted-foreground">
                  {filtered
                    ? 'Tidak ada produk yang cocok dengan filter.'
                    : 'Belum ada produk dari sampling approved. Approve design sampling terlebih dahulu — produk akan muncul di sini beserta kodenya.'}
                </TableCell>
              </TableRow>
            ) : visible.map((row, index) => {
              const namaClient = clientLabel(row.client_id, clients);
              return (
                <TableRow key={row.id} className={`border-b-[#F0F0F0] hover:bg-[#F2F4F7] dark:hover:bg-muted/40 ${index % 2 === 1 ? 'bg-[#F9FAFA] dark:bg-muted/40' : 'bg-[#FFFFFF] dark:bg-card'}`}>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <span className="font-mono text-xs font-normal">{row.kode_produk}</span>
                      {row.kode_tertunda && (
                        <Badge
                          variant="outline"
                          className="gap-1 whitespace-nowrap border-amber-500 bg-amber-50 text-amber-800"
                          title={row.kode_tertunda_alasan ?? KODE_TERTUNDA_HINT}
                        >
                          <AlertTriangle className="size-3" aria-hidden="true" />Kode tertunda
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="font-normal">{row.nama_produk}</TableCell>
                  <TableCell>{namaClient ?? `Client #${row.client_id}`}</TableCell>
                  <TableCell className="tabular-nums">
                    {row.tanggal_approve
                      ? formatDate(row.tanggal_approve)
                      : <span className="text-xs text-muted-foreground">{NO_APPROVAL_LABEL}</span>}
                  </TableCell>
                  <TableCell>{row.pic ?? '—'}</TableCell>
                  <TableCell>
                    {row.foto_url
                      ? <img src={row.foto_url} alt={`Foto ${row.nama_produk}`} className="size-8 rounded border object-cover" />
                      : <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Upload foto belum tersedia: Worker R2 belum aktif."><ImageOff className="size-3.5" aria-hidden="true" />—</span>}
                  </TableCell>
                  <TableCell>
                    {row.status ? <Badge variant="secondary" className="whitespace-nowrap">{row.status}</Badge> : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  {canWrite && (
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Edit ${row.kode_produk}`}
                        disabled={saving || needsReload}
                        onClick={() => edit(row)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <p className="text-xs text-muted-foreground">
        {visible.length} produk ditampilkan, diurutkan dari tanggal approve. Produk tanpa tanggal approve
        ditampilkan paling bawah dengan status “{NO_APPROVAL_LABEL}”, bukan tanggal tebakan.
      </p>

      <Dialog open={open && canWrite && target !== null} onOpenChange={value => { if (!busy.current) setOpen(value); }}>
        <DialogContent
          onEscapeKeyDown={event => { if (busy.current) event.preventDefault(); }}
          onPointerDownOutside={event => { if (busy.current) event.preventDefault(); }}
        >
          <DialogHeader>
            <DialogTitle>Edit {target?.kode_produk ?? 'Produk'}</DialogTitle>
            <DialogDescription>
              Hanya kategori, PIC, dan foto yang dapat diubah. Kode produk, nama produk, client, dan tanggal
              approve adalah identitas dari sampling approved dan read-only.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={event => void submit(event)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="product-kode">Kode Produk</Label>
              <Input id="product-kode" readOnly aria-readonly="true" value={target?.kode_produk ?? ''} className="bg-muted font-mono" />
              <p className="text-xs text-muted-foreground">Diterbitkan server dari tanggal approve design sampling. Tidak dapat diubah.</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="product-nama">Nama Produk</Label>
                <Input id="product-nama" readOnly aria-readonly="true" value={target?.nama_produk ?? ''} className="bg-muted" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="product-client">Client / Brand</Label>
                <Input
                  id="product-client"
                  readOnly
                  aria-readonly="true"
                  value={target ? (clientLabel(target.client_id, clients) ?? `Client #${target.client_id}`) : ''}
                  className="bg-muted"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Tanggal Approve</Label>
              <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                {target?.tanggal_approve ? formatDate(target.tanggal_approve) : NO_APPROVAL_LABEL}
              </p>
              <p className="text-xs text-muted-foreground">Berasal dari data sampling; tidak dapat diinput manual di form produk.</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="product-kategori">Kategori</Label>
                <Input
                  id="product-kategori"
                  value={draft.kategori}
                  disabled={saving || needsReload}
                  onChange={event => setDraft(previous => ({ ...previous, kategori: event.target.value }))}
                  placeholder="Opsional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="product-pic">PIC</Label>
                <Input
                  id="product-pic"
                  value={draft.pic}
                  disabled={saving || needsReload}
                  onChange={event => setDraft(previous => ({ ...previous, pic: event.target.value }))}
                  placeholder="Opsional"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="product-foto">Foto</Label>
              <div className="flex items-center gap-2">
                <Button
                  id="product-foto"
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled
                  title="Upload foto belum tersedia: Worker R2 belum aktif."
                >
                  <ImageOff className="mr-1 size-4" />Upload foto
                </Button>
                <span className="text-xs text-muted-foreground">
                  Dinonaktifkan — penyimpanan foto (Worker R2) belum aktif.
                </span>
              </div>
            </div>

            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Tutup</Button>
              <Button type="submit" disabled={saving || needsReload || !canWrite}>
                {saving ? 'Menyimpan…' : 'Simpan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
