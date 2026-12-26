/** An incomplete plan is not a zero requirement or a partial total. */
export function totalMaterialPlan(variations: readonly { plannedQuantity?: number | null }[]): number | null {
  let total = 0;
  for (const { plannedQuantity } of variations) {
    if (plannedQuantity == null || !Number.isSafeInteger(plannedQuantity) || plannedQuantity <= 0) return null;
    total += plannedQuantity;
  }
  return total && Number.isSafeInteger(total) ? total : null;
}

/** Multiply the decimal coefficient before placing the separator to avoid float noise. */
export function materialRequirement(input: string, total: number | null): string {
  const value = input.trim().replace(',', '.');
  if (total == null || !Number.isSafeInteger(total) || total <= 0 || !/^(?:\d+\.?\d*|\.\d+)$/.test(value)
    || !(Number(value) > 0) || Number(value) > Number.MAX_SAFE_INTEGER) return '—';
  const [whole, fraction = ''] = value.split('.');
  const digits = String(BigInt(whole + fraction) * BigInt(total)).padStart(fraction.length + 1, '0');
  if (!fraction.length) return digits;
  const decimal = digits.slice(-fraction.length).replace(/0+$/, '');
  return digits.slice(0, -fraction.length) + (decimal ? `,${decimal}` : '');
}
export interface SizePlan { color?: string | null; size?: string | null; plannedQuantity?: number | null }
type SizeRate = { size: string; qtyPerPiece: string | number };

export function productionSizes(plans: readonly SizePlan[]): string[] {
  return [...new Set(plans.map(plan => plan.size?.trim().toUpperCase() || '').filter(Boolean))];
}

/** Multiple colours may use one size. Only explicitly selected sizes consume this line. */
export function sizedRequirement(rates: readonly SizeRate[], plans: readonly SizePlan[]): string {
  if (!rates.length || plans.some(p => !p.size?.trim())) return '—';
  const parts = rates.map(rate => {
    const matching = plans.filter(p => p.size?.trim().toUpperCase() === rate.size.trim().toUpperCase());
    return materialRequirement(String(rate.qtyPerPiece), totalMaterialPlan(matching));
  });
  if (parts.includes('—')) return '—';
  const scale = Math.max(...parts.map(part => part.split(',')[1]?.length ?? 0));
  const sum = parts.reduce((total, part) => {
    const [whole, decimal = ''] = part.split(',');
    return total + BigInt(whole + decimal.padEnd(scale, '0'));
  }, 0n);
  if (!scale) return String(sum);
  const digits = String(sum).padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return digits.slice(0, -scale) + (fraction ? `,${fraction}` : '');
}
