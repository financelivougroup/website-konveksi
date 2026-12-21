import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blankGelarRow,
  gelarDraftMetrics,
  gelarDraftTotalPcsPerGelar,
  gelarMetresPerPiece,
  gelarNumber,
  gelarRowMetresPerPiece,
  gelarRowTotal,
  gelarTotalPcsPerGelar,
  gelarTotals,
} from '../src/lib/markerGelar.ts';

test('total panjang = panjang × jumlah, dibulatkan 2 desimal', () => {
  assert.equal(gelarRowTotal({ panjangPerGelar: 2.78, jumlahGelar: 20 }), 55.6);
  assert.equal(gelarRowTotal({ panjangPerGelar: 2.78, jumlahGelar: 38 }), 105.64);
  assert.equal(gelarRowTotal({ panjangPerGelar: 1.005, jumlahGelar: 1 }), 1.01);
});

test('baris belum lengkap tidak menambah footer', () => {
  assert.equal(gelarRowTotal({ panjangPerGelar: null, jumlahGelar: 20 }), null);
  assert.equal(gelarRowTotal({ panjangPerGelar: 2.78, jumlahGelar: null }), null);
  assert.equal(gelarRowTotal({ panjangPerGelar: 0, jumlahGelar: 20 }), null);
  assert.equal(gelarRowTotal({ panjangPerGelar: 2.78, jumlahGelar: -1 }), null);
  assert.deepEqual(gelarTotals([
    { panjangPerGelar: 2.78, jumlahGelar: 20 },
    { panjangPerGelar: 2.78, jumlahGelar: null },
    { panjangPerGelar: 2.78, jumlahGelar: 38 },
    { panjangPerGelar: 2.78, jumlahGelar: 40 },
    { panjangPerGelar: 2.78, jumlahGelar: 36 },
  ]), { lembar: 134, meter: 372.52 });
});

test('tanpa baris lengkap footer nol, bukan NaN', () => {
  assert.deepEqual(gelarTotals([]), { lembar: 0, meter: 0 });
  assert.deepEqual(gelarTotals([{ panjangPerGelar: 2.78, jumlahGelar: null }]), { lembar: 0, meter: 0 });
});

test('konsumsi kain per pcs = total panjang gelar ÷ total pcs', () => {
  const rows = [{ panjangPerGelar: 2.78, jumlahGelar: 20 }, { panjangPerGelar: 2.78, jumlahGelar: 38 }];
  assert.equal(gelarMetresPerPiece(rows, 98), 161.24 / 98);
  // Total pcs tidak diketahui / nol: tidak ada angka konsumsi.
  assert.equal(gelarMetresPerPiece(rows, null), null);
  assert.equal(gelarMetresPerPiece(rows, 0), null);
  assert.equal(gelarMetresPerPiece([], 98), null);
});

test('input teks: kosong jadi null, angka valid jadi number', () => {
  assert.equal(gelarNumber(''), null);
  assert.equal(gelarNumber('  '), null);
  assert.equal(gelarNumber('abc'), null);
  assert.equal(gelarNumber('2.78'), 2.78);
  assert.equal(gelarNumber('0'), 0);
});

test('blank row is an own, unsaved marker without legacy sisaKain', () => {
  const row = blankGelarRow('Black');
  assert.equal(row.color, 'Black');
  assert.equal(row.markerId, null);
  assert.equal(row.isOwner, true);
  assert.equal(row.pcsPerGelar, '');
  assert.deepEqual(row.sharedWith, []);
  assert.deepEqual(row.members, []);
  assert.equal('sisaKain' in row, false);
});

test('total pcs per gelar = pcs order ini + semua order bersama', () => {
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: 3, sharedWith: [] }), 3);
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: 3, sharedWith: [{ pcsPerGelar: 1.5 }, { pcsPerGelar: 2 }] }), 6.5);
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: null, sharedWith: [] }), null);
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: 0, sharedWith: [] }), null);
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: 3, sharedWith: [{ pcsPerGelar: null }] }), null);
  assert.equal(gelarTotalPcsPerGelar({ pcsPerGelar: 3, sharedWith: [{ pcsPerGelar: 0 }] }), null);
});

test('m/pcs per baris = panjang 1 gelar ÷ total pcs/gelar, 6 desimal', () => {
  assert.equal(gelarRowMetresPerPiece(2.78, 4), 0.695);
  assert.equal(gelarRowMetresPerPiece(2.78, 3), 0.926667);
  assert.equal(gelarRowMetresPerPiece(2.78, 0), null);
  assert.equal(gelarRowMetresPerPiece(2.78, null), null);
  assert.equal(gelarRowMetresPerPiece(0, 4), null);
});

test('draft metrics read text inputs and shared rows', () => {
  const row = {
    panjangPerGelar: '2.78',
    pcsPerGelar: '3',
    sharedWith: [{ orderId: 'PO-2', pcsPerGelar: '1' }],
  };
  assert.equal(gelarDraftTotalPcsPerGelar(row), 4);
  assert.deepEqual(gelarDraftMetrics(row), { totalPcsPerGelar: 4, metresPerPiece: 0.695 });
  assert.equal(gelarDraftTotalPcsPerGelar({ pcsPerGelar: '', sharedWith: [] }), null);
});
