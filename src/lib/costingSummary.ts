import type { SizePlan } from './materialRequirement.ts';
import type { MaterialSourcingRow } from '../services/productionOrders.ts';

// Show each size separately: mutually exclusive rates are not additive.
export function materialSubtotals(materials: MaterialSourcingRow[], plans: readonly SizePlan[] = []) {
  if (materials.some(m => m.variationColor)) {
    return plans.map(plan => {
      const color = plan.color?.trim();
      const size = plan.size?.trim().toUpperCase();
      const label = [color, size].filter(Boolean).join(' · ');
      const applicable = materials.filter(m => !m.variationColor || m.variationColor === color);
      return { size: label, value: subtotal(applicable, size ?? '') };
    });
  }
  const sizes = new Set(materials.flatMap(m => m.sizeRates?.map(r => r.size) ?? []));
  if (!sizes.size) sizes.add('');
  return Array.from(sizes, size => ({ size, value: subtotal(materials, size) }));
}

function subtotal(materials: MaterialSourcingRow[], size: string) {
  let sum = 0;
  for (const m of materials) {
    if (m.providedBy === 'CLIENT') continue;
    const qty = m.sizeRates?.length ? m.sizeRates.find(r => r.size.toUpperCase() === size.toUpperCase())?.qtyPerPiece : m.qtyPerPiece;
    if (m.unitPrice == null || qty == null) return null;
    sum += Math.round(m.unitPrice * qty);
  }
  return sum;
}

export function breakdown(rows: {key:string; value:number|null}[]) {
  const groups = [
    { label:'Produksi', color:'#206953', amount:0 },
    { label:'Operasional', color:'#729ad7', amount:0 },
    { label:'Material', color:'#97a2ad', amount:0 },
    { label:'Margin', color:'#e5ad59', amount:0 },
  ];
  for (const row of rows) {
    const index = row.key === 'margin' ? 3 : row.key === 'material_basic' ? 2 : row.key === 'operational' ? 1 : 0;
    groups[index].amount += row.value ?? 0;
  }
  return groups.filter(g => g.amount > 0);
}
