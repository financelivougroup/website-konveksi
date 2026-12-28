import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moduleLimit, allowed, type Access } from '../src/lib/dashboardAccess.ts';
import { activityScope } from '../src/lib/pageActivity.ts';
import { visibleModules, moduleForView } from '../src/data/navigation.ts';

const scopes = {
  'kas-kecil': ['cash_month_balances', 'cash_topups'],
  'mutasi-bank': ['bank_mutation_imports'],
  rekonsiliasi: ['bank_mutation_matches'],
};
for (const [id, entities] of Object.entries(scopes)) {
  test(`${id}: izin menu, halaman, dan log Keuangan`, () => {
    assert.equal(moduleForView(id), 'keuangan');
    for (const role of ['owner', 'finance', 'inventory', 'supervisor'] as const) {
      for (const level of ['none', 'view', 'edit', 'full'] as const) {
        const access: Access = { role, rules: { [id]: level } };
        const expected = role === 'owner' ? 'full' : role === 'finance' ? level : 'none';
        assert.equal(moduleLimit(access, id), expected);
        const visible = visibleModules(key => allowed(access, key), false, false);
        assert.equal(visible.some(group => group.items.some(item => item.id === id)), expected !== 'none');
      }
      assert.deepEqual(activityScope(id, role)?.entities, ['owner', 'finance'].includes(role) ? entities : undefined);
    }
  });
}