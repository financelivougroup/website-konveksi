import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { draftRows, newReceiveRow, receiptLines } from '../src/lib/materialReceiptDraft.ts';

const sourcing = [
  { materialId: 'FABRIC-1', category: 'fabric', unit: 'm', qtyPerPiece: 1.5, providedBy: 'CLIENT', unitPrice: null },
  { materialId: 'BUTTON-1', category: 'accessories', unit: 'pcs', qtyPerPiece: 4, providedBy: 'KONVEKSI', unitPrice: 500 },
] as const;

test('Receive only offers material the client provides', () => {
  const rows = draftRows(sourcing as never, null, 100);
  assert.deepEqual(rows.map(row => row.material), ['FABRIC-1']);
});

test('qty prefill is qtyPerPiece × total planned qty and stays editable text', () => {
  const rows = draftRows(sourcing as never, null, 100);
  assert.equal(rows[0].qty, '150');
  assert.equal(rows[0].unit, 'm');
  assert.equal(rows[0].manual, false);
  // Plans incomplete → no invented quantity.
  assert.equal(draftRows(sourcing as never, null, null)[0].qty, '');
});

test('a saved receipt overrides the estimate instead of being recalculated', () => {
  const rows = draftRows(sourcing as never, {
    orderId: 'order-1', lines: [{ material: 'FABRIC-1', qty: 142, unit: 'm' }],
    photoPath: 'order/receipt.jpg', updatedBy: 'Owner', updatedAt: '2026-11-23T00:00:00Z',
  }, 100);
  assert.equal(rows[0].qty, '142');
  assert.equal(rows[0].unit, 'm');
});

test('payload sends only filled positive rows with the exact material, qty and unit', () => {
  const rows = [
    newReceiveRow({ material: 'FABRIC-1', unit: 'm', qty: '142' }),
    newReceiveRow({ material: 'FABRIC-2', unit: 'm', qty: '' }),
    newReceiveRow(),
  ];
  assert.deepEqual(receiptLines(rows), { lines: [{ material: 'FABRIC-1', qty: 142, unit: 'm' }], error: null });
});

test('an edited or manual row is validated instead of silently dropped', () => {
  assert.match(receiptLines([newReceiveRow({ material: 'FABRIC-1', unit: 'm', qty: '0' })]).error ?? '', /lebih dari 0/);
  assert.match(receiptLines([newReceiveRow({ material: '', unit: 'm', qty: '5' })]).error ?? '', /Material baris 1/);
  assert.match(receiptLines([newReceiveRow({ material: 'FABRIC-1', unit: '', qty: '5' })]).error ?? '', /Satuan baris 1/);
});

test('the panel is read-only outside Receive and saves through the receipt service', () => {
  const panel = readFileSync(new URL('../src/components/Production/ReceivePanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /const readOnly = stage !== 'RECEIVE'/);
  assert.match(panel, /saveMaterialReceipt\(\{ orderId, lines: parsed\.lines, photoPath, picId, date: receivedDate \}\)/);
  assert.match(panel, /uploadProductPhoto\(\{ orderId, file \}\)/);
  assert.match(panel, /<TableHead>Material<\/TableHead>/);
  assert.match(panel, /Qty diterima/);
  assert.match(panel, /Satuan/);
  // Daftar material berasal dari Request: tidak ada tambah/hapus baris di sini.
  assert.doesNotMatch(panel, /Tambah material lain/);
  assert.match(panel, /Buka Receive Barang/);
  // Penerima dan tanggal dicatat di step ini.
  assert.match(panel, /PIC Penerima/);
  assert.match(panel, /Tanggal Diterima/);
  // Stored proof path/thumbnail is shown, not re-uploaded on load.
  assert.match(panel, /savedPhotoUrl/);
});
