import { useMemo, useState } from 'react';
import { clampPage, paginate, DEFAULT_PAGE_SIZE } from '@/lib/pagination';

/**
 * State paginasi klien untuk satu grid DataTable: halaman + ukuran halaman
 * milik pemanggil, halaman yang sudah di-clamp, dan irisan baris halamannya.
 * Ganti ukuran selalu kembali ke halaman 1. Reset halaman saat filter/pencarian
 * berubah tetap urusan pemanggil (pola `applyFilter` ExpensePage).
 */
export function useClientPagination<T extends object>(
  rows: T[],
  initialPageSize: number = DEFAULT_PAGE_SIZE,
) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const safePage = clampPage(page, rows.length, pageSize);
  const pageRows = useMemo(
    () => paginate(rows, safePage, pageSize),
    [rows, safePage, pageSize],
  );
  const onPageSizeChange = (size: number) => {
    setPageSize(size);
    setPage(1);
  };
  return { page: safePage, setPage, pageSize, setPageSize, onPageSizeChange, pageRows };
}
