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
  /** Sampling request id — also the gallery selection key. */
  readonly id: string;
  readonly name: string;
  readonly brand: string;
  readonly code: string;
  /** Kode desain sample tanpa nomor attempt, misalnya SMPL_LVU-01. */
  readonly sampleCode: string;
  readonly photo: string | null;
  readonly version: number | null;
  readonly attempt: number | null;
  readonly approved: boolean;
  readonly clientId: string;
  readonly productId: string;
  readonly requestId: string;
  readonly attemptId: string;
  readonly bomRevision: number;
}

function sameIdentity(master: OrderEntryMasterProduct, request: SamplingRequest): boolean {
  return String(master.client_id) === request.clientId
    && master.nama_produk.trim().toLowerCase() === request.product.trim().toLowerCase();
}

/**
 * Eligible products for Create New Order V2.
 *
 * A product is eligible only when the active attempt is Completed + Approved
 * and its latest BOM has been confirmed with at least one line — the same
 * guard `order_entry_save_with_sample` enforces. No sample/attempt is invented
 * from partial or rejected history.
 */
export function orderEntryProducts(input: {
  requests: readonly SamplingRequest[];
  clients: readonly OrderEntryProductClient[];
  masterProducts: readonly OrderEntryMasterProduct[];
}): OrderEntryProduct[] {
  const clientNames = new Map(
    input.clients
      .filter(client => Number.isSafeInteger(client.id) && client.id > 0)
      .map(client => [String(client.id), client.namaClient.trim()]),
  );
  const masterByAttempt = new Map(
    input.masterProducts
      .filter(master => master.sampling_attempt_id)
      .map(master => [master.sampling_attempt_id, master]),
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

    const linked = masterByAttempt.get(attempt.id);
    // The master row must describe the same client/product as the approved
    // attempt; a stale or mismatched row must not lend its Product ID.
    const master = linked && sameIdentity(linked, request) ? linked : undefined;
    const productId = master?.product_id.trim() || master?.kode_produk.trim() || samplingProductCode(request.sampleCode);
    const photo = attempt.mediaRefs.find(ref => ref.mediaType === 'PHOTO')?.path
      ?? request.requestDetails?.designPhoto?.path
      ?? master?.foto_url
      ?? null;
    const attemptNumber = parseSamplingCode(attempt.sampleCode ?? request.sampleCode)?.number
      ?? (Number.isSafeInteger(attempt.sequence) ? attempt.sequence : null);

    products.push({
      id: request.id,
      name: request.product,
      brand,
      code: productId,
      sampleCode: designCode(request.sampleCode),
      photo,
      version: attempt.designVersion ?? null,
      attempt: attemptNumber,
      approved: attempt.decision.value === 'APPROVED',
      clientId: request.clientId,
      productId,
      requestId: request.id,
      attemptId: attempt.id,
      bomRevision: bom.revision,
    });
  }

  return products.sort((left, right) =>
    left.brand.localeCompare(right.brand, 'id-ID')
    || left.name.localeCompare(right.name, 'id-ID')
    || left.code.localeCompare(right.code, 'id-ID')
    || left.id.localeCompare(right.id));
}
