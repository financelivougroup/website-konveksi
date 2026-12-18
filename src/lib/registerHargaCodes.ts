import { isAutoProductionCode } from './orderEntry.ts';

// Some imported snapshots stored the PO and PDFF in opposite columns.
// Keep both historical values: the linked order may have changed since pricing.
export function registerHargaCodes(productionCode: string | null, clientProductionCode: string | null) {
  if (/^PDFF_/i.test(productionCode?.trim() ?? '') && isAutoProductionCode(clientProductionCode)) {
    return { productionCode: clientProductionCode, clientProductionCode: productionCode };
  }
  return { productionCode, clientProductionCode };
}
