import type { MaterialSourcingRow } from '../services/productionOrders.ts';

// Show each size separately: mutually exclusive rates are not additive.
export function materialSubtotals(materials: MaterialSourcingRow[]) {
  const sizes = new Set(materials.flatMap(m => m.sizeRates?.map(r => r.size) ?? []));
  if (!sizes.size) sizes.add('');
  return Array.from(sizes, size => {
    let sum = 0;
    for (const m of materials) {
      if (m.providedBy === 'CLIENT') continue;
      const qty = m.sizeRates?.length ? m.sizeRates.find(r => r.size === size)?.qtyPerPiece : m.qtyPerPiece;
      if (m.unitPrice == null || qty == null) return { size, value: null };
      sum += Math.round(m.unitPrice * qty);
    }
    return { size, value: sum };
  });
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
