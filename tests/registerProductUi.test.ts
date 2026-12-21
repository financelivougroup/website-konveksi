import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const page = read('pages/RegisterProductPage.tsx');
const editor = read('components/RegisterProduct/ProductViewer.tsx');
const service = read('services/designRegister.ts');

test('manual designs never assign product numbers or editable identity', () => {
  assert.doesNotMatch(page + editor, /Tambah Produk|Add new|CLIENT \/ BRAND|type="date"/i);
  assert.match(page, /<CreateDesign/);
  assert.match(service, /design_register_create/);
  assert.match(service, /design_register_list/);
  assert.match(editor, /row.kodeProduk \?\? ''/);
  assert.match(editor, /disabled=\{pending \|\| !canDraw\}/);
  for (const field of ['product', 'brand', 'kodeProduk', 'sampleCode', 'createdAt']) {
    assert.ok(editor.includes(`row.${field}`));
  }
  assert.match(editor, /<Input[^>]+readOnly/);
  assert.deepEqual(service.match(/p_\w+(?=:)/g)?.slice(-4), [
    'p_product_id',
    'p_revision',
    'p_pic',
    'p_media',
  ]);
});

test('photo edits are staged, revision guarded and role gated', () => {
  assert.match(page, /canManageRegisterProduct\(profile.role\)/);
  assert.match(editor, /if \(!canWrite \|\| busy.current/);
  assert.match(editor, /type="file"[^>]*multiple/);
  assert.match(editor, /onClick=\{save\}/);
  assert.match(service, /STALE_REVISION/);
});

test('the view is registered for master-product and the nav lock is removed', () => {
  const app = read('App.tsx');
  assert.match(app, /import \{ RegisterProductPage \} from '@\/pages\/RegisterProductPage'/);
  assert.match(app, /currentView === 'master-product' && <RegisterProductPage\b[^>]*\/>/);
  assert.match(app, /'register-material', 'master-product', 'pancake', 'kategori-biaya'/);

  const navigation = read('data/navigation.ts');
  assert.match(navigation, /\{ id: 'master-product', label: 'Register Product', icon: 'Shirt' \}/);
});
