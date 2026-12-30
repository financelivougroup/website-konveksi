import type { AppRole } from '@/types/pipeline';
import type { DeliveryLine } from '@/services/delivery';
import type { KanbanGroup } from './kanban';
import type { ProductionLifecycleStage } from './productionLifecycle';

export type ProductionBalance = { sewing: number; finishing: number; sent: number };

/** Use whole POs, not the search-filtered WOs on the board. delivered excludes reservations. */
export function productionBalances(lines: readonly Pick<DeliveryLine, 'orderId' | 'cutting' | 'sewing' | 'finished' | 'delivered'>[]) {
  const balances = new Map<string, ProductionBalance>();
  for (const line of lines) {
    const balance = balances.get(line.orderId) ?? { sewing: 0, finishing: 0, sent: 0 };
    balance.sewing += Math.max(0, line.cutting - line.sewing);
    balance.finishing += Math.max(0, line.cutting - line.finished);
    balance.sent += line.delivered;
    balances.set(line.orderId, balance);
  }
  return balances;
}

/** The preparation slice the board reads. A snapshot alone is not execution. */
export interface ProductionBoardPreparation {
  snapshot: unknown;
  marker: unknown;
  readiness: { fabric: { ready: boolean }; material: { ready: boolean }; marker: { ready: boolean } } | null;
}

const KNOWN_STAGES: readonly ProductionLifecycleStage[] = ['REQUEST', 'COSTING', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED'];

/** Unknown values are not a stage; callers fall back to the derived mapping. */
export function isProductionLifecycleStage(value: unknown): value is ProductionLifecycleStage {
  return typeof value === 'string' && (KNOWN_STAGES as readonly string[]).includes(value);
}

/**
 * Roles the deployed `production_require_write` gate accepts.
 *
 * The server is authoritative; this allow-list only decides whether the UI
 * offers the action. A role added later stays hidden until it is named here.
 */
export const PRODUCTION_LIFECYCLE_WRITE_ROLES: readonly AppRole[] = ['owner', 'inventory', 'finance'];

/** The Request → Costing action belongs to Request cards seen by a writer role. */
export function canAdvanceProductionToCosting(
  stage: string,
  role: AppRole | null | undefined,
): boolean {
  return stage === 'REQUEST' && role != null && PRODUCTION_LIFECYCLE_WRITE_ROLES.includes(role);
}

/** Costing is approved by owner or supervisor while the order waits in Costing. */
export const PRODUCTION_APPROVAL_ROLES: readonly AppRole[] = ['owner', 'supervisor', 'finance'];

export function canApproveProductionCosting(
  stage: string,
  role: AppRole | null | undefined,
): boolean {
  return stage === 'COSTING' && role != null && PRODUCTION_APPROVAL_ROLES.includes(role);
}

/** Receiving client material is approved by owner or supervisor while the order is in Receive. */
export function canApproveProductionReceipt(
  stage: string,
  role: AppRole | null | undefined,
): boolean {
  return stage === 'RECEIVE' && role != null && PRODUCTION_APPROVAL_ROLES.includes(role);
}

/** A Request may only enter Costing after its material sourcing was saved complete. */
export function requestMaterialsIncomplete(rows: readonly {
  materialId: string;
  unit: string;
  qtyPerPiece: number | null;
  providedBy: string | null;
  sizeRates?: readonly { size: string; qtyPerPiece: number }[];
}[]): boolean {
  if (rows.length === 0) return true;
  return rows.some(row => !row.materialId.trim()
    || !row.unit.trim()
    || (row.providedBy !== 'CLIENT' && row.providedBy !== 'KONVEKSI')
    || row.qtyPerPiece == null || !(row.qtyPerPiece > 0)
    || (row.sizeRates?.some(rate => !(rate.qtyPerPiece > 0)) ?? false));
}

/**
 * Server refusal → sentence the board shows as-is.
 *
 * Each code names the step that can clear it instead of echoing SQL, so the
 * owner sees what to do rather than what the database rejected.
 */
export function productionAdvanceErrorMessage(message: string | null | undefined): string {
  const raw = message?.trim() ?? '';
  if (/SAMPLE_REQUIRED|SAMPLE_IDENTITY_MISMATCH|INELIGIBLE_SAMPLE/.test(raw)) {
    return 'Pilih dan simpan sample Completed yang sesuai sebelum Costing.';
  }
  if (raw.includes('REQUEST_MATERIALS_REQUIRED')) {
    return 'Lengkapi sumber material Request (penyedia dan Qty/pcs lebih dari 0) sebelum Costing.';
  }
  if (raw.includes('ORDER_REQUEST_STAGE_REQUIRED')) {
    return 'Order hanya dapat diubah selama tahap Request.';
  }
  if (raw.includes('INCOMPLETE_PLANS')) {
    return 'Qty Planning belum lengkap. Isi Qty Planning lebih dari 0 untuk setiap variasi, lalu coba lagi.';
  }
  if (raw.includes('PRICE_NOT_APPROVABLE')) {
    return 'Harga per potong belum lengkap. Isi total harga lebih dari Rp0 sebelum ACC Costing.';
  }
  if (raw.includes('MATERIAL_NOT_RECEIVED')) {
    return 'Penerimaan material client belum lengkap. Catat qty dan bukti penerimaan untuk setiap material dari client.';
  }
  if (raw.includes('MARKER_NOT_READY')) {
    return 'Gelar kain belum diisi. Isi minimal satu baris gelar kain di step Prepare (PIC, tanggal, panjang 1 gelar, jumlah gelar) lalu simpan sebelum memindahkan order ke Cutting.';
  }
  if (raw.includes('PREPARATION_NOT_READY')) {
    return 'Preparation belum siap untuk Cutting.';
  }
  if (/FORBIDDEN|permission|not authorized|hanya role/i.test(raw)) {
    return 'Role Anda tidak berwenang memindahkan tahap order ini.';
  }
  return raw || 'Tahap order gagal dipindahkan. Coba lagi.';
}

/** Backwards-compatible name for callers that only rendered the Prepare refusal. */
export const prepareAdvanceErrorMessage = productionAdvanceErrorMessage;

/** Display-only compatibility mapping, never a saved transition or completion receipt. */
export function legacyProductionBoardStage(group: KanbanGroup, preparation?: ProductionBoardPreparation): ProductionLifecycleStage {
  // The server alone can confirm delivery eligibility or explicit closure.
  if (group.status === 'FINISHED' || group.status === 'INVOICED') return 'PROGRESS';
  if (group.workOrders.some(wo => (wo.sewingTotal ?? 0) > 0 || (wo.finishingTotal ?? 0) > 0)) return 'PROGRESS';
  if (group.workOrders.some(wo => (wo.cuttingTotal ?? 0) > 0)) return 'CUTTING';
  // A saved order keeps a preparation snapshot from the moment it is written,
  // before any Work Order exists. Without Work Orders the order is still a
  // Request: the snapshot and readiness flags are preparation artifacts, not
  // evidence that production started. This is what keeps a Request-lane card
  // opening on Request instead of jumping to Prepare.
  if (group.workOrders.length === 0) return 'REQUEST';
  if (preparation?.marker && preparation.readiness?.fabric.ready && preparation.readiness.material.ready && preparation.readiness.marker.ready) return 'CUTTING';
  if (preparation?.snapshot) return 'PREPARE';
  return 'REQUEST';
}

/**
 * Single source of truth for a card's board stage: lanes and the opened detail
 * both resolve the same preparation record through the same order id.
 *
 * Server projections take precedence, including Delivery for legacy orders.
 * Missing entries fall back to local production evidence only.
 */
export function productionBoardStageForGroup(
  group: KanbanGroup,
  preparations: Readonly<Record<string, ProductionBoardPreparation | undefined>>,
  lifecycleStages?: Readonly<Record<string, string>>,
): ProductionLifecycleStage {
  const orderId = group.sourceOrderId ?? group.workOrders[0]?.sourceOrderId;
  const explicit = orderId ? lifecycleStages?.[orderId] : undefined;
  if (isProductionLifecycleStage(explicit)) return explicit;
  return legacyProductionBoardStage(group, orderId ? preparations[orderId] : undefined);
}