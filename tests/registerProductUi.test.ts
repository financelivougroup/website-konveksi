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

test('the register view lives in the Sampling register tab gated by master-product access', () => {
  const app = read('App.tsx');
  assert.match(app, /<SamplingPage canOpenRegister=\{allowed\(access, 'master-product'\)\} registerAccess=\{moduleLimit\(access, 'master-product'\)\}/);
  assert.match(app, /'register-material', 'master-product', 'pancake', 'kategori-biaya'/);

  const sampling = read('pages/SamplingPage.tsx');
  assert.match(sampling, /import \{ RegisterProductPage \} from '@\/pages\/RegisterProductPage'/);
  assert.match(sampling, /\{tab === 'register' && canOpenRegister \? <RegisterProductPage access=\{registerAccess\} tabs=\{tabs\} \/> : <>/);
  assert.match(sampling, /const tabs = canOpenRegister \? <Tabs/);

  const navigation = read('data/navigation.ts');
  assert.doesNotMatch(navigation, /\{ id: 'master-product'/, 'master-product bukan lagi menu terpisah');
});

test('Register Product keeps the tabs beside its search bar and drops its duplicate heading', () => {
  assert.match(page, /export function RegisterProductPage\(\{ access = 'full', tabs \}: \{ access\?: AccessLevel; tabs\?: ReactNode \}/);
  assert.match(page, /<div className="relative w-full max-w-\[280px\] min-w-0 flex-1">/);
  const searchEnd = page.indexOf('placeholder="Cari nama, brand, atau kode..."');
  const tabsRender = page.indexOf('{tabs}');
  assert.ok(searchEnd > 0 && tabsRender > searchEnd, 'tabs dirender setelah input search');
  assert.match(page, /canWrite && \(\s*<Button className="ml-auto rounded-full" onClick=\{\(\) => setCreating\(true\)\}>/);
  assert.doesNotMatch(page, /<h1/, 'tidak ada heading Register Produk kedua');
  assert.doesNotMatch(page, /<MobilePageTitle/, 'heading halaman ada di SamplingPage');
  assert.doesNotMatch(page, /Register Produk/, 'teks Register Produk tidak digandakan');
  assert.doesNotMatch(page, /ActivityLogButton/, 'ActivityLogButton tidak diduplikasi');
});
