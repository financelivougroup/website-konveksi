import { useMemo } from 'react';
import { Image } from 'lucide-react';
import { cn } from '@/lib/utils';
import { T_TD } from '@/lib/tableStyles';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter, LOG_PAGE_SIZES } from '@/components/Table/PageFooter';
import { LOG_PAGE_SIZE, clampPage, paginate } from '@/lib/pagination';
import { formatDate } from '@/lib/dateFormat';
import {
  EM_DASH,
  warnaButuhBorder,
  warnaSwatch,
  type LaporanRow,
} from '@/lib/laporanCompute';

// Tabel laporan di panel kanan tab log (Sewing / Finishing).
//
// Bentuk kolomnya mengikuti tabel laporan yang sudah ada
// (LaporanReportPage: Tanggal / Produk / Warna / Size / Qty / PIC / Bukti) —
// termasuk swatch warna dan ikon bukti — supaya tidak ada informasi yang
// hilang saat halaman laporan dilebur ke sini.
//
// Tabel ini TIDAK menampilkan Kode Produksi: daftarnya sudah menjadi panel
// kiri, jadi mengulanginya di sini hanya menduplikasi kolom.
//
// Tampilan mengikuti template tabel final (sama dengan tabel List Production
// Order / Delivery / Material Inventory): `fillTemplate`, header 40px
// font-medium, baris 12px font-normal neutral-950, garis #F0F0F0, tanpa border
// luar.

const PHOTO_TONE = {
  blue: 'text-blue-500',
  violet: 'text-violet-500',
  emerald: 'text-emerald-500',
} as const;

export type PhotoTone = keyof typeof PHOTO_TONE;

interface Props {
  rows: LaporanRow[];
  /** Header kolom PIC: Penjahit / Pemasang / Finisher. */
  picLabel: string;
  photoTone: PhotoTone;
  emptyText: string;
  page: number;
  onPageChange: (page: number) => void;
  pageSize?: number;
  onPageSizeChange?: (pageSize: number) => void;
  /** Tinggi maksimum narah gulir tabel. */
  maxHeightClass?: string;
  fillHeight?: boolean;
  /** Selected-row actions; the caller retains all role checks. */
  rowActions?: (row: LaporanRow) => React.ReactNode;
}

export function LogTable({
  rows,
  picLabel,
  photoTone,
  emptyText,
  page,
  onPageChange,
  pageSize = LOG_PAGE_SIZE,
  onPageSizeChange,
  maxHeightClass = 'max-h-[calc(100vh-380px)]',
  fillHeight = false,
  rowActions,
}: Props) {
  const pageRows = paginate(rows, page, pageSize);
  const totalQty = rows.reduce((sum, row) => sum + row.qty, 0);

  // Kolom tabel laporan. Sel yang butuh swatch warna, ikon bukti, atau
  // placeholder "—" dirender sendiri lewat `render`.
  const columns = useMemo(() => [
    {
      key: 'tanggal', label: 'Tanggal', width: '96px',
      render: (row: Record<string, unknown>) => (
        <span className="whitespace-nowrap">
          {row.tanggal ? formatDate(String(row.tanggal)) : <span className="text-muted-foreground">{EM_DASH}</span>}
        </span>
      ),
    },
    {
      key: 'produk', label: 'Produk', width: '140px',
      render: (row: Record<string, unknown>) => (
        <span className="block max-w-full truncate" title={String(row.produk ?? '')}>
          {row.produk ? String(row.produk) : <span className="text-muted-foreground">{EM_DASH}</span>}
        </span>
      ),
    },
    {
      key: 'warna', label: 'Warna', width: '132px',
      render: (row: Record<string, unknown>) => {
        const warna = String(row.warna ?? '');
        if (!warna) return <span className="text-muted-foreground">{EM_DASH}</span>;
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {warnaSwatch(warna) && <span
              className={cn(
                'inline-block w-3 h-3 rounded-full shrink-0',
                warnaButuhBorder(warna) && 'ring-1 ring-neutral-300',
              )}
              style={{ backgroundColor: warnaSwatch(warna) }}
            />}
            <span>{warna}</span>
          </span>
        );
      },
    },
    {
      key: 'size', label: 'Size', width: '64px',
      render: (row: Record<string, unknown>) => (
        <span className="whitespace-nowrap">
          {row.size ? String(row.size) : <span className="text-muted-foreground">{EM_DASH}</span>}
        </span>
      ),
    },
    {
      key: 'qty', label: 'Qty', width: '64px', align: 'right' as const,
      render: (row: Record<string, unknown>) => (
        <span className="tabular-nums">
          {(Number(row.qty) || 0).toLocaleString('id-ID')}
        </span>
      ),
    },
    {
      key: 'pic', label: picLabel, width: '132px',
      render: (row: Record<string, unknown>) => (
        <span className="whitespace-nowrap">
          {row.pic ? String(row.pic) : <span className="text-muted-foreground">{EM_DASH}</span>}
        </span>
      ),
    },
    {
      key: 'bukti', label: 'Bukti Barang', width: '104px', align: 'center' as const,
      render: (row: Record<string, unknown>) => {
        if (!row.bukti) return <span className="text-muted-foreground">{EM_DASH}</span>;
        const bukti = String(row.bukti);
        return (
          <span title={bukti}>
            <Image aria-label={bukti} className={cn('w-4 h-4 inline', PHOTO_TONE[photoTone])} />
          </span>
        );
      },
    },
  ], [picLabel, photoTone]);

  return (
    <div className={cn(fillHeight && 'flex flex-1 min-h-[240px] flex-col')}>
      <div className={cn(fillHeight ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : cn('overflow-auto', maxHeightClass))}>
        <DataTable
          variant="plain"
          fillTemplate
          fillHeight={fillHeight}
          rowHeight="relaxed"
          bodyTextClass="text-[12px] font-normal text-neutral-950 dark:text-foreground"
          surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
          headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
          columns={columns}
          data={pageRows as unknown as Record<string, unknown>[]}
          rowActions={
            rowActions
              ? (row) => rowActions(row as unknown as LaporanRow)
              : undefined
          }
          emptyMessage={<div className="py-10 text-center text-[13px] text-muted-foreground">{emptyText}</div>}
          footer={
            <tr className="border-t border-[#F0F0F0] bg-[#FAFAFA]">
              <td className={cn(T_TD, 'text-[12px] font-medium text-neutral-950')}>Total Qty</td>
              <td className={T_TD} colSpan={3} />
              <td className={cn(T_TD, 'text-right font-medium tabular-nums text-neutral-950')}>
                {totalQty.toLocaleString('id-ID')}
              </td>
              {/* PIC and evidence remain after Qty; selection is reserved above. */}
              <td className={T_TD} colSpan={2} />
            </tr>
          }
        />
      </div>
      <PageFooter
        total={rows.length}
        page={clampPage(page, rows.length, pageSize)}
        pageSize={pageSize}
        loaded={pageRows.length}
        pageSizes={LOG_PAGE_SIZES}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        className="px-3 py-2"
      />
    </div>
  );
}
