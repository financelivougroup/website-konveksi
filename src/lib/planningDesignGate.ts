// ---------------------------------------------------------------------------
// Gerbang desain penjahit (Register Design → Planning Jahit)
//
// Backend menolak planning yang belum punya desain lolos tes dengan kode
// `TAILOR_DESIGN_REQUIRED` / `TAILOR_ORDER_INVALID`. Halaman menyaring pilihan
// PO lebih dulu supaya user tidak memilih PO yang pasti ditolak, tetapi
// penolakan backend tetap ditampilkan apa adanya (data bisa basi).
//
// Kunci PO selalu `product_note` (PO internal), bukan Kode Produksi Client:
// satu kode client bisa menaungi beberapa PO (mis. Lily Dress B01/B02/B03),
// jadi memakai kode client sebagai key akan menggabungkannya. Nama produk mengikuti PO, bukan nama pada tes lama.
//
// Tipe di sini sengaja struktural agar tidak menarik modul React/komponen.
// ---------------------------------------------------------------------------

import { friendlyError } from './friendlyError.ts';

export interface TailorDesignGateRow {
  namaPenjahit: string;
  productNote: string | null;
  product: string;
}

export interface TailorDesignGateBundle {
  tailors: readonly { id: number; name: string }[];
  orderDesignKeys?: Record<string, readonly string[]>;
  designs: readonly { key: string; product: string; brand?: string; version?: number; orders: readonly string[] }[];
  records: readonly {
    tailorId: number;
    version?: number;
    tailor: string;
    designKey: string;
    product: string;
    brand: string;
    status: string;
  }[];
}

export interface EligiblePoOption {
  /** Nilai pilihan = `product_note` kanonik (PO internal). */
  value: string;
  productNote: string;
  product: string;
  brand: string;
  designKey: string;
  tailor: string;
  clientCode: string;
}

export function normalizeDesignCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

export function normalizeDesignName(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** `PDFF_...` adalah bentuk lama `product_note` (snapshot terbalik). */
export function isLegacyProductNote(value: string | null | undefined): boolean {
  return /^PDFF_/i.test((value ?? '').trim());
}

/** Alias berasal dari SQL untuk satu PO saja, bukan relasi transitif antar desain. */
function approvedKeys(bundle: TailorDesignGateBundle, tailor: string, seed?: string) {
  const name = normalizeDesignName(tailor);
  const active = bundle.tailors.filter(item => normalizeDesignName(item.name) === name);
  if (!name || active.length !== 1) return new Map<string, number | undefined>();
  return new Map(bundle.records.filter(record =>
    record.status === 'approved' && record.tailorId === active[0].id &&
    (!seed || record.designKey === seed),
  ).map(record => [record.designKey, record.version] as const));
}

function qualification(
  bundle: TailorDesignGateBundle,
  approved: Map<string, number | undefined>,
  design: TailorDesignGateBundle['designs'][number],
  code: string,
  id?: string | null,
) {
  const map = bundle.orderDesignKeys;
  // RPC lama tanpa peta: hanya desain dan versi persis. Jika peta tersedia,
  // referensi yang hilang bisa ambigu; jangan menebak dari nama atau desain.
  if (!map) {
    return approved.has(design.key) && approved.get(design.key) === design.version ? design.key : undefined;
  }
  const keys = (id && map[id]) || map[code];
  if (keys?.[0] !== design.key) return undefined;
  return keys.find(candidate => approved.has(candidate));
}

export interface PlanningOrder {
  productionCode: string;
  sourceOrderId: string | null;
  clientCode: string;
  product: string;
  createdAt?: string | null;
}

/** Saat tanggal impor sama, urutkan periode dan nomor urut PO secara numerik. */
function poRank(code: string) {
  const period = code.split('/')[2] ?? '';
  const sequence = Number(/\/G(\d+)$/i.exec(code)?.[1] ?? 0);
  return { period, sequence };
}

export function eligiblePoOptions(
  bundle: TailorDesignGateBundle | null | undefined,
  tailor: string,
  orders?: readonly PlanningOrder[] | ((productNote: string) => string),
  seed?: string,
): EligiblePoOption[] {
  if (!bundle) return [];
  const approved = approvedKeys(bundle, tailor, seed);
  if (!approved.size) return [];
  const active = new Map<string, PlanningOrder>();
  if (orders && typeof orders !== 'function') {
    for (const row of orders) active.set(normalizeDesignCode(row.productionCode), row);
  }
  const options = new Map<string, EligiblePoOption>();
  for (const design of bundle.designs) {
    const codes = design.orders.map(code => code.trim()).filter(Boolean);
    const internal = codes.filter(code => !isLegacyProductNote(code));
    for (const code of internal.length ? internal : codes) {
      const normalized = normalizeDesignCode(code);
      const row = active.get(normalized);
      if (orders && typeof orders !== 'function' && !row) continue;
      const designKey = qualification(bundle, approved, design, code, row?.sourceOrderId);
      if (!designKey || options.has(normalized)) continue;
      options.set(normalized, {
        value: code, productNote: code, product: row?.product || design.product,
        brand: design.brand ?? '', designKey, tailor,
        clientCode: row?.clientCode ?? (typeof orders === 'function' ? orders(code) : ''),
      });
    }
  }
  return [...options.values()].sort((a, b) => {
    const date = (code: string) => active.get(normalizeDesignCode(code))?.createdAt ?? '';
    const left = poRank(a.value);
    const right = poRank(b.value);
    return date(b.value).localeCompare(date(a.value)) || right.period.localeCompare(left.period) ||
      right.sequence - left.sequence || b.value.localeCompare(a.value, 'id', { numeric: true });
  });
}

/** Nama sampel bisa berbeda dari nama produksi. SQL memvalidasi produk draft terhadap PO. */
export function isTailorEligible(
  bundle: TailorDesignGateBundle | null | undefined,
  tailor: string,
  productNote: string | null | undefined,
  product: string | null | undefined,
): boolean {
  const code = normalizeDesignCode(productNote);
  const wantedProduct = normalizeDesignName(product);
  if (!code || !wantedProduct || !bundle) return false;
  const approved = approvedKeys(bundle, tailor);
  return bundle.designs.some(design => (bundle.orderDesignKeys || normalizeDesignName(design.product) === wantedProduct) &&
    design.orders.some(order => normalizeDesignCode(order) === code &&
      qualification(bundle, approved, design, order.trim())));
}

/** Baris terpilih yang belum layak di-approve; dipakai untuk blokir bulk. */
export function unqualifiedApprovalRows<T extends TailorDesignGateRow>(
  bundle: TailorDesignGateBundle | null | undefined,
  rows: readonly T[],
): T[] {
  return rows.filter(
    (row) => !isTailorEligible(bundle, row.namaPenjahit, row.productNote, row.product),
  );
}

/** Pesan penolakan backend dalam kalimat yang bisa ditindaklanjuti. */
export function describeDesignError(message: string): string {
  const raw = (message ?? '').trim();
  if (raw.includes('TAILOR_DESIGN_REQUIRED')) {
    return 'Desain penjahit ini belum lolos tes.';
  }
  if (raw.includes('TAILOR_ORDER_INVALID')) {
    return 'PO tidak sesuai desain yang lolos untuk penjahit ini.';
  }
  if (raw.includes('TAILOR_REAPPROVAL_REQUIRED')) {
    return 'PO, bulan target, produk, kode client, atau penjahit berubah. Simpan sebagai draft lalu setujui lagi.';
  }
  return friendlyError(raw);
}

/**
 * Baris planning yang sudah `approved` wajib kembali ke `draft` bila PO,
 * bulan target, produk, kode client, atau penjahitnya berubah — approval lama
 * tidak berlaku untuk penugasan yang berbeda (backend menolak dengan
 * `TAILOR_REAPPROVAL_REQUIRED`).
 */
export function requiresDraftReset(
  before: {
    namaPenjahit: string;
    productNote: string | null;
    bulanTarget: string;
    status: string;
    product?: string | null;
    clientProductionCode?: string | null;
  },
  next: {
    namaPenjahit: string;
    productNote: string | null;
    bulanTarget: string;
    product?: string | null;
    clientProductionCode?: string | null;
  },
): boolean {
  if (before.status !== 'approved') return false;
  return (
    normalizeDesignName(before.namaPenjahit) !== normalizeDesignName(next.namaPenjahit) ||
    normalizeDesignCode(before.productNote) !== normalizeDesignCode(next.productNote) ||
    (before.bulanTarget ?? '') !== (next.bulanTarget ?? '') ||
    normalizeDesignName(before.product) !== normalizeDesignName(next.product) ||
    normalizeDesignCode(before.clientProductionCode) !== normalizeDesignCode(next.clientProductionCode)
  );
}
