import test from 'node:test';
import assert from 'node:assert/strict';
import { costingNotice } from '../src/lib/costingNotice.ts';

test('Owner notice reflects only submitted costing, never another approval', () => {
  const rows = [{ kind: 'COSTING' }, { kind: 'PAYMENT' }, { kind: 'COSTING' }];
  assert.equal(costingNotice(rows), '2 costing menunggu persetujuan');
  assert.equal(costingNotice(rows.slice(1, 2)), '');
});
