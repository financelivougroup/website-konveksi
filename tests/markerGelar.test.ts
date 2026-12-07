import assert from 'node:assert/strict';
import test from 'node:test';
import { gelarMetresPerPiece, gelarNumber, gelarRowTotal, gelarTotals } from '../src/lib/markerGelar.ts';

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
