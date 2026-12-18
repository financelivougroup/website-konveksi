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
