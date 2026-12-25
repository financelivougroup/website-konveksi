import { useMemo, type ReactNode } from 'react';
import { VariantLine } from '@/components/SewingRecommendation/VariantCells';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter } from '@/components/Table/PageFooter';
import { useClientPagination } from '@/hooks/useClientPagination';
import type { VariantInfo } from '@/lib/sewingRecommendation';
import { TABLE_TEMPLATE_WRAPPER } from '@/lib/tableStyles';

export interface VariantColumn<T> {
  key: string;
  label: string;
  width: string;
  align?: 'right';
  cell: (row: T) => ReactNode;
}

interface VariantListProps<T> {
  rows: T[];
  columns: VariantColumn<T>[];
  isMobile: boolean;
  emptyMessage: string;
  /** Isi kartu HP di samping nama varian dan di bawahnya. */
  lead?: (row: T) => ReactNode;
  aside: (row: T) => ReactNode;
  detail?: (row: T) => ReactNode;
}

/** Antrean dan Ditahan: tabel di laptop, daftar kartu di HP. */
export function VariantList<T extends VariantInfo & { id: string }>({ rows, columns, isMobile, emptyMessage, lead, aside, detail }: VariantListProps<T>) {
  const { page, setPage, pageSize, pageRows, onPageSizeChange } = useClientPagination(rows);
  const gridColumns = useMemo(() => columns.map(({ cell, ...column }) => ({
    ...column,
    render: (row: Record<string, unknown>) => {
      const value = cell(row as unknown as T);
      return typeof value === 'string' || typeof value === 'number'
        ? <span title={String(value)} className="block max-w-full truncate tabular-nums">{value}</span> : value;
    },
  })), [columns]);
  const empty = <p className="py-10 text-center text-[13px] text-muted-foreground">{emptyMessage}</p>;
  return (
    <>
      {isMobile ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {pageRows.length === 0 ? empty : (
            <ul>
              {pageRows.map(row => (
                <li key={row.id} className="border-b py-3">
                  <VariantLine item={row} lead={lead?.(row)} aside={aside(row)}>{detail?.(row)}</VariantLine>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className={TABLE_TEMPLATE_WRAPPER}>
          <DataTable
            variant="plain" fillTemplate fillHeight rowHeight="relaxed"
            bodyTextClass="text-[13px] font-normal text-neutral-950 dark:text-foreground"
            surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
            headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
            columns={gridColumns} data={pageRows as unknown as Record<string, unknown>[]}
            emptyMessage={empty}
          />
        </div>
      )}
      <PageFooter total={rows.length} loaded={pageRows.length} unit="varian" page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={onPageSizeChange} />
    </>
  );
}
