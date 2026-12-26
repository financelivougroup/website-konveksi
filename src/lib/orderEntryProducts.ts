import { requiresPdff, type PdffOrder } from './clientProductionCodes.ts';
import { productionNamesOf, type DesignLink } from './designLinks.ts';
import { parseSamplingCode, samplingProductCode } from './sampling.ts';
import { designCode } from './samplingDesign.ts';
import type { SamplingRequest } from '../types/sampling.ts';

/** Minimal master-product projection needed to link an approved attempt. */
export interface OrderEntryMasterProduct {
  readonly id: number;
  readonly client_id: number;
  readonly kode_produk: string;
  readonly product_id: string;
  readonly nama_produk: string;
  readonly foto_url: string | null;
  readonly sampling_attempt_id: string;
}

export interface OrderEntryProductClient {
  readonly id: number;
  readonly namaClient: string;
}

export interface OrderEntryProduct {
  /** Kunci pilihan galeri dari `orderProductId`. */
  readonly id: string;
  /** Nama yang tampil: nama produksi untuk Livou dan Cassca, nama Sampling untuk client lain. */
  readonly name: string;
  /** Nama di Sampling, untuk mencocokkan desain yang belum tersambung. */
  readonly sampleName: string;
  readonly brand: string;
  readonly code: string;
  /** Kode desain sample tanpa nomor attempt, misalnya SMPL_LVU-01. */
  readonly sampleCode: string;
  readonly photo: string | null;
  readonly version: number | null;
  readonly attempt: number | null;
  readonly approved: boolean;
  /** Client order. */
  readonly clientId: string;
  /** Pemilik sample di Sampling. Beda dengan `clientId` hanya untuk sample bersama Livou dan Cassca. */
  readonly sampleClientId: string;
  readonly productId: string;
  readonly requestId: string;
  readonly attemptId: string;
  readonly bomRevision: number;
}

/** Satu sample bisa tampil sebagai produk dua client, jadi id request saja tidak unik. */
export function orderProductId(clientId: string, requestId: string): string {
  return `${clientId}:${requestId}`;
}

function sameProduct(master: OrderEntryMasterProduct, request: SamplingRequest): boolean {
  return master.nama_produk.trim().toLowerCase() === request.product.trim().toLowerCase();
}

/** Order Livou dan Cassca datang dari Pancake, jadi desain yang sudah tersambung memakai nama produksinya. */
function displayName(links: readonly DesignLink[], clientId: string, brand: string, request: SamplingRequest): string {
  const names = requiresPdff(brand) ? productionNamesOf(links, { clientId, sampleCode: request.sampleCode }) : [];
  return names.join(', ') || request.product;
}

function byBrandAndName(left: OrderEntryProduct, right: OrderEntryProduct): number {
  return left.brand.localeCompare(right.brand, 'id-ID')
    || left.name.localeCompare(right.name, 'id-ID')
    || left.code.localeCompare(right.code, 'id-ID')
    || left.id.localeCompare(right.id);
}

/**
 * Eligible products for Create New Order V2.
 *
 * A product is eligible only when the active attempt is Completed + Approved
 * and its latest BOM has been confirmed with at least one line — the same
 * guard `order_entry_save_with_sample` enforces. No sample/attempt is invented
 * from partial or rejected history.
 *
 * Satu sample Livou atau Cassca juga menjadi produk brand pasangannya bila brand
 * itu sudah menyambungkan produknya ke desain ini di Register Product.
 */
export function orderEntryProducts(input: {
  requests: readonly SamplingRequest[];
  clients: readonly OrderEntryProductClient[];
  masterProducts: readonly OrderEntryMasterProduct[];
  links: readonly DesignLink[];
}): OrderEntryProduct[] {
  const clientNames = new Map(
    input.clients
      .filter(client => Number.isSafeInteger(client.id) && client.id > 0)
      .map(client => [String(client.id), client.namaClient.trim()]),
  );
  // Sample bersama punya satu baris master per client untuk attempt yang sama.
  const masterByAttempt = new Map(
    input.masterProducts
      .filter(master => master.sampling_attempt_id)
      .map(master => [`${master.client_id}:${master.sampling_attempt_id}`, master]),
  );

  const products: OrderEntryProduct[] = [];
  for (const request of input.requests) {
    if (request.stage !== 'COMPLETED') continue;
    const attempt = request.attempts.find(entry => entry.id === request.activeAttemptId);
    if (!attempt || attempt.stage !== 'COMPLETED' || attempt.decision?.value !== 'APPROVED') continue;
    const bom = attempt.bomRevisions.at(-1);
    if (!bom || !bom.confirmation || bom.lines.length === 0) continue;

    const brand = clientNames.get(request.clientId);
    if (!brand) continue;

    // The master row must describe the same client/product as the approved
    // attempt; a stale or mismatched row must not lend its Product ID.
    const masterOf = (clientId: string) => {
      const linked = masterByAttempt.get(`${clientId}:${attempt.id}`);
      return linked && sameProduct(linked, request) ? linked : undefined;
    };
    const sampleCode = designCode(request.sampleCode);
    const photo = attempt.mediaRefs.find(ref => ref.mediaType === 'PHOTO')?.path
      ?? request.requestDetails?.designPhoto?.path
      ?? masterOf(request.clientId)?.foto_url
      ?? null;
    const attemptNumber = parseSamplingCode(attempt.sampleCode ?? request.sampleCode)?.number
      ?? (Number.isSafeInteger(attempt.sequence) ? attempt.sequence : null);
    const borrowers = !requiresPdff(brand) ? [] : [...clientNames].filter(([clientId, name]) =>
      clientId !== request.clientId && requiresPdff(name)
      && input.links.some(link => link.clientId === clientId && link.sampleCode === sampleCode));

    for (const [clientId, clientName] of [[request.clientId, brand] as const, ...borrowers]) {
      const master = masterOf(clientId);
      const productId = master?.product_id.trim() || master?.kode_produk.trim() || samplingProductCode(request.sampleCode);
      products.push({
        id: orderProductId(clientId, request.id),
        name: displayName(input.links, clientId, clientName, request),
        sampleName: request.product,
        brand: clientName,
        code: productId,
        sampleCode,
        photo,
        version: attempt.designVersion ?? null,
        attempt: attemptNumber,
        approved: attempt.decision.value === 'APPROVED',
        clientId,
        sampleClientId: request.clientId,
        productId,
        requestId: request.id,
        attemptId: attempt.id,
        bomRevision: bom.revision,
      });
    }
  }

  return products.sort(byBrandAndName);
}

/** Produk yang terpilih bersama PDFF memakai nama produk PDFF itu; yang lain tetap. */
export function withPdffName(
  products: readonly OrderEntryProduct[],
  selectedId: string | undefined,
  pdff: Pick<PdffOrder, 'clientId' | 'product'> | null,
): OrderEntryProduct[] {
  return products
    .map(item => pdff && item.id === selectedId && item.clientId === pdff.clientId ? { ...item, name: pdff.product } : item)
    .sort(byBrandAndName);
}
