import assert from 'node:assert/strict';
import test from 'node:test';

import { brandTone } from '../src/lib/brandTone.ts';

test('brand Cassca memakai tone ungu, Livou biru', () => {
  assert.equal(brandTone('Cassca'), 'purple');
  assert.equal(brandTone('CASSCA'), 'purple');
  assert.equal(brandTone(' livou '), 'blue');
});

test('brand tak dikenal atau kosong jatuh ke tone netral', () => {
  assert.equal(brandTone('Lain'), 'neutral');
  assert.equal(brandTone(''), 'neutral');
  assert.equal(brandTone(null), 'neutral');
  assert.equal(brandTone(undefined), 'neutral');
});
