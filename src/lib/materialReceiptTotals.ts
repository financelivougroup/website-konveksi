type Receipt = { unit: string; qty: number; qtyM: number | null };

export function receiptTotals(receivedM: number | null, receipts: readonly Receipt[]) {
  const units = new Map<string, number>();
  for (const receipt of receipts) {
    if (receipt.qtyM !== null) continue;
    const unit = receipt.unit.trim().toLowerCase() || 'tanpa satuan';
    units.set(unit, (units.get(unit) ?? 0) + receipt.qty);
  }
  const parts = Array.from(units, ([unit, qty]) => `${qty.toLocaleString('id-ID', { maximumFractionDigits: 6 })} ${unit}`);
  if (receivedM !== null) {
    const metres = receivedM.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    parts.unshift(units.size ? `${metres} m` : metres);
  }
  return { mixed: units.size > 0, value: parts.join(' · ') || '—' };
}
