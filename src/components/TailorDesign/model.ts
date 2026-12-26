export type TailorDesignStatus = 'pending' | 'approved' | 'rejected';

export interface TailorDesignTailor {
  id: number;
  name: string;
}

export interface TailorDesignDesign {
  key: string;
  product: string;
  brand: string;
  photo: string | null;
  version?: number;
  orders: string[];
}

export interface TailorDesignRecord {
  id: string;
  tailorId: number;
  tailor: string;
  designKey: string;
  product: string;
  brand: string;
  version?: number;
  testDate: string;
  qty: number;
  note: string;
  status: TailorDesignStatus;
  feedback: string;
  reviewer: string | null;
  reviewedAt: string | null;
  photoCount: number;
}

export interface TailorDesignBundle {
  orderDesignKeys?: Record<string, string[]>;
  canReview: boolean;
  tailors: TailorDesignTailor[];
  designs: TailorDesignDesign[];
  records: TailorDesignRecord[];
}

export const MIN_PHOTOS = 1;
export const MAX_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 350 * 1024;
export const NOTE_MAX = 1000;
export const FEEDBACK_MAX = 1000;

export const STATUS_LABELS: Record<TailorDesignStatus, string> = {
  pending: 'Menunggu ACC',
  approved: 'Lolos',
  rejected: 'Tidak lolos',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function statusLabel(status: TailorDesignStatus): string {
  return STATUS_LABELS[status] ?? status;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00`);
  if (!Number.isFinite(date.getTime())) return false;
  return (
    date.getFullYear() === Number(value.slice(0, 4)) &&
    date.getMonth() + 1 === Number(value.slice(5, 7)) &&
    date.getDate() === Number(value.slice(8, 10))
  );
}

export function todayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const day = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return value;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return value;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

export function displayName(item: { product: string; version?: number | null }): string {
  return item.version == null ? item.product : `${item.product} · V${item.version}`;
}

export function initials(label: string): string {
  const letters = label
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
  return letters || '?';
}

/** Newest test first; equal dates keep the server order. */
export function sortRecords(records: readonly TailorDesignRecord[]): TailorDesignRecord[] {
  return [...records].sort((a, b) => b.testDate.localeCompare(a.testDate));
}

export function latestFor(
  records: readonly TailorDesignRecord[],
  tailorId: number,
  designKey: string,
): TailorDesignRecord | null {
  let latest: TailorDesignRecord | null = null;
  for (const record of records) {
    if (record.tailorId !== tailorId || record.designKey !== designKey) continue;
    if (!latest || record.testDate > latest.testDate) latest = record;
  }
  return latest;
}

/** A tailor may be registered again for a design only after a rejected test. */
export function canRegisterDesign(
  records: readonly TailorDesignRecord[],
  tailorId: number,
  designKey: string,
): boolean {
  const latest = latestFor(records, tailorId, designKey);
  return !latest || latest.status === 'rejected';
}

export function filterRecords(
  records: readonly TailorDesignRecord[],
  options: { tailorId?: number | null; query?: string },
): TailorDesignRecord[] {
  const needle = (options.query ?? '').trim().toLowerCase();
  return records.filter((record) => {
    if (options.tailorId != null && record.tailorId !== options.tailorId) return false;
    if (!needle) return true;
    return `${record.tailor} ${displayName(record)} ${record.brand}`.toLowerCase().includes(needle);
  });
}

export function statusCounts(records: readonly TailorDesignRecord[]): Record<'all' | TailorDesignStatus, number> {
  const counts: Record<'all' | TailorDesignStatus, number> = {
    all: records.length,
    pending: 0,
    approved: 0,
    rejected: 0,
  };
  for (const record of records) counts[record.status] += 1;
  return counts;
}

export function validateNote(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Catatan tes tidak valid.');
  if (value.length > NOTE_MAX) throw new Error('Catatan tes maksimal 1000 karakter.');
  return value.trim();
}

export function validateFeedback(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Catatan evaluasi tidak valid.');
  if (value.length > FEEDBACK_MAX) throw new Error('Catatan evaluasi maksimal 1000 karakter.');
  return value.trim();
}

/** Decoded byte size of a base64 JPEG data URL, or null when it is not one. */
export function jpegBytes(value: unknown): number | null {
  if (typeof value !== 'string' || !value.startsWith('data:image/jpeg;base64,')) return null;
  const payload = value.slice('data:image/jpeg;base64,'.length);
  if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const bytes = (payload.length * 3) / 4 - padding;
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

export function validatePhotoList(photos: unknown): string[] {
  if (!Array.isArray(photos)) throw new Error('Foto hasil jahitan tidak valid.');
  if (photos.length < MIN_PHOTOS || photos.length > MAX_PHOTOS) {
    throw new Error(`Pilih ${MIN_PHOTOS} sampai ${MAX_PHOTOS} foto hasil jahitan.`);
  }
  if (new Set(photos).size !== photos.length) {
    throw new Error('Foto hasil jahitan harus berbeda.');
  }
  for (const photo of photos) {
    const bytes = jpegBytes(photo);
    if (bytes == null) throw new Error('Foto hasil jahitan harus berformat JPEG.');
    if (bytes > MAX_PHOTO_BYTES) throw new Error('Ukuran tiap foto maksimal 350 KB.');
  }
  return [...photos];
}

export function fileKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}
