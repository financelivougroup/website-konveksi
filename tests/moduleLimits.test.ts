import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moduleLimit, effectiveRules, type AccessLevel } from '../src/lib/dashboardAccess.ts';
const levels: AccessLevel[] = ['none', 'view', 'edit', 'full'];
test('a custom restriction cannot override its parent with broader access', () => {
  for (const system of levels) for (const custom of levels) {
    const rules = effectiveRules({sampling: system}, {sampling: custom});
    assert.equal(rules.sampling, levels[Math.min(levels.indexOf(system),levels.indexOf(custom))]);
  }
});
test('production entries and QR views inherit the same limit, owner never locks out', () => {
  const rules = {'production-monitoring':'view', 'qr-operator':'edit', 'atur-akses':'full'} as const;
  for (const view of ['sewing-entry','order-entry','finishing-entry','kancing-entry']) {
    assert.equal(moduleLimit({role:'inventory',rules},view),'view');
  }
  assert.equal(moduleLimit({role:'finance',rules},'qr-prototype'),'edit');
  assert.equal(moduleLimit({role:'staff',rules},'atur-akses'),'none');
  assert.equal(moduleLimit({role:'owner',rules:{'atur-akses':'none'}},'atur-akses'),'full');
});
