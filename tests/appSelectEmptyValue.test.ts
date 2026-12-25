import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/AppSelect.tsx', import.meta.url), 'utf8');

test('pilihan kosong dikirim sebagai string kosong supaya dropdown kembali ke placeholder', () => {
  assert.match(source, /const selectValue = currentValue === EMPTY_VALUE \? '' : currentValue;/);
  assert.equal(source.match(/value=\{selectValue\}/g)?.length, 2, 'mode bare dan mode biasa memakai nilai yang sama');
});
