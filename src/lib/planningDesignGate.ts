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
// jadi memakai kode client sebagai key akan menggabungkannya. Snapshot nama
// penjahit/produk di record dipakai untuk mencocokkan, bukan nama terkini.
//
// Tipe di sini sengaja struktural agar tidak menarik modul React/komponen.
// ---------------------------------------------------------------------------

export interface TailorDesignGateRow {
  namaPenjahit: string;
  productNote: string | null;
  product: string;
}

export interface TailorDesignGateBundle {
  tailors: readonly { id: number; name: string }[];
  designs: readonly { key: string; orders: readonly string[] }[];
  records: readonly {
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

/**
 * PO yang boleh dipakai seorang penjahit: hanya dari desain berstatus
 * `approved` milik penjahit aktif itu. `clientCodeFor` dipakai untuk mengenali
 * pasangan PO internal + PDFF lama dari order yang sama; PO internal selalu
 * dipilih sebagai kunci, PDFF hanya dipakai bila tidak ada PO internal.
 */
export function eligiblePoOptions(
  bundle: TailorDesignGateBundle | null | undefined,
  tailor: string,
  clientCodeFor: (productNote: string) => string = () => '',
): EligiblePoOption[] {
  if (!bundle || !normalizeDesignName(tailor)) return [];
  if (!bundle.tailors.some((item) => normalizeDesignName(item.name) === normalizeDesignName(tailor))) {
    return [];
  }
  const designs = new Map(bundle.designs.map((design) => [design.key, design]));
  const seen = new Set<string>();
  const options: EligiblePoOption[] = [];

  for (const record of bundle.records) {
    if (record.status !== 'approved') continue;
    if (normalizeDesignName(record.tailor) !== normalizeDesignName(tailor)) continue;
    const design = designs.get(record.designKey);
    if (!design) continue;

    const orders = design.orders.map((order) => order.trim()).filter(Boolean);
    const canonical = orders.filter((order) => !isLegacyProductNote(order));
    const legacy = orders.filter((order) => isLegacyProductNote(order));
    const canonicalClients = new Set(
      canonical.map((order) => clientCodeFor(order)).filter(Boolean),
    );
    const canonicalCodes = new Set(canonical.map((order) => normalizeDesignCode(order)));

    const candidates = canonical.map((order) => order);
    for (const order of legacy) {
      const clientCode = clientCodeFor(order);
      // Snapshot terbalik mencantumkan PO internal DAN PDFF untuk order yang
      // sama. PO internal sudah mewakili order itu, jadi PDFF kembarnya dibuang:
      // kode client PDFF bisa berupa PO internal itu sendiri (kolom tertukar).
      if (
        canonical.length > 0 &&
        (!clientCode ||
          canonicalClients.has(clientCode) ||
          canonicalCodes.has(normalizeDesignCode(clientCode)))
      ) {
        continue;
      }
      candidates.push(order);
    }

    for (const order of candidates) {
      const key = normalizeDesignCode(order);
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        value: order,
        productNote: order,
        product: (record.product ?? '').trim(),
        brand: (record.brand ?? '').trim(),
        designKey: record.designKey,
        tailor: record.tailor,
        clientCode: clientCodeFor(order),
      });
    }
  }

  return options;
}

/**
 * Kelayakan satu baris planning: penjahit aktif punya record `approved` untuk
 * desain yang memuat PO tersebut, dan nama produk harus sama persis dengan
 * snapshot desain. Semua kegagalan (termasuk bundle belum termuat) berarti
 * belum layak.
 */
export function isTailorEligible(
  bundle: TailorDesignGateBundle | null | undefined,
  tailor: string,
  productNote: string | null | undefined,
  product: string | null | undefined,
): boolean {
  const code = normalizeDesignCode(productNote);
  const wantedProduct = normalizeDesignName(product);
  if (!code || !wantedProduct || !bundle) return false;
  // Backend hanya menerima penjahit Aktif berposisi Penjahit dengan nama unik;
  // daftar `tailors` di bundle adalah sumber yang sama.
  if (!bundle.tailors.some((item) => normalizeDesignName(item.name) === normalizeDesignName(tailor))) {
    return false;
  }
  const designs = new Map(bundle.designs.map((design) => [design.key, design]));

  return bundle.records.some((record) => {
    if (record.status !== 'approved') return false;
    if (normalizeDesignName(record.tailor) !== normalizeDesignName(tailor)) return false;
    if (normalizeDesignName(record.product) !== wantedProduct) return false;
    const design = designs.get(record.designKey);
    return (design?.orders ?? []).some((order) => normalizeDesignCode(order) === code);
  });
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

/** Pesan penolakan backend; kode guard dipertahankan agar mudah ditelusuri. */
export function describeDesignError(message: string): string {
  const raw = (message ?? '').trim();
  if (raw.includes('TAILOR_DESIGN_REQUIRED')) {
    return '❌ Desain penjahit belum lolos tes — approval ditolak backend. (TAILOR_DESIGN_REQUIRED)';
  }
  if (raw.includes('TAILOR_ORDER_INVALID')) {
    return '❌ PO tidak sesuai desain yang lolos untuk penjahit ini — approval ditolak backend. (TAILOR_ORDER_INVALID)';
  }
  if (raw.includes('TAILOR_REAPPROVAL_REQUIRED')) {
    return '❌ PO, bulan target, produk, kode client, atau penjahit berubah pada baris approved — simpan ulang sebagai draft lalu approve lagi. (TAILOR_REAPPROVAL_REQUIRED)';
  }
  return `❌ Error: ${raw}`;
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
