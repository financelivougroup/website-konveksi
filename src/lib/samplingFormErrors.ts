import type { SamplingMaterialSource, SamplingRequestDetails } from '@/types/sampling';

/**
 * Form-level helpers for Sampling Request details.
 *
 * The service contract (src/services/sampling.ts) rejects blank text, non-ISO
 * dates and non-positive quantities with a ZodError whose `message` is raw
 * JSON. Nothing in this module may surface that JSON to the user: issues are
 * translated to short Indonesian sentences keyed by their field path.
 */

export interface SamplingFormIssue {
  /** Dotted/bracket path, e.g. `requestDate` or `materials[0].unit`. */
  readonly path: string;
  readonly message: string;
}

const MISSING_DATE = 'Tanggal wajib diisi (format YYYY-MM-DD)';
const INVALID_DATE = 'Tanggal request tidak valid (YYYY-MM-DD)';

/** Exported so the form can render the same sentence inline. */
export const SAMPLING_DATE_REQUIRED_MESSAGE = MISSING_DATE;
export const SAMPLING_DATE_INVALID_MESSAGE = INVALID_DATE;

/** Units offered as quick picks; the field itself stays free text. */
export const SAMPLING_UNIT_OPTIONS = ['meter', 'yard', 'kg', 'pcs', 'roll', 'lembar', 'pack'] as const;

/** Client-sourced Request rows start with meter; Konveksi rows take the catalog unit. */
export function defaultSamplingUnit(source: SamplingMaterialSource): string {
  return source === 'CLIENT' ? 'meter' : '';
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local (not UTC) calendar day as `YYYY-MM-DD`, so "today" matches the user's date. */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) return null;
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

/**
 * Accepts `YYYY-MM-DD` plus `DD/MM/YYYY`, `MM/DD/YYYY` (also with `.` or `-`)
 * and returns canonical `YYYY-MM-DD`, or null when it is not a real date.
 *
 * A slash date whose day and month are both <= 12 is ambiguous; following the
 * app-wide DD/MM/YYYY display convention it is read day-first. Unambiguous
 * inputs (25/12/2026, 12/25/2026) are accepted either way.
 */
export function normalizeSamplingDate(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (iso) return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (!parts) return null;
  const first = Number(parts[1]);
  const second = Number(parts[2]);
  const year = Number(parts[3]);
  if (first > 31 || second > 31) return null;
  const dayFirst = first > 12 ? true : second > 12 ? false : true;
  return dayFirst ? calendarDate(year, second, first) : calendarDate(year, first, second);
}

/** Return a copy whose requestDate is ISO when it can be normalised; otherwise unchanged. */
export function normalizeRequestDetails(details: SamplingRequestDetails) {
  const requestDate = normalizeSamplingDate(details.requestDate ?? '') ?? details.requestDate;
  return { ...details, requestDate, materials: (details.materials ?? []).map(line => ({ ...line })) };
}

/** Fresh create draft: today's date and a meter unit for a Client-sourced row. */
export function createEmptySamplingRequestDetails(now: Date = new Date()): SamplingRequestDetails {
  return {
    size: '',
    requestDate: todayIso(now),
    materialSource: 'CLIENT',
    materials: [{ materialId: '', name: '', category: '', quantity: 0, unit: defaultSamplingUnit('CLIENT') }],
    additionalItems: '',
  };
}

/** Required fields exactly as the service contract will judge them, in form order. */
export function validateSamplingRequestDetails(details: SamplingRequestDetails): SamplingFormIssue[] {
  const issues: SamplingFormIssue[] = [];
  if (!(details.size ?? '').trim()) issues.push({ path: 'size', message: 'Size wajib diisi' });
  const requestDate = (details.requestDate ?? '').trim();
  if (!requestDate) issues.push({ path: 'requestDate', message: MISSING_DATE });
  else if (!normalizeSamplingDate(requestDate)) issues.push({ path: 'requestDate', message: INVALID_DATE });
  const materials = details.materials ?? [];
  if (materials.length === 0) {
    issues.push({ path: 'materials', message: 'Minimal satu material kain wajib diisi' });
  }
  materials.forEach((line, index) => {
    const row = index + 1;
    if (!(line.name ?? '').trim()) issues.push({ path: `materials[${index}].name`, message: `Nama kain baris ${row} belum diisi` });
    if (!(line.category ?? '').trim()) issues.push({ path: `materials[${index}].category`, message: `Kategori kain baris ${row} belum diisi` });
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) issues.push({ path: `materials[${index}].quantity`, message: `Jumlah kain baris ${row} harus lebih dari 0` });
    if (!(line.unit ?? '').trim()) issues.push({ path: `materials[${index}].unit`, message: `Satuan kain baris ${row} belum diisi` });
  });
  return issues;
}

export interface SamplingCreateDraft {
  readonly product: string;
  readonly clientId: string;
  readonly details: SamplingRequestDetails;
}

/** Create adds the two header fields the details form does not own. */
export function validateSamplingCreate(draft: SamplingCreateDraft): SamplingFormIssue[] {
  const issues: SamplingFormIssue[] = [];
  if (!draft.product.trim()) issues.push({ path: 'product', message: 'Nama produk wajib diisi' });
  if (!draft.clientId.trim()) issues.push({ path: 'clientId', message: 'Client wajib dipilih' });
  return [...issues, ...validateSamplingRequestDetails(draft.details)];
}

interface RawIssue {
  readonly path?: unknown;
  readonly code?: unknown;
  readonly message?: unknown;
}

function asIssueArray(value: unknown): RawIssue[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length === 0) return [];
  return value.every(entry => entry !== null && typeof entry === 'object' && ('path' in entry || 'code' in entry))
    ? value as RawIssue[]
    : null;
}

/** Zod v4 serialises issues into `error.message`; accept both the object and the JSON text. */
function asIssues(value: unknown): RawIssue[] | null {
  if (Array.isArray(value)) return asIssueArray(value);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.issues)) return asIssueArray(record.issues);
  }
  return null;
}

function parseIssueJson(message: string): RawIssue[] | null {
  const text = message.trim();
  if (!text.startsWith('[') && !text.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return asIssues(parsed);
  } catch {
    return null;
  }
}

function issuesOf(error: unknown): RawIssue[] | null {
  const direct = asIssues(error);
  if (direct) return direct;
  if (typeof error === 'string') return parseIssueJson(error);
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return parseIssueJson(message);
  }
  return null;
}

function issuePath(path: unknown): string {
  if (!Array.isArray(path)) return '';
  let value = '';
  for (const segment of path) {
    if (typeof segment === 'number') value += `[${segment}]`;
    else if (typeof segment === 'string' && /^[A-Za-z_$][\w$]*$/.test(segment)) value += value ? `.${segment}` : segment;
    else value += `[${String(segment)}]`;
  }
  return value;
}

function isMissingValue(issue: RawIssue): boolean {
  const code = typeof issue.code === 'string' ? issue.code : '';
  const message = typeof issue.message === 'string' ? issue.message : '';
  return code === 'invalid_type' || /\b(undefined|null|required)\b/i.test(message);
}

const LINE_PATH = /^materials(?:\[(\d+)\]|\.(\d+))\.(\w+)$/;

/** One issue → one human sentence; never echoes the schema's raw message. */
export function samplingIssueMessage(issue: { path?: unknown; code?: unknown; message?: unknown }): string {
  const path = issuePath(issue.path);
  const line = LINE_PATH.exec(path);
  if (line) {
    const row = Number(line[1] ?? line[2]) + 1;
    switch (line[3]) {
      case 'name': return `Nama kain baris ${row} belum diisi`;
      case 'category': return `Kategori kain baris ${row} belum diisi`;
      case 'quantity': return `Jumlah kain baris ${row} harus lebih dari 0`;
      case 'unit': return `Satuan kain baris ${row} belum diisi`;
      case 'materialId': return `Material kain baris ${row} belum dipilih`;
      default: return `Field ${path} tidak valid.`;
    }
  }
  switch (path) {
    case 'requestDate': return isMissingValue(issue) ? MISSING_DATE : INVALID_DATE;
    case 'size': return 'Size wajib diisi';
    case 'materials': return 'Minimal satu material kain wajib diisi';
    case 'materialSource': return 'Sumber material tidak valid';
    case 'product': return 'Nama produk wajib diisi';
    case 'clientId': return 'Client wajib dipilih';
    default: return path ? `Field ${path} tidak valid.` : 'Data request tidak valid.';
  }
}

/** Deduplicated Indonesian sentences for any ZodError-like value; [] when not validation. */
export function mapSamplingIssues(error: unknown): string[] {
  const issues = issuesOf(error);
  if (!issues || issues.length === 0) return [];
  return [...new Set(issues.map(samplingIssueMessage))];
}

function looksLikeJson(value: string): boolean {
  const text = value.trim();
  return text.startsWith('[') || text.startsWith('{');
}

/**
 * Single string safe to render in an alert: mapped validation text for Zod
 * payloads, the plain message for ordinary errors, and a generic sentence for
 * anything JSON-shaped or empty. Raw JSON never survives this function.
 */
export function samplingErrorMessage(error: unknown): string {
  const raw = typeof error === 'string' ? error : (error as { message?: unknown } | null)?.message;
  if (typeof raw === 'string' && /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(raw)) return 'Koneksi terputus. Coba lagi.';
  const mapped = mapSamplingIssues(error);
  if (mapped.length) return mapped.join('; ');
  if (typeof error === 'string') return error.trim() && !looksLikeJson(error) ? error.trim() : 'Operasi gagal tanpa detail.';
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown; details?: unknown };
    const code = typeof record.code === 'string' ? record.code.trim() : '';
    const details = typeof record.details === 'string' ? record.details.trim() : '';
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    if (code === '23505' || /duplicate key/i.test(message)) {
      return 'Data duplikat: ID attempt atau material sudah dipakai. Muat ulang data lalu coba lagi.';
    }
    if (details === 'STALE_REVISION' || /STALE_REVISION/.test(message)) return 'Data sudah berubah. Muat ulang data sebelum mencoba lagi.';
    if (details === 'ACTION_KEY_REUSED' || /ACTION_KEY_REUSED/.test(message)) return 'Operasi ini sudah dipakai untuk input berbeda. Muat ulang data sebelum mencoba lagi.';
    if (message && !looksLikeJson(message)) return message;
    if (code) return `Operasi gagal (kode ${code}).`;
  }
  return 'Operasi gagal tanpa detail.';
}