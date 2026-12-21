/**
 * Output marker per variasi, mengikuti sheet "OUTPUT DETAILS PER DESIGN".
 *
 * Rumus (sengaja murni, tanpa IO, supaya bisa diuji langsung):
 * - Konsumsi kain (m)   = pcs × metresPerPiece, dibulatkan 2 desimal.
 * - Konsumsi kain (yard) = konsumsi (m) × 1,0936, dibulatkan 2 desimal.
 * Yard dihitung dari meter yang SUDAH dibulatkan agar angka yang tampil
 * konsisten dengan kolom meter di sebelahnya (bukan dari nilai mentah).
 */

export const METRES_PER_YARD = 1.0936;

export interface MarkerOutputPlan {
  readonly variationId: string;
  readonly color: string | null;
  readonly size: string | null;
  readonly plannedQuantity: number | null;
}

export interface MarkerOutputRow {
  readonly variationId: string;
  readonly color: string;
  readonly size: string;
  readonly pcs: number;
  readonly metresPerPiece: number;
  readonly yardsPerPiece: number;
  readonly metres: number;
  readonly yards: number;
}

export interface MarkerOutputTotals {
  readonly pcs: number;
  readonly metres: number;
  readonly yards: number;
}

/** Bulatkan ke 2 desimal tanpa jebakan floating point (mis. 1.005). */
export function roundTo2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function usableRate(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function outputRowForPlan(plan: MarkerOutputPlan, metresPerPiece: number): MarkerOutputRow | null {
  const pcs = plan?.plannedQuantity;
  if (typeof pcs !== 'number' || !Number.isFinite(pcs) || pcs < 0) return null;
  const metresPerPieceRounded = roundTo2(metresPerPiece);
  const metres = roundTo2(pcs * metresPerPiece);
  return {
    variationId: plan.variationId,
    color: plan.color?.trim() || '—',
    size: plan.size?.trim() || '—',
    pcs,
    metresPerPiece: metresPerPieceRounded,
    yardsPerPiece: roundTo2(metresPerPieceRounded * METRES_PER_YARD),
    metres,
    yards: roundTo2(metres * METRES_PER_YARD),
  };
}

/**
 * Baris output hanya untuk variasi yang punya qty rencana.
 * Marker final selalu berarti qty lengkap; baris tanpa qty dilewati daripada
 * ditampilkan sebagai 0 pcs yang menyesatkan.
 */
export function markerOutputRows(
  plans: readonly MarkerOutputPlan[],
  metresPerPiece: number | null | undefined,
): MarkerOutputRow[] {
  if (!Array.isArray(plans) || !usableRate(metresPerPiece)) return [];
  const rows: MarkerOutputRow[] = [];
  for (const plan of plans) {
    const row = outputRowForPlan(plan, metresPerPiece);
    if (row) rows.push(row);
  }
  return rows;
}

/**
 * Baris output memakai m/pcs per warna/marker masing-masing.
 * Warna yang tidak punya marker (atau m/pcs-nya kosong) tidak ditampilkan.
 */
export function markerOutputRowsByColor(
  plans: readonly MarkerOutputPlan[],
  metresPerPieceByColor: Readonly<Record<string, number | null | undefined>>,
): MarkerOutputRow[] {
  if (!Array.isArray(plans)) return [];
  const rates = new Map<string, number>();
  for (const [key, value] of Object.entries(metresPerPieceByColor ?? {})) {
    const color = key.trim().toLowerCase();
    if (!color || !usableRate(value)) continue;
    rates.set(color, value);
  }
  const rows: MarkerOutputRow[] = [];
  for (const plan of plans) {
    const color = plan?.color?.trim().toLowerCase();
    if (!color) continue;
    const rate = rates.get(color);
    if (!usableRate(rate)) continue;
    const row = outputRowForPlan(plan, rate);
    if (row) rows.push(row);
  }
  return rows;
}

/** Footer tabel: total pcs, meter, dan yard (dijumlah dari baris yang tampil). */
export function markerOutputTotals(rows: readonly MarkerOutputRow[]): MarkerOutputTotals {
  return rows.reduce<MarkerOutputTotals>(
    (total, row) => ({
      pcs: total.pcs + row.pcs,
      metres: roundTo2(total.metres + row.metres),
      yards: roundTo2(total.yards + row.yards),
    }),
    { pcs: 0, metres: 0, yards: 0 },
  );
}

/** Satu baris sisa kain per warna unik, urut kemunculan pertama di rencana. */
export function remnantColors(plans: readonly MarkerOutputPlan[]): string[] {
  const seen = new Set<string>();
  const colors: string[] = [];
  for (const plan of plans ?? []) {
    const color = plan?.color?.trim();
    if (!color || seen.has(color)) continue;
    seen.add(color);
    colors.push(color);
  }
  return colors;
}
