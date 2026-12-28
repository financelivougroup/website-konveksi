import { type ReactNode, useMemo, useState } from 'react';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter } from '@/components/Table/PageFooter';
import { useClientPagination } from '@/hooks/useClientPagination';
import { PO_LIST_COLUMN_WIDTHS as po } from '@/lib/tableStyles';
import { cn } from '@/lib/utils';

const widths: Record<string, number> = {
  Client: po.brand, 'Kode Produksi Konveksi': po.productNote, Produk: po.product, Variasi: po.variationId,
  'Surat Jalan': 156, 'Tanggal SJ': 120, 'Kurir / Pengambil': 170, 'Tagihan Logistik': 190, 'Pemesanan': 125, 'Resi': 150, 'Ongkir': 130, 'Tanggal Kirim': 132, 'Tanggal Terima': 140, Pengirim: 160, Penerima: 160,
  Paket: 84, Qty: 72, Status: 136, Penutupan: 182, Pembayaran: 148, Invoice: 160,
  'Invoice − Diterima': 155, 'Qty Invoice': 115, 'Selesai Jahit': 120, 'Siap Kirim': 110,
  Order: 256, Dipesan: 84, Dikirim: 84, 'Belum Kirim': 104, 'Dalam Perjalanan': 134, 'Kurang ke Client': 128, Material: 180, Lot: 212, Satuan: 92, 'Stok gudang': 118, 'Dalam produksi': 144,
  'Aktual − kebutuhan': 166, Aksi: 232, Keputusan: 182, Catatan: 212, Alasan: 212, Waktu: 180, Mutasi: 175,
};
/** Kolom jumlah: rata kanan, lebar digit sama, titik ribuan. */
const NUMERIC = new Set([
  'Paket', 'Qty', 'Qty Invoice', 'Invoice − Diterima', 'Selesai Jahit', 'Siap Kirim', 'Dipesan', 'Dikirim', 'Diterima', 'Belum Kirim',
  'Dalam Perjalanan', 'Kurang ke Client', 'Terpakai', 'Sisa', 'Stok gudang', 'Dalam produksi', 'Aktual − kebutuhan', 'Ongkir',
]);

interface Props<T> {
  rows: T[];
  headers: string[];
  cells: (row: T) => ReactNode[];
  // Keep variations of a production order together on one page.
  details?: (row: T) => ReactNode[][];
  unit?: string;
  /** Lebar per label kolom, mengganti lebar baku di atas. */
  columnWidths?: Record<string, number>;
  /** Label kolom yang rata kanan, mengganti daftar baku di atas. */
  numericColumns?: ReadonlySet<string>;
  /** Isi pencarian, filter, atau tab: tabel kembali ke halaman 1 saat nilainya berubah. */
  resetKey?: string;
  /** Tabel di dalam dialog: setinggi isinya, yang bergulir dialognya. */
  inline?: boolean;
}
export function ProductionListGrid<T extends object>({ rows, headers, cells, details, unit, columnWidths, numericColumns = NUMERIC, resetKey, inline = false }: Props<T>) {
  const { page, setPage, pageSize, pageRows, onPageSizeChange } = useClientPagination(rows);
  const [shownKey, setShownKey] = useState(resetKey);
  if (shownKey !== resetKey) {
    setShownKey(resetKey);
    setPage(1);
  }
  const columns = useMemo(() => headers.map((label, i) => ({
    key: `col${i}`, label, width: `${columnWidths?.[label] ?? (label === 'Status' && unit === 'surat jalan' ? 188 : widths[label] ?? 106)}px`,
    align: numericColumns.has(label) ? 'right' as const : undefined,
    render: (row: Record<string, unknown>) => {
      const value = row[`col${i}`] as ReactNode;
      if (typeof value !== 'string' && typeof value !== 'number') return value;
      const text = typeof value === 'number' ? value.toLocaleString('id-ID') : value;
      return <span title={text} className={cn('block max-w-full truncate', numericColumns.has(label) && 'tabular-nums')}>{text}</span>;
    },
  })), [headers, unit, columnWidths, numericColumns]);
  const data = useMemo(() => pageRows.flatMap((row, index) => [cells(row), ...(details?.(row) ?? [])].map((values, n) => ({
    id: `${page}:${index}:${n}`,
    ...Object.fromEntries(values.map((value, i) => [`col${i}`, value ?? '—'])),
  }))), [pageRows, page, cells, details]);
  return <>
    <div className={cn('flex flex-col overflow-hidden', !inline && 'flex-1 min-h-0')}>
      <DataTable variant="plain" fillTemplate fillHeight={!inline} rowHeight="relaxed"
        bodyTextClass="text-[12px] font-normal text-neutral-950 dark:text-foreground"
        surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
        headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
        columns={columns} data={data}
        emptyMessage={<div className="py-10 text-center text-[13px] text-muted-foreground">Tidak ada data</div>} />
    </div>
    <PageFooter total={rows.length} loaded={pageRows.length} unit={unit} page={page} pageSize={pageSize}
      onPageChange={setPage} onPageSizeChange={onPageSizeChange} />
  </>;
}