// Legacy SJ counters reset monthly; legacy IN revisions belong to a single order.
export function warehouseSerial(prefix: 'SJ' | 'IN', number?: string | null): bigint | null {
  const pattern = prefix === 'SJ'
    ? /^SJ\/[^/\s]+\/(?:\d{2}(?:0[1-9]|1[0-2])|\d{6})\/(\d{3,})$/
    : /^IN\/[^/\s]+\/\d{6}\/(\d{3,})$/;
  const match = pattern.exec(number ?? '');
  return match ? BigInt(match[1]) : null;
}

// Keep legacy rows after globally numbered documents, stable within each receipt.
export function compareWarehouseNumbers(prefix: 'SJ' | 'IN', a?: string | null, b?: string | null) {
  const left = warehouseSerial(prefix, a) ?? -1n;
  const right = warehouseSerial(prefix, b) ?? -1n;
  return left === right ? 0 : left > right ? -1 : 1;
}
