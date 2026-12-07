import type { MaterialReceiptLine, MaterialSourcingRow, ProductionMaterialReceipt } from '@/services/productionOrders';

/**
 * Draft rows for the Receive step.
 *
 * Only material the client provides can be received; Konveksi buys its own.
 * `qtyPerPiece × total planned qty` is a starting suggestion — the receiver
 * edits it because what actually arrived rarely matches the BOM estimate.
 */
export interface DraftRow {
  key: string;
  material: string;
  unit: string;
  qty: string;
  /** Manual rows are added by the receiver and may be removed again. */
  manual: boolean;
}

let receiveRowSequence = 0;

export function newReceiveRow(seed: Partial<Omit<DraftRow, 'key'>> = {}): DraftRow {
  receiveRowSequence += 1;
  return { key: `receive-row-${receiveRowSequence}`, material: '', unit: '', qty: '', manual: true, ...seed };
}

export function prefillQty(qtyPerPiece: number, totalPlannedQty: number | null): string {
  if (totalPlannedQty == null || !Number.isFinite(totalPlannedQty) || totalPlannedQty <= 0) return '';
  const qty = qtyPerPiece * totalPlannedQty;
  return Number.isFinite(qty) && qty > 0 ? String(Number(qty.toFixed(3))) : '';
}

/** Client rows only, with saved receipt quantities taking precedence over the estimate. */
export function draftRows(
  sourcing: readonly MaterialSourcingRow[],
  receipt: ProductionMaterialReceipt | null,
  totalPlannedQty: number | null,
): DraftRow[] {
  const received = new Map<string, MaterialReceiptLine>();
  for (const line of receipt?.lines ?? []) received.set(line.material.trim().toLowerCase(), line);
  return sourcing
    .filter(row => row.providedBy === 'CLIENT')
    .map((row) => {
      const saved = received.get(row.materialId.trim().toLowerCase());
      return newReceiveRow({
        material: row.materialId,
        unit: saved?.unit ?? row.unit,
        qty: saved ? String(saved.qty) : prefillQty(row.qtyPerPiece, totalPlannedQty),
        manual: false,
      });
    });
}

/** Payload for `production_material_receipt_save`: only filled, positive rows are sent. */
export function receiptLines(rows: readonly DraftRow[]): { lines: MaterialReceiptLine[]; error: string | null } {
  const lines: MaterialReceiptLine[] = [];
  for (const [index, row] of rows.entries()) {
    const material = row.material.trim();
    const qtyText = row.qty.trim();
    const unit = row.unit.trim();
    if (!material && !qtyText && !unit) continue;
    if (!material) return { lines: [], error: `Material baris ${index + 1} wajib diisi` };
    if (!qtyText) continue;
    const qty = Number(qtyText);
    if (!Number.isFinite(qty) || qty <= 0) return { lines: [], error: `Qty diterima baris ${index + 1} harus angka lebih dari 0` };
    if (!unit) return { lines: [], error: `Satuan baris ${index + 1} wajib diisi` };
    lines.push({ material, qty, unit });
  }
  return { lines, error: null };
}
