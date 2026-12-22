import { useEffect, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { ArrowUpDown, LayoutGrid, List, Plus, Search } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/contexts/AuthContext';
import { canManageRegisterProduct } from '@/lib/permissions';
import { matchesDesign, type Design } from '@/lib/designRegister';
import { listDesigns } from '@/services/designRegister';
import { CreateDesign } from '@/components/RegisterProduct/CreateDesign';
import { DesignCover } from '@/components/RegisterProduct/DesignPhoto';
import { ProductViewer } from '@/components/RegisterProduct/ProductViewer';
import type { AccessLevel } from '@/lib/dashboardAccess';

const columns = [
  ['brand', 'Brand'],
  ['product', 'Nama Desain'],
  ['kodeProduk', 'Kode Produk'],
  ['sampleCode', 'Kode Sample Design'],
  ['mediaCount', 'Media'],
  ['createdAt', 'Date Created'],
  ['pic', 'PIC'],
] as const;
type SortKey = (typeof columns)[number][0];
function options(values: (string | null)[]) {
  return Array.from(new Set(values.filter((v): v is string => !!v)))
    .sort()
    .map((value) => ({ value, label: value }));
}

export function RegisterProductPage({ access = 'full' }: { access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  const canWrite = canManageRegisterProduct(profile.role) && access !== 'view' && access !== 'none';
  const [creating, setCreating] = useState(false);
  const [createdId, setCreatedId] = useState<number>();
  const [rows, setRows] = useState<Design[]>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState('');
  const [pic, setPic] = useState('');
  const [table, setTable] = useState(false);
  const [target, setTarget] = useState<Design>();
  const [sort, setSort] = useState<{ key: SortKey; dir: number }>();
  useEffect(() => {
    let live = true;
    listDesigns()
      .then((data) => {
        if (live) {
          const created = data.find((row) => row.id === createdId);
          if (createdId && !created) throw new Error('Desain belum ditemukan.');
          setRows(created ? [created, ...data.filter((row) => row !== created)] : data);
          setError(false);
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [refresh, createdId]);
  const visible = rows?.filter((row) => matchesDesign(row, query, brand, pic)) ?? [];
  if (sort)
    visible.sort(
      (a, b) =>
        sort.dir *
        String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), 'id', { numeric: true }),
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-3 py-4 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Register Produk</h1>
        <div className="flex items-center gap-2">
          {canWrite && (
            <Button className="rounded-full" onClick={() => setCreating(true)}>
              <Plus />
              Create
            </Button>
          )}
          <ActivityLogButton />
        </div>
      </div>
      {creating && canWrite && (
        <CreateDesign
          close={() => setCreating(false)}
          created={(id) => {
            setCreating(false);
            setQuery('');
            setBrand('');
            setPic('');
            setSort(undefined);
            setTable(false);
            setCreatedId(id);
            setRows(undefined);
            setError(false);
          }}
        />
      )}
      <div className="grid grid-cols-2 gap-2 border-b pb-4 md:flex md:items-center">
        <div className="col-span-2 flex min-w-0 flex-1 gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Cari desain"
              placeholder="Cari nama, brand, atau kode..."
              className="rounded-lg pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button
            size="icon"
            aria-label="Galeri"
            aria-pressed={!table}
            variant={table ? 'outline' : 'default'}
            onClick={() => setTable(false)}
          >
            <LayoutGrid />
          </Button>
          <Button
            size="icon"
            aria-label="Tabel"
            aria-pressed={table}
            variant={table ? 'default' : 'outline'}
            onClick={() => setTable(true)}
          >
            <List />
          </Button>
        </div>
        <AppSelect
          bare
          triggerClassName="w-full md:w-44"
          placeholder="Semua brand"
          options={options((rows ?? []).map((r) => r.brand))}
          value={brand}
          onValueChange={setBrand}
        />
        <AppSelect
          bare
          triggerClassName="w-full md:w-44"
          placeholder="Semua PIC"
          options={options((rows ?? []).map((r) => r.pic))}
          value={pic}
          onValueChange={setPic}
        />
      </div>
      {error ? (
        <div role="alert">
          Gagal memuat register.{' '}
          <Button
            variant="outline"
            onClick={() => {
              setCreatedId(undefined);
              setRefresh((n) => n + 1);
            }}
          >
            Muat ulang
          </Button>
        </div>
      ) : !rows ? (
        'Memuat…'
      ) : !visible.length ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          {rows.length ? 'Produk tidak ditemukan.' : 'Belum ada desain.'}
        </div>
      ) : !table ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 xl:gap-4">
            {visible.map((row) => (
              <Button
                key={`${row.id}-${row.revision}`}
                variant="ghost"
                className="group relative aspect-[4/5] h-auto min-w-0 overflow-hidden rounded-xl p-0 text-left"
                onClick={() => setTarget(row)}
              >
                <DesignCover row={row} />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-3 pb-3 pt-12 text-white">
                  <span className="block truncate text-sm font-semibold md:text-base">{row.product}</span>
                  <span className="block truncate text-xs uppercase tracking-wide">{row.brand}</span>
                  <span className="block truncate text-[11px] text-white/85">
                    {[row.kodeProduk, row.sampleCode].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border-0 [&>div]:overflow-visible">
          <Table className="whitespace-nowrap">
            <TableHeader className="sticky top-0 z-10 bg-[#F2F4F7] dark:bg-card [&_tr]:border-b-[#F0F0F0] [&_th]:h-10 [&_th]:px-3 [&_th]:text-[12px] [&_th]:font-medium [&_th]:text-[#101828] dark:[&_th]:text-foreground">
              <TableRow>
                <TableHead>Foto</TableHead>
                {columns.map(([key, label]) => (
                  <TableHead
                    key={key}
                    aria-sort={sort?.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-0"
                      onClick={() => setSort({ key, dir: sort?.key === key ? -sort.dir : 1 })}
                    >
                      {label}
                      <ArrowUpDown className="opacity-50" />
                    </Button>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:px-3 [&_td]:py-2 [&_td]:text-[12px] [&_td]:font-normal [&_td]:text-neutral-950 dark:[&_td]:text-foreground">
              {visible.map((row, index) => (
                <TableRow
                  key={`${row.id}-${row.revision}`}
                  onClick={() => setTarget(row)}
                  className={`cursor-pointer border-b-[#F0F0F0] hover:bg-[#F2F4F7] dark:hover:bg-muted/40 ${index % 2 === 1 ? 'bg-[#F9FAFA] dark:bg-muted/40' : 'bg-[#FFFFFF] dark:bg-card'}`}
                >
                  <TableCell>
                    <Button
                      variant="ghost"
                      className="relative h-14 w-11 overflow-hidden p-0"
                      aria-label={`Lihat ${row.product}`}
                    >
                      <DesignCover row={row} />
                    </Button>
                  </TableCell>
                  <TableCell>{row.brand}</TableCell>
                  <TableCell>
                    <strong>{row.product}</strong>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-xs font-normal">{row.kodeProduk}</span>
                  </TableCell>
                  <TableCell>{row.sampleCode}</TableCell>
                  <TableCell>{row.mediaCount} media</TableCell>
                  <TableCell className="tabular-nums">
                    {new Date(row.createdAt).toLocaleDateString('id-ID', {
                      timeZone: 'Asia/Jakarta',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </TableCell>
                  <TableCell>{row.pic || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {target && (
        <ProductViewer
          key={target.id}
          row={target}
          canWrite={canWrite}
          canDelete={access === 'full'}
          close={() => {
            setTarget(undefined);
            setCreatedId(undefined);
            setRefresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
