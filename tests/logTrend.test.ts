import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyTrend, trendHighlights } from '../src/lib/logTrend.ts';

test('tren menjumlahkan per tanggal, urut lama ke baru, dan melewati baris tanpa tanggal', () => {
  assert.deepEqual(dailyTrend([
    { tanggal: '2026-11-30', qty: 17 }, { tanggal: '2026-11-28', qty: 5 }, { tanggal: '', qty: 99 }, { tanggal: '2026-11-30', qty: 8 },
  ]), [{ tanggal: '2026-11-28', qty: 5 }, { tanggal: '2026-11-30', qty: 25 }]);
  assert.deepEqual(dailyTrend([]), []);
});

test('hanya hari tertinggi dan hari terakhir yang diberi angka', () => {
  const data = [10, 40, 5, 40, 12].map((qty, day) => ({ tanggal: `2026-11-0${day + 1}`, qty }));
  assert.deepEqual(trendHighlights(data), { peak: 3, last: 4, yearly: false });
  assert.deepEqual(trendHighlights(data.slice(0, 1)), { peak: 0, last: 0, yearly: false });
});

test('sumbu memakai bulan dan tahun hanya bila rentangnya lebih dari setahun', () => {
  const span = (from: string, to: string) => trendHighlights([{ tanggal: from, qty: 1 }, { tanggal: to, qty: 1 }]).yearly;
  assert.equal(span('2025-07-30', '2026-11-30'), true);
  assert.equal(span('2025-12-01', '2026-11-30'), false);
});
