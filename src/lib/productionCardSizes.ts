export function productionCardSizes(rows: readonly { size?: string | null }[]): string {
  const seen = new Set<string>();
  const sizes: string[] = [];
  for (const row of rows) {
    const size = row.size?.trim();
    if (!size) continue;
    const key = size.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    sizes.push(size);
  }
  return sizes.join(' · ') || '—';
}
