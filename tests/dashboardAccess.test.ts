import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sidebarModules, visibleModules, entryForModule } from '../src/data/navigation.ts';
import { allowed, effectiveRules, routeView } from '../src/lib/dashboardAccess.ts';

const staff = { role: 'staff', rules: { sampling: 'none', 'qr-operator': 'none', 'receive-barang': 'none', 'laporan-target-jahit': 'none' } } as const;

test('owner remains unrestricted, management fails closed, defaults preserved', () => {
  for (const { items } of sidebarModules) for (const { id } of items) {
    assert.equal(allowed({ role: 'owner', rules: { [id]: 'none' } }, id), true);
    assert.equal(allowed({ role: 'finance', rules: {} }, id), id !== 'atur-akses');
  }
  assert.equal(allowed(staff, 'atur-akses'), false);
  assert.equal(allowed(staff, 'qr-prototype'), false);
  assert.equal(allowed({role:'inventory',rules:{'production-monitoring':'none'}}, 'sewing-entry'), false);
});

test('routes and nested report links resolve before mounting', () => {
  for (const path of ['/sampling','/laporan','/laporan/team','/laporan/orang/1','/qr-operator','/terima','/terima/','/atur-akses']) {
    assert.equal(allowed(staff, routeView(path, 'production-monitoring')), false, path);
  }
  assert.equal(routeView('/', 'contact'), 'contact');
});

test('legacy report links use only the Target Jahit permission and the retired module is not configurable', () => {
  const reports = sidebarModules.find(group => group.id === 'laporan')!;
  assert.equal(sidebarModules.flatMap(group => group.items).some(item => String(item.id) === 'laporan-kinerja-produksi'), false);
  assert.equal(entryForModule(reports, { qrOperatorEnabled: true }, 'laporan-kinerja-produksi'), 'laporan-target-jahit');
  for (const path of ['/laporan', '/laporan/', '/laporan/team', '/laporan/orang/7', '/laporan/pengaturan']) {
    const view = routeView(path, 'contact');
    assert.equal(view, 'laporan-target-jahit');
    assert.equal(allowed(staff, view), false);
    assert.equal(allowed({ role: 'staff', rules: { 'laporan-kinerja-produksi': 'none', 'laporan-target-jahit': 'view' } }, view), true);
  }
  assert.equal(routeView('/laporan-lain', 'contact'), 'contact');
});

test('custom role can only restrict its system role', () => {
  assert.deepEqual(effectiveRules({ sampling:'view', expense:'none' }, { contact:'none' }), { sampling:'view', expense:'none', contact:'none' });
  assert.deepEqual(effectiveRules({ sampling:'none' }, { sampling:'view' }), { sampling:'none' });
});
test('only owner sees management and hidden destinations cannot be restored by rail history', () => {
  const forUser = visibleModules(id => allowed(staff,id),true,false);
  const production = forUser.find(m => m.id === 'produksi')!;
  assert.equal(entryForModule(production, { qrOperatorEnabled:true }, 'sampling'), 'production-monitoring');
  assert.equal(forUser.flatMap(m => m.items).some(i => i.id === 'atur-akses'), false);
  const owner = visibleModules(() => true,true,false);
  assert.equal(owner.find(m => m.id === 'sistem')?.items[0].id,'atur-akses');
});

test('Gudang is fail-closed, including missing, full and unrecognized grants', () => {
  const access = { role:'staff', isGudang:true, rules:{ delivery:'edit', 'receive-barang':'view', expense:'full' } } as const;
  assert.equal(allowed(access, 'delivery'), true);
  assert.equal(allowed(access, 'receive-barang'), true);
  for (const id of ['expense','production-monitoring','atur-akses','unknown']) assert.equal(allowed(access,id), false);
  assert.equal(allowed({...access,rules:{}},'delivery'), false);
  assert.equal(allowed({...access,rules:{delivery:'full'}},'delivery'), false);
  assert.equal(allowed({...staff,title:'Gudang'},'delivery'), false);
});
