import { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { DataTable } from '@/components/Table/DataTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  SAMPLING_BOM_CATEGORIES,
  samplingBomQuantityText,
} from '@/lib/samplingBom';
import type { SamplingBomLine } from '@/types/sampling';

export interface SamplingBomDraftLine extends SamplingBomLine {
  /** Raw editable text so decimals/trailing dots survive while typing. */
  quantityText?: string;
}

interface SamplingBomTableProps {
  rows: readonly SamplingBomDraftLine[];
  lines: readonly SamplingBomDraftLine[];
  editable: boolean;
  busy: boolean;
  onCategoryChange: (id: string, value: string) => void;
  onNameChange: (id: string, value: string) => void;
  onQuantityChange: (id: string, value: string) => void;
  onUnitChange: (id: string, value: string) => void;
  onRemove: (id: string) => void;
}

/**
 * Sampling Waiting Confirmation BOM table.
 *
 * Uses the shared DataGrid through the final Production Order List template
 * (`variant="plain" fillTemplate`) while keeping category, name, per-piece Qty
 * and Unit editable in place. Missing quantities stay visibly empty and are
 * persisted as null, never as a fabricated 1.
 */
export function SamplingBomTable({
  rows, lines, editable, busy,
  onCategoryChange, onNameChange, onQuantityChange, onUnitChange, onRemove,
}: SamplingBomTableProps) {
  const columns = useMemo(() => [
    {
      key: 'category', label: 'CATEGORY', width: '140px',
      render: (row: Record<string, unknown>) => {
        const line = row as unknown as SamplingBomDraftLine & { rowIndex: number };
        const category = line.category ?? '';
        if (!editable) return category || '—';
        const label = `baris ${line.rowIndex + 1}`;
        return <Select value={category} disabled={busy} onValueChange={value => {
          if (value === category) return;
          onCategoryChange(line.id, value);
        }}>
          <SelectTrigger aria-label={`Kategori ${label}`} title={category}><SelectValue placeholder="Pilih">{category || undefined}</SelectValue></SelectTrigger>
          <SelectContent>{SAMPLING_BOM_CATEGORIES.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
        </Select>;
      },
    },
    {
      key: 'materialId', label: 'NAME', width: '210px',
      render: (row: Record<string, unknown>) => {
        const line = row as unknown as SamplingBomDraftLine & { rowIndex: number };
        if (!editable) return line.materialId;
        return <Input aria-label={`Nama baris ${line.rowIndex + 1}`} value={line.materialId} disabled={busy} onChange={event => onNameChange(line.id, event.target.value)} />;
      },
    },
    {
      key: 'quantity', label: 'QTY', width: '190px',
      render: (row: Record<string, unknown>) => {
        const line = row as unknown as SamplingBomDraftLine & { rowIndex: number };
        if (!editable) {
          const quantity = line.quantity == null || !Number.isFinite(line.quantity) ? '—' : String(line.quantity);
          return <span className="whitespace-nowrap tabular-nums">{quantity} {line.unit}</span>;
        }
        const label = `baris ${line.rowIndex + 1}`;
        const quantity = line.quantityText ?? samplingBomQuantityText(line.quantity);
        const invalid = line.quantity != null && (!Number.isFinite(line.quantity) || line.quantity <= 0);
        return <div className="sampling-bom-qty">
          <Input aria-label={`Qty per pcs ${label}`} type="text" inputMode="decimal" placeholder="—" value={quantity}
            aria-invalid={invalid || undefined} disabled={busy}
            onChange={event => onQuantityChange(line.id, event.target.value)} />
          <Input aria-label={`Unit ${label}`} value={line.unit} disabled={busy}
            onChange={event => onUnitChange(line.id, event.target.value)} />
          <Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={`Hapus BOM ${label}`}
            onClick={() => onRemove(line.id)}><Trash2 className="size-4" /></Button>
        </div>;
      },
    },
  ], [editable, busy, onCategoryChange, onNameChange, onQuantityChange, onUnitChange, onRemove]);

  const data = useMemo(() => (editable ? rows : lines).map((line, rowIndex) => ({ ...line, rowIndex })), [editable, rows, lines]);

  return <div className="sampling-bom-grid" data-sampling-bom-grid>
    <DataTable
      variant="plain"
      fillTemplate
      rowHeight="relaxed"
      bodyTextClass="text-[12px] font-normal text-neutral-950 dark:text-foreground"
      surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
      headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
      columns={columns}
      data={data as unknown as Record<string, unknown>[]}
      emptyMessage={<div className="py-8 text-center text-[12px] text-muted-foreground">Belum ada material BOM.</div>}
    />
  </div>;
}
