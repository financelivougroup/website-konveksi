import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Pagination, PaginationContent, PaginationItem } from '@/components/ui/pagination';

interface KanbanPaginationProps {
  lane: string;
  page: number;
  total: number;
  onPageChange: (page: number) => void;
}

export function KanbanPagination({ lane, page, total, onPageChange }: KanbanPaginationProps) {
  const pages = Math.ceil(total / 10);
  if (pages <= 1) return null;
  const current = Math.min(pages, Math.max(1, page));
  return (
    <Pagination aria-label={`Halaman ${lane}`} className="shrink-0 border-t border-border/60 py-1.5">
      <PaginationContent>
        <PaginationItem>
          <Button type="button" variant="ghost" size="icon" className="size-7" disabled={current === 1}
            aria-label={`Halaman sebelumnya: ${lane}`} onClick={() => onPageChange(current - 1)}>
            <ChevronLeft aria-hidden="true" />
          </Button>
        </PaginationItem>
        <PaginationItem>
          <span aria-live="polite" aria-atomic="true" className="block min-w-12 text-center text-xs font-medium tabular-nums">
            {current} / {pages}
          </span>
        </PaginationItem>
        <PaginationItem>
          <Button type="button" variant="ghost" size="icon" className="size-7" disabled={current === pages}
            aria-label={`Halaman berikutnya: ${lane}`} onClick={() => onPageChange(current + 1)}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
