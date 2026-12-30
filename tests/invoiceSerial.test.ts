import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareInvoiceSerial } from '../src/lib/invoiceCode.ts';
test('Global serial wins over client, creation date and prefix, unknown entries last', () => {
  const codes = ['INV/MP/Z/2507/002', '', 'INV/MP/A/2507/004', 'INV/SP/A/010125/1000', 'INV/MP/Z/011226/999'];
  assert.deepEqual(codes.map(invoiceCode => ({ invoiceCode })).sort(compareInvoiceSerial).map(r => r.invoiceCode), [codes[3], codes[4], codes[2], codes[0], codes[1]]);
});
