import { z } from 'zod';
import { formatCardDate } from './dateFormat.ts';

const day = z.iso.date();
const count = z.int();
const variant = { batch: z.string(), product: z.string(), color: z.string(), size: z.string(), stock: count, firstStock: z.boolean() };
const identity = { id: z.string(), code: z.string().nullable(), brand: z.string(), ...variant };

const packageSchema = z.object({
  id: count, day, no: count, ...variant, qty: count,
  /** Paket ini menghabiskan sisa cutting variannya. */
  last: z.boolean(),
  given: z.boolean(),
  /** Pcs paket ini yang jahitannya sudah tercatat. */
  sewn: count,
});
const queuedSchema = z.object({ ...identity, available: count, qty: count, last: z.boolean() });
const heldSchema = z.object({
  ...identity, cut: count, sewn: count, finished: count, stocked: count,
  reason: z.enum(['SEWING', 'FINISHING', 'STOCK', 'DONE']), pcs: count,
});

export const recommendationSchema = z.object({
  today: day,
  stockAt: z.string().nullable(),
  sewnUntil: day.nullable(),
  packages: z.array(packageSchema),
  queue: z.array(queuedSchema),
  held: z.array(heldSchema),
});

export type Recommendation = z.infer<typeof recommendationSchema>;
export type SewingPackage = z.infer<typeof packageSchema>;
export type QueuedVariant = z.infer<typeof queuedSchema>;
export type HeldVariant = z.infer<typeof heldSchema>;
export type VariantInfo = Pick<SewingPackage, 'batch' | 'product' | 'color' | 'size' | 'stock' | 'firstStock'>;

const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
/** `2026-12-24` menjadi `Kamis, 24 Des 2026`. */
export function longDay(value: string): string {
  return `${WEEKDAYS[new Date(`${value}T00:00:00Z`).getUTCDay()]}, ${formatCardDate(value)}`;
}

/** Paket per hari, hari terbaru lebih dulu. Hari ini selalu ada walau kosong. */
export function packageDays({ today, packages }: Pick<Recommendation, 'today' | 'packages'>) {
  const days = new Map<string, SewingPackage[]>([[today, []]]);
  for (const item of packages) days.set(item.day, [...(days.get(item.day) ?? []), item]);
  return [...days].sort(([a], [b]) => b.localeCompare(a)).map(([date, items]) => ({ day: date, items }));
}

export const isDone = (item: Pick<SewingPackage, 'sewn' | 'qty'>) => item.sewn >= item.qty;

/** Habis = pernah dijual dan kosong. Baru = belum pernah masuk stok sama sekali. */
export function stockTag({ stock, firstStock }: Pick<VariantInfo, 'stock' | 'firstStock'>) {
  if (firstStock) return { label: 'Baru', tone: 'blue' };
  return stock <= 0 ? { label: 'Habis', tone: 'red' } : null;
}

export function heldReason({ reason, pcs }: Pick<HeldVariant, 'reason' | 'pcs'>) {
  if (reason === 'DONE') return { label: 'Sudah masuk stok semua', tone: 'slate' };
  const label = { SEWING: 'Sedang dijahit', FINISHING: 'Antre finishing', STOCK: 'Belum masuk stok' }[reason];
  return { label: `${label} · ${pcs} pcs`, tone: reason === 'SEWING' ? 'blue' : 'amber' };
}

export function searchVariants<T extends VariantInfo & { code: string | null; brand: string }>(rows: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((row) => {
    const text = [row.product, row.color, row.size, row.batch, row.code, row.brand].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** Rekomendasi hanya sebaik catatan jahitnya: tertinggal lebih dari 3 hari perlu diketahui. */
export function sewingLogIsBehind({ today, sewnUntil }: Pick<Recommendation, 'today' | 'sewnUntil'>): boolean {
  return sewnUntil !== null && Date.parse(today) - Date.parse(sewnUntil) > 3 * 86_400_000;
}
