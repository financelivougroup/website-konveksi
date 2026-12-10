import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('there is no manual add-product flow', () => {
  const page = read('pages/RegisterProductPage.tsx');
  assert.doesNotMatch(page, /Tambah Produk/);
  assert.doesNotMatch(page, /master_product_create/);
  assert.match(page, /import \{ list, update \} from '@\/services\/clientProducts'/);
  assert.match(page, /Tidak ada penambahan produk manual\./);
});

test('identity fields are read-only; only kategori, PIC and foto are editable', () => {
  const page = read('pages/RegisterProductPage.tsx');
  for (const id of ['product-kode', 'product-nama', 'product-client']) {
    assert.match(page, new RegExp(`id="${id}"[\\s\\S]{0,200}readOnly`), id);
  }
  assert.match(page, /aria-readonly="true"/);
  assert.doesNotMatch(page, /type="date"/);
  assert.doesNotMatch(page, /id="product-client"[\s\S]{0,200}onValueChange/);
  assert.doesNotMatch(page, /id="product-nama"[\s\S]{0,200}onChange/);
  assert.match(page, /Tanggal Approve/);
  assert.match(page, /tidak dapat diinput manual di form produk/);
  assert.match(page, /NO_APPROVAL_LABEL/);
});

test('update payload never contains identity fields', () => {
  const page = read('pages/RegisterProductPage.tsx');
  const payload = page.match(/const payload = \{([\s\S]*?)\n\s{4}\};/);
  assert.ok(payload, 'update payload must be explicit');
  assert.match(payload[1], /id: target\.id/);
  assert.match(payload[1], /kategori:/);
  assert.match(payload[1], /pic:/);
  assert.match(payload[1], /foto_url:/);
  for (const identity of ['kode_produk', 'nama_produk', 'client_id', 'tanggal_approve']) {
    assert.doesNotMatch(payload[1], new RegExp(identity), identity);
  }
});

test('list is sorted by approval date and shows pending-code warning from the server flag', () => {
  const page = read('pages/RegisterProductPage.tsx');
  assert.match(page, /sortByApprovalDate\(/);
  assert.match(page, /row\.kode_tertunda/);
  assert.match(page, /Kode tertunda/);
  assert.match(page, /KODE_TERTUNDA_HINT/);
  assert.match(page, /<TableHead className="w-28">Status<\/TableHead>/);
});

test('photo upload stays disabled with an honest reason', () => {
  const page = read('pages/RegisterProductPage.tsx');
  assert.match(page, /title="Upload foto belum tersedia: Worker R2 belum aktif\."/);
  assert.match(page, /Dinonaktifkan — penyimpanan foto \(Worker R2\) belum aktif\./);
  assert.doesNotMatch(page, /uploadProductPhoto/);
  assert.doesNotMatch(page, /type="file"/);
});

test('edit actions are gated by role and re-checked on submit', () => {
  const page = read('pages/RegisterProductPage.tsx');
  assert.match(page, /import \{ canManageRegisterProduct, REGISTER_PRODUCT_EDIT_HINT \} from '@\/lib\/permissions'/);
  assert.match(page, /const canWrite = canManageRegisterProduct\(profile\.role\)/);
  assert.match(page, /if \(!canWrite \|\| busy\.current \|\| needsReload \|\| !target\) return;/);
  assert.match(page, /disabled=\{saving \|\| needsReload \|\| !canWrite\}/);
});

test('the view is registered for master-product and the nav lock is removed', () => {
  const app = read('App.tsx');
  assert.match(app, /import \{ RegisterProductPage \} from '@\/pages\/RegisterProductPage'/);
  assert.match(app, /currentView === 'master-product' && <RegisterProductPage \/>/);
  assert.match(app, /'register-material', 'master-product', 'pancake', 'kategori-biaya'/);

  const navigation = read('data/navigation.ts');
  assert.match(navigation, /\{ id: 'master-product', label: 'Register Product', icon: 'Shirt' \}/);
});
