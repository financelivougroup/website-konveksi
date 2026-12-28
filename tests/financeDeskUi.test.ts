import assert from 'node:assert/strict';
import { test } from 'node:test';
import { friendlyError } from '../src/lib/friendlyError.ts';
import { moduleLimit, allowed, routeView, type Access } from '../src/lib/dashboardAccess.ts';
import { activityScope } from '../src/lib/pageActivity.ts';
import { visibleModules, moduleForView } from '../src/data/navigation.ts';

test('galat kunci rekonsiliasi tetap jelas di form, konfirmasi hapus, dan notifikasi pembayaran', () => {
  const message = 'Transaksi ini sudah direkonsiliasi. Lepas pasangannya dulu di Rekonsiliasi.';
  for (const error of [
    { code: 'P0001', message: 'RECONCILED_LOCKED' }, new Error('RECONCILED_LOCKED'),
    'Gagal update payment #1: RECONCILED_LOCKED', 'RECONCILED_LOCKED Muat ulang pratinjau dan konfirmasi kembali.',
  ]) assert.equal(friendlyError(error), message);
  assert.equal(friendlyError('NOT_RECONCILED_LOCKED'), 'NOT_RECONCILED_LOCKED');
  assert.equal(friendlyError('Cek pembayaran.'), 'Cek pembayaran.');
});

const scopes = {
  'kas-kecil': ['cash_month_balances', 'cash_topups'],
  'mutasi-bank': ['bank_mutation_imports'],
  rekonsiliasi: ['bank_mutation_matches'],
};
for (const [id, entities] of Object.entries(scopes)) {
  test(`${id}: izin menu, halaman, dan log Keuangan`, () => {
    assert.equal(moduleForView(id), 'keuangan');
    for (const path of [`/${id}`, `/${id}/`]) {
      assert.equal(routeView(path, 'production-monitoring'), id);
      assert.equal(allowed({ role: 'staff', rules: { [id]: 'full' } }, routeView(path, 'production-monitoring')), false);
    }
    assert.equal(routeView(`/${id}-lain`, 'contact'), 'contact');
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