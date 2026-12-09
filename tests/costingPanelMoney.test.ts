import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/Production/CostingPanel.tsx', import.meta.url), 'utf8');

test('input rupiah membaca titik sebagai pemisah ribuan, bukan desimal', () => {
  assert.match(source, /type="text"/, 'input bukan type=number yang memaksa desimal');
  assert.match(source, /inputMode="numeric"/);
  const onChange = /onChange=\{\(event\) => \{[\s\S]*?\}\}/.exec(source)?.[0] ?? '';
  assert.match(onChange, /replace\(\/\[\^\\d\]\/g, ''\)/, 'hanya digit yang dipakai');
  assert.doesNotMatch(onChange, /Number\(event\.target\.value\)/, 'tidak lagi mengubah "26.667" jadi 26,667');
  assert.match(source, /Math\.min\(2147483647, Number\(digits\)\)/, 'dibatasi int4 seperti server');
});

test('nilai dikirim sebagai bilangan bulat', () => {
  const service = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
  assert.match(service, /value: Math\.round\(component\.value as number\)/);
});

test('error server diterjemahkan, bukan ditampilkan mentah', () => {
  const helper = readFileSync(new URL('../src/lib/costingErrors.ts', import.meta.url), 'utf8');
  assert.match(helper, /INVALID_INPUT: component value/);
  assert.match(helper, /harus angka bulat tanpa desimal/);
  assert.match(helper, /permission denied/);
  assert.doesNotMatch(source, /setSaveError\(result\.error\.message\)/, 'pesan mentah tidak dipakai lagi');
});
