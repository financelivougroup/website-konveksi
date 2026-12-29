import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { PageFooter } from '@/components/Table/PageFooter';
import { ProductionListGrid } from '@/components/Table/ProductionListGrid';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useClientPagination } from '@/hooks/useClientPagination';
import { cn } from '@/lib/utils';

/** Kerangka dialog yang sama dengan ExpenseDialog: kepala dan kaki diam, isinya yang bergulir. */
export function Popup({
  title,
  close,
  busy = false,
  error,
  footer,
  children,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  error?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      {/* Fokus awal di dialognya: tombol pertama bisa jadi Lepas. */}
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        className="flex max-h-[92dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]"
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
          <DialogTitle className="min-w-0 break-words">{title}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
            {children}
          </fieldset>
        </div>
        {error && (
          <p role="alert" className="shrink-0 px-5 pb-2 text-[13px] text-destructive">
            {error}
          </p>
        )}
        {footer && (
          <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t bg-background px-5 py-3 sm:space-x-0">
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
/** Keadaan muat di dalam dialog. */
export function Notice({ error, loading, reload }: { error?: string; loading: boolean; reload: () => void }) {
  return error ? (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-destructive" role="alert">
      {error}
      <Button type="button" size="sm" variant="outline" onClick={reload}>
        Coba lagi
      </Button>
    </div>
  ) : loading ? (
    <Loader2 aria-label="Memuat" className="size-4 animate-spin" />
  ) : null;
}
export function Refresh({ reload, loading }: { reload: () => void; loading: boolean }) {
  return (
    <Button
      variant="outline"
      size="icon"
      className="size-8"
      disabled={loading}
      aria-label="Muat ulang"
      title="Muat ulang"
      onClick={reload}
    >
      <RefreshCw />
    </Button>
  );
}
export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative w-full md:max-w-xs">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 pl-8 text-[12px]"
      />
    </div>
  );
}

const PHONE = '(max-width: 639px)';
function watchPhone(update: () => void) {
  const media = window.matchMedia(PHONE);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}
const numeric = new Set([
  'Saldo awal',
  'Top up',
  'Terpakai',
  'Menurut data',
  'Dicatat',
  'Selisih',
  'Nominal',
  'Keluar',
  'Masuk',
  'Saldo',
  'Pasangan',
  'Sisa setelah cocok',
  'Diskusi',
]);
const wide = new Set(['Keterangan', 'Transaksi', 'Catatan', 'Berkas', 'Nama barang']);
interface RowsProps<T> {
  rows: T[];
  cells: (row: T) => ReactNode[];
  unit: string;
  /** Isi pencarian atau filter; tabel kembali ke halaman 1 saat berubah. */
  resetKey?: string;
}
/** Tabel bersama di layar lebar, kartu di HP. `columns` berisi label dan lebar kolomnya. */
export function Grid<T extends object>({
  columns,
  inline = false,
  ...props
}: RowsProps<T> & { columns: Record<string, number>; inline?: boolean }) {
  const phone = useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches);
  const headers = useMemo(() => Object.keys(columns), [columns]);
  if (phone) return <Cards {...props} headers={headers} inline={inline} />;
  return (
    <div className={cn('flex min-w-0 flex-col', !inline && 'min-h-0 flex-1 pb-2')}>
      <ProductionListGrid
        {...props}
        headers={headers}
        columnWidths={columns}
        numericColumns={numeric}
        inline={inline}
      />
    </div>
  );
}
function Cards<T extends object>({
  headers,
  rows,
  cells,
  unit,
  resetKey,
  inline,
}: RowsProps<T> & { headers: string[]; inline: boolean }) {
  const { page, setPage, pageSize, pageRows, onPageSizeChange } = useClientPagination(rows);
  const [shownKey, setShownKey] = useState(resetKey);
  if (shownKey !== resetKey) {
    setShownKey(resetKey);
    setPage(1);
  }
  return (
    <div className="min-w-0 shrink-0">
      <div className="overflow-hidden rounded-lg border">
        <Table className="block text-xs tabular-nums">
          <TableHeader className="sr-only">
            <TableRow>
              {headers.map((label) => (
                <TableHead key={label}>{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className="block">
            {pageRows.map((row, index) => (
              <TableRow key={`${page}:${index}`} className="grid grid-cols-2 gap-x-3 gap-y-1.5 p-3 even:bg-muted/25">
                {cells(row).map((cell, i) => {
                  const label = headers[i];
                  return (
                    <TableCell
                      key={label}
                      data-label={label === 'Aksi' || (label === 'Bukti' && cell !== '—') ? undefined : label}
                      className={cn(
                        'min-w-0 p-0 [overflow-wrap:anywhere] before:block before:text-muted-foreground before:content-[attr(data-label)]',
                        wide.has(label) && 'col-span-2',
                      )}
                    >
                      {cell}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow className="block">
                <TableCell className="block py-10 text-center text-[13px] text-muted-foreground">
                  Tidak ada data
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <PageFooter
        total={rows.length}
        loaded={pageRows.length}
        unit={unit}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        // Lebar dialog di HP hanya cukup untuk satu baris tanpa pilihan ukuran.
        onPageSizeChange={inline ? undefined : onPageSizeChange}
      />
    </div>
  );
}
