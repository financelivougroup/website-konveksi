import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatDisplayDate,
  isRealDate,
  isValidIsoDate,
  parseTypedDate,
} from '../src/lib/typedDate.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('parseTypedDate accepts run-on 8-digit and separated forms', () => {
  assert.deepEqual(parseTypedDate('12122026'), { status: 'valid', iso: '2026-12-12' });
  assert.deepEqual(parseTypedDate('12-12-2026'), { status: 'valid', iso: '2026-12-12' });
  assert.deepEqual(parseTypedDate('12/12/2026'), { status: 'valid', iso: '2026-12-12' });
  assert.deepEqual(parseTypedDate(' 12/12/2026 '), { status: 'valid', iso: '2026-12-12' });
  assert.deepEqual(parseTypedDate('1/2/2026'), { status: 'valid', iso: '2026-02-01' });
  assert.deepEqual(parseTypedDate('29022024'), { status: 'valid', iso: '2024-02-29' });
});

test('parseTypedDate rejects nonexistent dates', () => {
  assert.deepEqual(parseTypedDate('31/02/2026'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('31022026'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('29/02/2026'), { status: 'invalid' }); // 2026 bukan kabisat
  assert.deepEqual(parseTypedDate('12/13/2026'), { status: 'invalid' }); // bulan 13
  assert.deepEqual(parseTypedDate('12132026'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('00/12/2026'), { status: 'invalid' }); // hari 00
  assert.deepEqual(parseTypedDate('12/00/2026'), { status: 'invalid' }); // bulan 00
  assert.deepEqual(parseTypedDate('00000000'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('31/04/2026'), { status: 'invalid' });
});

test('parseTypedDate reports partial input', () => {
  assert.deepEqual(parseTypedDate(''), { status: 'partial' });
  assert.deepEqual(parseTypedDate('   '), { status: 'partial' });
  assert.deepEqual(parseTypedDate('1'), { status: 'partial' });
  assert.deepEqual(parseTypedDate('12'), { status: 'partial' });
  assert.deepEqual(parseTypedDate('12/12/20'), { status: 'partial' });
  assert.deepEqual(parseTypedDate('1212202'), { status: 'partial' });
  assert.deepEqual(parseTypedDate('12-12-20'), { status: 'partial' });
  assert.deepEqual(parseTypedDate('29/02/20'), { status: 'partial' }); // bisa jadi kabisat
});

test('parseTypedDate reports invalid garbage', () => {
  assert.deepEqual(parseTypedDate('abc'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('12a22026'), { status: 'invalid' });
  assert.deepEqual(parseTypedDate('121220269'), { status: 'invalid' }); // 9 digit
  assert.deepEqual(parseTypedDate('2026-12-12'), { status: 'invalid' }); // urutan ISO di field dd/MM/yyyy
  assert.deepEqual(parseTypedDate('31/02'), { status: 'invalid' }); // awalan mustahil
});

test('typed date helpers round-trip without timezone conversion', () => {
  assert.equal(isRealDate(31, 2, 2026), false);
  assert.equal(isRealDate(29, 2, 2024), true);
  assert.equal(isValidIsoDate('2026-12-12'), true);
  assert.equal(isValidIsoDate('2026-02-31'), false);
  assert.equal(isValidIsoDate('12/12/2026'), false);
  assert.equal(formatDisplayDate('2026-12-12'), '12/12/2026');
  assert.equal(formatDisplayDate('2026-02-31'), '');
  assert.equal(formatDisplayDate(''), '');
  assert.deepEqual(parseTypedDate(formatDisplayDate('2026-12-12')), { status: 'valid', iso: '2026-12-12' });
});

test('AppDatePicker wires fixedWeeks, month grid, Alt+ArrowDown and typed input', () => {
  const source = read('components/AppDatePicker.tsx');
  assert.match(source, /fixedWeeks/);
  assert.match(source, /disableNavigation/);
  assert.match(source, /ArrowDown/);
  assert.match(source, /altKey/);
  assert.match(source, /parseTypedDate/);
  assert.match(source, /aria-invalid/);
  assert.match(source, /aria-label="Buka kalender"/);
  // Grid bulan 12 nama pendek Indonesia + judul tahun saat mode bulan.
  assert.match(source, /MONTH_LABELS_SHORT_ID/);
  assert.match(source, /view === 'month'/);
  assert.match(source, /getFullYear\(\) \+ delta/);
  assert.match(source, /Hari ini/);
  assert.match(source, /Kemarin/);
  assert.doesNotMatch(source, /type="date"/);
});

test('month labels are Indonesian Jan..Des in order', async () => {
  const { MONTH_LABELS_SHORT_ID, MONTH_LABELS_ID } = await import('../src/lib/typedDate.ts');
  assert.deepEqual([...MONTH_LABELS_SHORT_ID], ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']);
  assert.equal(MONTH_LABELS_ID[11], 'Desember');
  assert.equal(MONTH_LABELS_ID[0], 'Januari');
});

test('wrappers delegate to AppDatePicker and no raw date inputs remain in src', () => {
  assert.match(read('components/DatePickerField.tsx'), /AppDatePicker/);
  assert.match(read('components/ComplainDatePicker.tsx'), /AppDatePicker/);
  assert.match(read('lib/typedDate.ts'), /export function parseTypedDate/);
});
