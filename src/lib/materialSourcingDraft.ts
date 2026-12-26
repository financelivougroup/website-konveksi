import type { MaterialProvidedBy, MaterialSourcingRow, MaterialSourcingSaveRow } from '@/services/productionOrders';
import { getColorAbbreviation } from './workOrderIdentity.ts';
import { productionSizes, type SizePlan } from './materialRequirement.ts';
import type { SamplingBomLine } from '@/types/sampling';

/**
 * Baris draft tabel material per potong (step Request).
 *
 * Satu baris = satu material BOM dan penyedianya. Harga tersimpan dipertahankan.
 * Angka disimpan sebagai teks karena input yang belum valid tidak boleh
 * dipaksa jadi 0; konversi dan penolakan terjadi saat baris dikirim.
 */
export interface SourcingDraftRow {
  key: string;
  /** undefined = infer for new fabric, null = explicit all (including saved legacy rows). */
  variationColor?: string | null;
  materialId: string;
  category: string;
  unit: string;
  qtyPerPiece: string;
  sizeRates?: { size: string; qtyPerPiece: string }[];
  shippedQty: string;
  shippedUnit: string;
  /** Empty until the Request user explicitly chooses a supplier. */
  providedBy: MaterialProvidedBy | '';
  unitPrice: string;
  /** Asal baris tambahan, bukan penentu izin edit. */
  manual: boolean;
}

let sourcingRowSequence = 0;

/** Baris baru tidak punya penyedia/rate bawaan: user harus mengisinya. */
export function newSourcingRow(seed: Partial<Omit<SourcingDraftRow, 'key'>> = {}): SourcingDraftRow {
  sourcingRowSequence += 1;
  return {
    key: `sourcing-row-${sourcingRowSequence}`,
    materialId: '',
    category: '',
    unit: '',
    qtyPerPiece: '',
    shippedQty: '',
    shippedUnit: '',
    providedBy: '',
    unitPrice: '',
    manual: true,
    ...seed,
  };
}

function positiveRate(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(value) : '';
}

/** Harga katalog dipakai hanya untuk material Konveksi yang belum punya harga sendiri. */
export function catalogPriceText(prices: ReadonlyMap<string, number | null>, materialId: string): string {
  const price = prices.get(materialId.trim().toLowerCase());
  return price == null ? '' : String(price);
}

/** Register Material weighted average (by material name) wins over the raw catalog price. */
export function mergeCatalogPrices(
  catalogRows: ReadonlyArray<{ materialId: string; unitPrice: number | null }>,
  registerRows: ReadonlyArray<{ name: string; avgPrice: number }>,
): Map<string, number | null> {
  const prices = new Map<string, number | null>();
  for (const row of catalogRows) prices.set(row.materialId.trim().toLowerCase(), row.unitPrice);
  for (const row of registerRows) prices.set(row.name.trim().toLowerCase(), row.avgPrice);
  return prices;
}

export function applyCatalogPrices(rows: readonly SourcingDraftRow[], prices: ReadonlyMap<string, number | null>): SourcingDraftRow[] {
  if (prices.size === 0) return [...rows];
  let changed = false;
  const next = rows.map(row => {
    if (row.providedBy !== 'KONVEKSI' || row.unitPrice) return row;
    const price = catalogPriceText(prices, row.materialId);
    if (!price) return row;
    changed = true;
    return { ...row, unitPrice: price };
  });
  return changed ? next : [...rows];
}

export function sourcingRowsFromBom(lines: readonly SamplingBomLine[]): SourcingDraftRow[] {
  return lines.map(line => {
    const rates = (line.sizeRates ?? [])
      .map(rate => ({ size: rate.size.trim().toUpperCase(), qtyPerPiece: positiveRate(rate.qtyPerPiece) }))
      .filter(rate => rate.size && rate.qtyPerPiece);
    return newSourcingRow({
      materialId: line.materialId,
      category: line.category ?? '',
      unit: line.unit,
      qtyPerPiece: positiveRate(line.quantity) || rates[0]?.qtyPerPiece || '',
      ...(rates.length ? { sizeRates: rates } : {}),
      manual: false,
    });
  });
}

/**
 * Gabungkan BOM ke baris yang sudah ada tanpa menimpa input/override user.
 * Baris manual di luar BOM tetap dipertahankan.
 */
export function mergeSourcingRowsWithBom(existing: readonly SourcingDraftRow[], lines: readonly SamplingBomLine[]): SourcingDraftRow[] {
  const bomRows = sourcingRowsFromBom(lines);
  const byMaterial = new Map(existing.map(row => [row.materialId.trim().toLowerCase(), row]));
  const used = new Set<string>();
  const merged = bomRows.map(bomRow => {
    const key = bomRow.materialId.trim().toLowerCase();
    const current = byMaterial.get(key);
    if (!current) return bomRow;
    used.add(key);
    return {
      ...current,
      qtyPerPiece: current.qtyPerPiece || bomRow.qtyPerPiece,
      sizeRates: current.sizeRates ?? bomRow.sizeRates,
    };
  });
  const extras = existing.filter(row => {
    const key = row.materialId.trim().toLowerCase();
    return key && !used.has(key) && !bomRows.some(bomRow => bomRow.materialId.trim().toLowerCase() === key);
  });
  return [...merged, ...extras];
}

/** Sourcing rows as saved by the server; received qty lives in the Receive step. */
export function sourcingRowsFromServer(rows: readonly MaterialSourcingRow[], saved = true): SourcingDraftRow[] {
  return rows.map((row) => newSourcingRow({
    materialId: row.materialId,
    variationColor: row.variationColor ?? (saved ? null : undefined),
    category: row.category,
    unit: row.unit,
    qtyPerPiece: row.qtyPerPiece == null ? '' : String(row.qtyPerPiece),
    sizeRates: row.sizeRates?.map(rate => ({ size: rate.size.trim().toUpperCase(), qtyPerPiece: String(rate.qtyPerPiece) })),
    shippedQty: row.providedBy === 'KONVEKSI' || row.shippedQty == null ? '' : String(row.shippedQty),
    shippedUnit: row.providedBy === 'KONVEKSI' ? '' : row.shippedUnit ?? '',
    providedBy: row.providedBy ?? '',
    unitPrice: row.unitPrice == null ? '' : String(row.unitPrice),
    manual: false,
  }));
}

export function rateForSize(row: SourcingDraftRow, size: string): string {
  return row.sizeRates?.find(rate => rate.size === size)?.qtyPerPiece ?? '';
}

export function updateSourcingRow(
  rows: readonly SourcingDraftRow[],
  key: string,
  patch: Partial<Omit<SourcingDraftRow, 'key'>>,
): SourcingDraftRow[] {
  return rows.map(row => {
    if (row.key !== key) return row;
    const changed = patch.materialId !== undefined && patch.materialId.trim().toLowerCase() !== row.materialId.trim().toLowerCase();
    // A replacement keeps production quantities, never the previous material's price.
    return { ...row, ...(changed ? { unitPrice: '', variationColor: undefined } : {}), ...patch };
  });
}

export function removeSourcingRow(rows: readonly SourcingDraftRow[], key: string): SourcingDraftRow[] {
  return rows.filter(row => row.key !== key);
}

export type MaterialHint = { materialId: string; name: string };

function words(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Match whole tokens only. Catalogue and SKU hints must agree; never use row order. */
function inferColor(materialId: string, colors: string[], catalog: readonly MaterialHint[]) {
  const id = materialId.trim().toLowerCase();
  const labels = [materialId, ...catalog.filter(m => m.materialId.trim().toLowerCase() === id)
    .map(m => m.name)].map(label => ` ${words(label)} `);
  const matches = colors.filter(color => {
    const name = words(color);
    const sku = getColorAbbreviation(color).toLowerCase();
    const aliases = [name];
    if (/^[a-z0-9]{3}$/.test(sku)) aliases.push(sku);
    // Material catalogue code differs from the production SKU (SMK).
    if (name === 'smoked espresso') aliases.push('seo');
    return aliases.some(alias => alias && labels.some(label => label.includes(` ${alias} `)));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function materialScope(row: SourcingDraftRow, plans: readonly SizePlan[], catalog: readonly MaterialHint[] = []) {
  const colors = [...new Set(plans.map(p => p.color?.trim() || '').filter(Boolean))];
  const fabric = /^(fabric|kain)$/i.test(row.category.trim());
  const color = row.variationColor === undefined && fabric && colors.length > 1
    ? inferColor(row.materialId, colors, catalog) : row.variationColor ?? null;
  const scoped = color === null ? plans : plans.filter(p => !!color && p.color?.trim() === color);
  return { colors, color, plans: scoped, invalid: color !== null && !scoped.length };
}

/**
 * Payload sourcing `{rows}` — hanya baris yang benar-benar terisi.
 *
 * Pertahankan harga yang sudah tersimpan kecuali penyedia berubah menjadi CLIENT.
 */
export function materialSourcingPayload(
  rows: readonly SourcingDraftRow[],
  plans: readonly SizePlan[] = [],
  catalogPrices: ReadonlyMap<string, number | null> = new Map(),
  catalog: readonly MaterialHint[] = [],
): { rows: MaterialSourcingSaveRow[]; error: string | null } {
  const payload: MaterialSourcingSaveRow[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const materialId = row.materialId.trim();
    const unit = row.unit.trim();
    const scope = materialScope(row, plans, catalog);
    if (scope.invalid) return { rows: [], error: `Pilih warna variasi untuk ${materialId || `material baris ${index + 1}`}` };
    const sizes = productionSizes(scope.plans);
    const sizeRates: MaterialSourcingSaveRow['sizeRates'] = [];
    if (row.sizeRates) {
      if (!sizes.length) return { rows: [], error: 'Isi size variasi produksi terlebih dahulu.' };
      for (const size of sizes) {
        const text = rateForSize(row, size).trim().replace(',', '.');
        if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || Number(text) > Number.MAX_SAFE_INTEGER || !(Number(text) > 0)) {
          return { rows: [], error: `Isi Qty/pcs ${materialId} size ${size} lebih dari 0` };
        }
        sizeRates.push({ size, qtyPerPiece: Number(text) });
      }
    }
    const qtyText = (row.qtyPerPiece || String(sizeRates[0]?.qtyPerPiece ?? '')).trim().replace(',', '.');
    const shippedText = row.providedBy === 'KONVEKSI' ? '' : row.shippedQty?.trim().replace(',', '.') ?? '';
    const shippedUnit = row.providedBy === 'KONVEKSI' ? '' : row.shippedUnit?.trim() ?? '';
    const shippedQty = Number(shippedText);
    if ((shippedText || shippedUnit) && (!shippedUnit || shippedUnit.length > 50 || !/^(?:\d+\.?\d*|\.\d+)$/.test(shippedText) || shippedQty > Number.MAX_SAFE_INTEGER)) {
      return { rows: [], error: `Isi Qty Kirim dan satuan kirim yang valid di baris ${index + 1}` };
    }
    // Baris manual yang belum disentuh sama sekali tidak dikirim.
    if (!materialId && !unit && !qtyText && !shippedText) continue;
    if (!materialId) return { rows: [], error: `Material baris ${index + 1} wajib diisi` };
    if (seen.has(materialId)) return { rows: [], error: `Material baris ${index + 1} duplikat: ${materialId}` };
    seen.add(materialId);
    if (!unit) return { rows: [], error: `Satuan baris ${index + 1} wajib diisi` };
    const qtyPerPiece = Number(qtyText);
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(qtyText) || qtyPerPiece > Number.MAX_SAFE_INTEGER || qtyPerPiece <= 0) {
      return { rows: [], error: `Qty/pcs baris ${index + 1} harus angka lebih dari 0` };
    }
    if (row.providedBy !== 'CLIENT' && row.providedBy !== 'KONVEKSI') {
      return { rows: [], error: `Pilih penyedia material baris ${index + 1}` };
    }
    const unitPrice = row.providedBy === 'CLIENT' ? null
      : row.unitPrice ? Number(row.unitPrice)
        : row.providedBy === 'KONVEKSI' ? (catalogPrices.get(materialId.toLowerCase()) ?? null) : null;
    payload.push({
      materialId, category: row.category.trim(), unit, qtyPerPiece, providedBy: row.providedBy, unitPrice,
      ...(scope.color ? { variationColor: scope.color } : {}),
      ...(sizeRates.length ? { sizeRates } : {}),
      ...(shippedText ? { shippedQty, shippedUnit } : {}),
    });
  }
  if (!payload.length) return { rows: [], error: 'Tambahkan minimal satu material Request.' };
  return { rows: payload, error: null };
}
