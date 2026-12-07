export interface DataTableColumnSize {
  id: string;
  size: number;
  minSize: number;
  maxSize: number;
  enabled: boolean;
}

export function clampColumnSize(size: number, { minSize, maxSize }: DataTableColumnSize) {
  return Math.min(maxSize, Math.max(minSize, size));
}

/**
 * An unfrozen plain grid shares spare space across columns that have not been
 * dragged. Explicit widths never absorb space (otherwise a drag can appear to
 * do nothing). When every column is explicit or capped, ReUI owns the rest.
 * Never distribute a deficit: the grid viewport scrolls instead.
 */
export function resolvePlainColumnSizing(
  columns: DataTableColumnSize[],
  overrides: Record<string, number>,
  viewportWidth: number,
  selectionWidth = 0,
  stretch = true,
): Record<string, number> {
  const sizing: Record<string, number> = Object.create(null);
  let used = selectionWidth;
  for (const col of columns) {
    const size = clampColumnSize(overrides[col.id] ?? col.size, col);
    sizing[col.id] = size;
    used += size;
  }

  let remaining = Math.floor(viewportWidth - used);
  if (!stretch || remaining <= 0) return sizing;

  let candidates = columns.filter((col) => col.enabled && overrides[col.id] === undefined && sizing[col.id] < col.maxSize);
  while (remaining > 0 && candidates.length > 0) {
    const share = remaining / candidates.length;
    let allocated = 0;
    for (const col of candidates) {
      const growth = Math.min(share, col.maxSize - sizing[col.id]);
      sizing[col.id] += growth;
      allocated += growth;
    }
    if (allocated >= remaining - 0.001) break;
    remaining -= allocated;
    candidates = candidates.filter((col) => sizing[col.id] < col.maxSize);
  }
  return sizing;
}
