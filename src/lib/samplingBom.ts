import type { SamplingBomLine } from '../types/sampling';

/** Sampling material categories used by the Waiting Confirmation BOM editor. */
export const SAMPLING_BOM_CATEGORIES = [
  'FABRIC', 'LABEL BRAND', 'BENANG JAHIT', 'BENANG OBRAS', 'RESLETING', 'KANCING',
  'RENDA', 'PITA', 'KAIN KERAS', 'HAK KAIT', 'KARET',
] as const;

export function defaultSamplingBomUnit(category: string): string {
  return ['FABRIC', 'BENANG JAHIT', 'BENANG OBRAS', 'RENDA', 'PITA', 'KARET']
    .includes(category.toUpperCase()) ? 'm' : 'pcs';
}

/**
 * Parse an editable per-piece quantity. Blank is an explicit missing value
 * (null), never silently coerced to 1; malformed text stays invalid (NaN).
 * Comma decimals are accepted for Indonesian keyboards.
 */
export function parseSamplingBomQuantity(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!normalized) return null;
  return Number(normalized);
}

export function samplingBomQuantityText(quantity: number | null | undefined): string {
  return quantity == null || !Number.isFinite(quantity) ? '' : String(quantity);
}

export function samplingBomLineHasEntry(line: SamplingBomLine): boolean {
  return Boolean(line.category || line.materialId || line.quantity != null || line.unit !== 'pcs');
}

/** Stable comparison key: editable draft text never makes a saved row dirty. */
export function samplingBomSignature(entries: readonly SamplingBomLine[]): string {
  return JSON.stringify(entries.filter(samplingBomLineHasEntry).map(line => ({
    id: line.id,
    category: line.category ?? '',
    materialId: line.materialId,
    quantity: line.quantity ?? null,
    unit: line.unit,
  })));
}
