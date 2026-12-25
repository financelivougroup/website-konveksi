import assert from 'node:assert/strict';
import test from 'node:test';
import { formatNumber, formatRatio } from '../src/lib/numberFormat.ts';

test('angka memakai titik ribuan dan teks dibiarkan apa adanya', () => {
  assert.equal(formatNumber(1150), '1.150');
  assert.equal(formatNumber('26400'), '26.400');
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(12.5), '12,5');
  for (const value of ['', null, undefined]) assert.equal(formatNumber(value), '');
  assert.equal(formatNumber('belum ada'), 'belum ada');
});

test('rasio menjadi persen, bukan 0,59%', () => {
  assert.equal(formatRatio(0.5904), '59,0%');
  assert.equal(formatRatio(1), '100,0%');
  assert.equal(formatRatio(0.5904, 0), '59%');
});
