import assert from 'node:assert/strict';
import test from 'node:test';
import { monthKey, formatMonthYearFromYm } from '../src/lib/monthYear.ts';

// DB live menyimpan bulan sebagai teks Inggris ('April 2026'..'November
// 2026'), bukan 'YYYY-MM'. monthKey adalah kanonisasi tunggalnya: semua
// format yang mungkin muncul harus jatuh ke kunci 'YYYY-MM' yang sama,
// supaya tidak perlu localeCompare mentah lagi di mana-mana.

test('semua format numerik menjadi YYYY-MM', () => {
  assert.equal(monthKey('2026-11'), '2026-11');
  assert.equal(monthKey('2026-11-30'), '2026-11');
  assert.equal(monthKey('2026-11-30T08:00:00Z'), '2026-11');
  assert.equal(monthKey('2026/11'), '2026-11');
  assert.equal(monthKey('2026/11/30'), '2026-11');
  assert.equal(monthKey('  2026-11  '), '2026-11');
  assert.equal(monthKey('2026-1'), '2026-01', 'bulan satu digit dipad');
});

test('teks bulan Inggris menjadi YYYY-MM', () => {
  assert.equal(monthKey('January 2026'), '2026-01');
  assert.equal(monthKey('April 2026'), '2026-04');
  assert.equal(monthKey('May 2026'), '2026-05');
  assert.equal(monthKey('June 2026'), '2026-06');
  assert.equal(monthKey('July 2026'), '2026-07');
  assert.equal(monthKey('August 2026'), '2026-08');
  assert.equal(monthKey('September 2026'), '2026-09');
  assert.equal(monthKey('October 2026'), '2026-10');
  assert.equal(monthKey('November 2026'), '2026-11');
  assert.equal(monthKey('December 2026'), '2026-12');
});

test('teks bulan Indonesia menjadi YYYY-MM', () => {
  assert.equal(monthKey('Januari 2026'), '2026-01');
  assert.equal(monthKey('Februari 2026'), '2026-02');
  assert.equal(monthKey('Maret 2026'), '2026-03');
  assert.equal(monthKey('April 2026'), '2026-04');
  assert.equal(monthKey('Mei 2026'), '2026-05');
  assert.equal(monthKey('Juni 2026'), '2026-06');
  assert.equal(monthKey('Juli 2026'), '2026-07');
  assert.equal(monthKey('Agustus 2026'), '2026-08');
  assert.equal(monthKey('September 2026'), '2026-09');
  assert.equal(monthKey('Oktober 2026'), '2026-10');
  assert.equal(monthKey('November 2026'), '2026-11');
  assert.equal(monthKey('Desember 2026'), '2026-12');
});

test('kapital dan spasi berlebih tidak berpengaruh', () => {
  assert.equal(monthKey('  NOVEMBER   2026  '), '2026-11');
  assert.equal(monthKey('november 2026'), '2026-11');
  assert.equal(monthKey('NoVeMbEr 2026'), '2026-11');
});

test('bentuk berhari dan terbalik juga dikenali', () => {
  assert.equal(monthKey('30 November 2026'), '2026-11');
  assert.equal(monthKey('November 30, 2026'), '2026-11');
  assert.equal(monthKey('November 30 2026'), '2026-11');
  assert.equal(monthKey('2026 November'), '2026-11');
});

test('nilai tak dikenal menghasilkan string kosong, bukan tebakan', () => {
  assert.equal(monthKey(''), '');
  assert.equal(monthKey('   '), '');
  assert.equal(monthKey(null), '');
  assert.equal(monthKey(undefined), '');
  assert.equal(monthKey(202611), '');
  assert.equal(monthKey('bukan-bulan'), '');
  assert.equal(monthKey('2026'), '');
  assert.equal(monthKey('09-2026'), '');
  assert.equal(monthKey('2026-00'), '', 'bulan 00 tidak valid');
  assert.equal(monthKey('2026-13'), '', 'bulan 13 tidak valid');
  assert.equal(monthKey('Smarch 2026'), '');
});

test('Date yang valid terbaca, Date yang invalid kosong', () => {
  assert.equal(monthKey(new Date(2026, 10, 15)), '2026-11');
  assert.equal(monthKey(new Date(Number.NaN)), '');
});

test('urutan kronologis lintas format: kunci mengalahkan abjad teks', () => {
  // localeCompare mentah menaruh 'April 2026' sebelum 'November 2026'
  // secara abjad; kunci kanonik menaruh November (11) setelah April (04).
  const keys = ['April 2026', '2026-11', 'November 2026', '2026/05', 'Mei 2026', '2026-01-15']
    .map(monthKey)
    .sort();
  assert.deepEqual(keys, ['2026-01', '2026-04', '2026-05', '2026-05', '2026-11', '2026-11']);

  assert.ok(monthKey('November 2026') > monthKey('April 2026'), 'November > April secara waktu');
  assert.ok(monthKey('2026-11') > monthKey('April 2026'), 'YYYY-MM juga > April');
  assert.equal(monthKey('November 2026'), monthKey('2026-11'), 'teks dan YYYY-MM adalah kunci yang sama');
});

// ===== formatMonthYearFromYm =====

test('formatMonthYearFromYm: YYYY-MM tetap jadi label Indonesia', () => {
  assert.equal(formatMonthYearFromYm('2026-11'), 'November 2026');
  assert.equal(formatMonthYearFromYm('2026-01'), 'Januari 2026');
});

test('formatMonthYearFromYm: teks Inggris menjadi label Indonesia kanonik, bukan mentah', () => {
  assert.equal(formatMonthYearFromYm('November 2026'), 'November 2026');
  assert.equal(formatMonthYearFromYm('May 2026'), 'Mei 2026', 'Mei (ID), bukan May mentah');
  assert.equal(formatMonthYearFromYm('October 2026'), 'Oktober 2026');
  assert.equal(formatMonthYearFromYm('  november   2026 '), 'November 2026');
});

test('formatMonthYearFromYm: teks Indonesia dan format lain juga kanonik', () => {
  assert.equal(formatMonthYearFromYm('Desember 2026'), 'Desember 2026');
  assert.equal(formatMonthYearFromYm('2026/11'), 'November 2026');
  assert.equal(formatMonthYearFromYm('2026-11-30'), 'November 2026');
});

test('formatMonthYearFromYm: tak dikenal menghasilkan kosong, bukan input mentah', () => {
  assert.equal(formatMonthYearFromYm(''), '');
  assert.equal(formatMonthYearFromYm('bukan-bulan'), '');
  assert.equal(formatMonthYearFromYm('2026-13'), '');
});
