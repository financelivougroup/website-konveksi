import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clientLabel,
  clientOptions,
  KODE_TERTUNDA_HINT,
  NO_APPROVAL_LABEL,
  parseClientId,
  sortByApprovalDate,
} from '../src/lib/registerProduct.ts';
import {
  canManageRegisterProduct,
  REGISTER_PRODUCT_EDITOR_ROLES,
} from '../src/lib/permissions.ts';

const clients = [
  { id: 3, namaClient: 'Cassca', kodeClient: '02-CSC' },
  { id: 4, namaClient: 'Livou', kodeClient: '01-LVU' },
];

const product = (id: number, kode: string, tanggal: string | null) => ({
  id,
  kode_produk: kode,
  tanggal_approve: tanggal,
});

test('products are ordered by sampling approval date, earliest first (P001 rule)', () => {
  const rows = [
    product(1, 'P003', '2026-11-20'),
    product(2, 'P001', '2026-11-02'),
    product(3, 'P002', '2026-11-10'),
  ];
  assert.deepEqual(sortByApprovalDate(rows).map(row => row.kode_produk), ['P001', 'P002', 'P003']);
  // Input array is not mutated.
  assert.deepEqual(rows.map(row => row.kode_produk), ['P003', 'P001', 'P002']);
});

test('products without approval date go last and never borrow a date', () => {
  const rows = [
    product(1, 'P004', null),
    product(2, 'P002', '2026-11-10'),
    product(3, 'P003', null),
  ];
  assert.deepEqual(sortByApprovalDate(rows).map(row => row.kode_produk), ['P002', 'P003', 'P004']);
  assert.equal(sortByApprovalDate(rows)[1].tanggal_approve, null);
});

test('tie-break uses numeric kode sequence, so P1000 follows P999', () => {
  const sameDay = '2026-11-02';
  const rows = [product(1, 'P1000', sameDay), product(2, 'P999', sameDay), product(3, 'P002', sameDay)];
  assert.deepEqual(sortByApprovalDate(rows).map(row => row.kode_produk), ['P002', 'P999', 'P1000']);
});

test('client mapping converts id to the select string and keeps the client code visible', () => {
  assert.deepEqual(clientOptions(clients), [
    { value: '3', label: 'Cassca · 02-CSC' },
    { value: '4', label: 'Livou · 01-LVU' },
  ]);
  assert.equal(clientLabel(3, clients), 'Cassca');
  assert.equal(clientLabel(99, clients), null);
});

test('client id parsing rejects anything that is not a positive safe integer string', () => {
  assert.equal(parseClientId('3'), 3);
  assert.equal(parseClientId('9007199254740991'), 9007199254740991);
  for (const invalid of ['', '0', '03', '-3', '3.5', '3 ', 'abc', '9007199254740992']) {
    assert.equal(parseClientId(invalid), null, invalid);
  }
});

test('only owner and inventory may edit registered products', () => {
  assert.deepEqual([...REGISTER_PRODUCT_EDITOR_ROLES], ['owner', 'inventory']);
  for (const role of ['owner', 'inventory'] as const) assert.equal(canManageRegisterProduct(role), true);
  for (const role of ['staff', 'supervisor', 'finance', null, undefined] as const) assert.equal(canManageRegisterProduct(role), false);
});

test('pending-code hint explains why the number cannot move, without inventing a date', () => {
  assert.match(KODE_TERTUNDA_HINT, /tidak bisa digeser/);
  // Server punya dua alasan: LABEL_QR_TERBIT dan KODE_PRODUKSI_TERBIT.
  assert.match(KODE_TERTUNDA_HINT, /label\/QR/);
  assert.match(KODE_TERTUNDA_HINT, /kode produksi/);
  assert.doesNotMatch(KODE_TERTUNDA_HINT, /\d{2}\/\d{2}\/\d{4}/);
});

test('missing approval has an explicit, non-date label', () => {
  assert.equal(NO_APPROVAL_LABEL, 'Belum ada sampling approved');
  assert.doesNotMatch(NO_APPROVAL_LABEL, /\d/);
});
