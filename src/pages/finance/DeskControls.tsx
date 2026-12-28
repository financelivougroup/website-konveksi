import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, RefreshCw } from 'lucide-react';
export function Popup({
  title,
  close,
  busy,
  children,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] max-w-[min(95vw,760px)] grid-cols-1 overflow-auto text-xs max-sm:gap-3 max-sm:p-3 sm:max-w-[min(95vw,760px)]"
      >
        <DialogTitle className="break-words pr-7">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Notice({ error, loading, reload }: { error?: string; loading?: boolean; reload?: () => void }) {
  return error ? (
    <div className="text-destructive" role="alert">
      {error}{' '}
      {reload && (
        <Button size="sm" variant="outline" onClick={reload}>
          Coba lagi
        </Button>
      )}
    </div>
  ) : loading ? (
    <Loader2 aria-label="Memuat" className="size-4 animate-spin" />
  ) : null;
}
export function Refresh({ reload, loading }: { reload: () => void; loading: boolean }) {
  return (
    <Button variant="outline" size="sm" disabled={loading} aria-label="Muat ulang" onClick={reload}>
      <RefreshCw className="size-4" />
    </Button>
  );
}
export function Grid<T>({
  headers,
  rows,
  cells,
  rowKey,
}: {
  headers: string[];
  rows: T[];
  cells: (row: T) => ReactNode[];
  rowKey: (row: T) => string;
}) {
  const [offset, setOffset] = useState(0);
  const size = 50;
  const start = offset >= rows.length ? 0 : offset;
  return (
    <div className="min-w-0 shrink-0">
      <div className="overflow-hidden rounded-lg border">
        <Table className="text-xs tabular-nums max-sm:block sm:whitespace-nowrap">
          <TableHeader className="bg-muted/60 max-sm:sr-only">
            <TableRow>
              {headers.map((h) => (
                <TableHead className="h-10 px-3 font-medium text-foreground" key={h}>
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className="max-sm:block">
            {rows.slice(start, start + size).map((row) => (
              <TableRow key={rowKey(row)} className="even:bg-muted/25 max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:p-3">
                {cells(row).map((cell, i) => {
                  const label = headers[i];
                  const wide = ['Keterangan', 'Transaksi', 'Catatan', 'Berkas', 'Nama barang'].includes(label);
                  return (
                    <TableCell
                      key={label}
                      data-label={label === 'Aksi' || label === 'Bukti' ? undefined : label}
                      className={`min-w-0 px-0 py-0 [overflow-wrap:anywhere] max-sm:before:block max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)] sm:h-[37px] sm:px-3 sm:py-1 ${wide ? 'max-w-xs whitespace-normal max-sm:col-span-2' : ''}`}
                    >
                      {cell}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow className="max-sm:block">
                <TableCell colSpan={headers.length} className="text-center text-muted-foreground max-sm:block">
                  Belum ada data
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {rows.length > size && (
        <div className="flex flex-wrap items-center gap-2 py-2">
          <Button size="sm" variant="outline" disabled={!start} onClick={() => setOffset(start - size)}>
            Sebelumnya
          </Button>
          {start + 1}–{Math.min(start + size, rows.length)} dari {rows.length}
          <Button
            size="sm"
            variant="outline"
            disabled={start + size >= rows.length}
            onClick={() => setOffset(start + size)}
          >
            Berikutnya
          </Button>
        </div>
      )}
    </div>
  );
}
