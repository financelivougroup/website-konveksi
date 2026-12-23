import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

type AnyService = Record<string, (...args: unknown[]) => unknown>;
type ServiceResult<T> = { data: T | null; error: Error | null };
type Calls = { name: string; args: unknown }[];

/** Jalankan modul TS dengan stub transport; kembalikan ekspor + panggilan RPC/upload. */
function serviceHarness(file: string, stubs: Record<string, unknown>): { service: AnyService; calls: Calls } {
  const calls: Calls = [];
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  const source = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports, Error, Date, JSON, Object, Array, Promise, Intl, Number, String, Boolean,
    require(name: string) {
      if (name === 'zod') return { z };
      if (name in stubs) return stubs[name];
      throw new Error(`unexpected import ${name}`);
    },
  });
  return { service: exports, calls };
}

/** Ekspor modul bertipe longgar; hasilnya dipersempit di tiap pemanggil. */
async function invoke<T>(service: AnyService, name: string, ...args: unknown[]): Promise<T> {
  return await (service[name](...args) as Promise<T>);
}

const orderStubs = (reply: (name: string) => unknown = () => null) => ({
  '@/lib/supabase': {
    supabase: {
      rpc: async (name: string, args: unknown) => {
        orderStubs.calls.push({ name, args });
        return { data: reply(name), error: null };
      },
    },
  },
  '@/services/productPhotos': {
    productPhotoUrl: () => null,
    removeProductPhotoByPath: async () => ({ error: null }),
    uploadVariationPhoto: async () => ({ filePath: '', error: null }),
  },
});
orderStubs.calls = [] as Calls;

const PATH = 'accessory-photos/PO-1/MAT-1-1700000000000-label.jpg';

test('saveAccessoryPhotos sends exactly {orderId, photos} to the documented RPC', async () => {
  orderStubs.calls.length = 0;
  const { service } = serviceHarness('services/productionOrders.ts', orderStubs(() => ({
    orderId: 'PO-1', photos: { 'MAT-1': PATH },
  })));
  const result = await invoke<ServiceResult<unknown>>(service, 'saveAccessoryPhotos', {
    orderId: 'PO-1', photos: { 'MAT-1': PATH },
  });
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(orderStubs.calls)), [{
    name: 'production_accessory_photos_save',
    args: { p_input: { orderId: 'PO-1', photos: { 'MAT-1': PATH } } },
  }]);
  assert.deepEqual(Object.keys(orderStubs.calls[0].args as object), ['p_input']);
});

test('unsafe photo paths never reach the transport', async () => {
  for (const bad of ['../etc/passwd', '/absolute/path.jpg', 'accessory-photos//x.jpg', 'a\\b.jpg', '']) {
    orderStubs.calls.length = 0;
    const { service } = serviceHarness('services/productionOrders.ts', orderStubs());
    const result = await invoke<ServiceResult<unknown>>(service, 'saveAccessoryPhotos', {
      orderId: 'PO-1', photos: { 'MAT-1': bad },
    });
    assert.ok(result.error instanceof Error, `path ${JSON.stringify(bad)} must be rejected`);
    assert.equal(orderStubs.calls.length, 0);
  }
});

test('fetchAccessoryPhotos maps materialId -> path and treats null as empty', async () => {
  orderStubs.calls.length = 0;
  const withPhotos = serviceHarness('services/productionOrders.ts', orderStubs(() => ({
    orderId: 'PO-1', photos: { 'MAT-1': PATH },
  })));
  const loaded = await invoke<ServiceResult<unknown>>(withPhotos.service, 'fetchAccessoryPhotos', 'PO-1');
  assert.equal(loaded.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.data)), { orderId: 'PO-1', photos: { 'MAT-1': PATH } });
  assert.deepEqual(JSON.parse(JSON.stringify(orderStubs.calls)), [
    { name: 'production_accessory_photos_get', args: { p_order_id: 'PO-1' } },
  ]);

  orderStubs.calls.length = 0;
  const empty = serviceHarness('services/productionOrders.ts', orderStubs(() => null));
  const blank = await invoke<ServiceResult<unknown>>(empty.service, 'fetchAccessoryPhotos', 'PO-1');
  assert.deepEqual(JSON.parse(JSON.stringify(blank.data)), { orderId: 'PO-1', photos: {} });

  const wrongTarget = serviceHarness('services/productionOrders.ts', orderStubs(() => ({ orderId: 'PO-2', photos: {} })));
  const mismatch = await invoke<ServiceResult<unknown>>(wrongTarget.service, 'fetchAccessoryPhotos', 'PO-1');
  assert.ok(mismatch.error instanceof Error);
  assert.equal(mismatch.data, null);
});

test('uploadAccessoryPhoto writes to accessory-photos/<orderId>/<materialId>-<ts>-<name>', async () => {
  const uploads: { logicalBucket: string; path: string; file: unknown }[] = [];
  const { service } = serviceHarness('services/productPhotos.ts', {
    '@/lib/orderEntry': { productPhotoPath: () => '', variationPhotoPath: () => '' },
    '@/services/localProductionMedia': { localProductionMediaEnabled: () => false },
    '@/services/r2Storage': {
      publicUrlFor: () => null,
      removeFromR2: async () => ({ error: null }),
      uploadToR2: async (input: { logicalBucket: string; path: string; file: unknown }) => {
        uploads.push(input);
        return { error: null };
      },
    },
  });
  const file = { name: 'Foto Depan.JPG' };
  const result = await invoke<{ filePath: string; error: Error | null }>(
    service, 'uploadAccessoryPhoto', 'PO-1', 'MAT 1', file,
  );
  assert.equal(result.error, null);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].logicalBucket, 'product-photos');
  assert.match(uploads[0].path, /^accessory-photos\/PO-1\/MAT_1-\d{13,}-Foto_Depan\.JPG$/);
  assert.equal(uploads[0].path, result.filePath);
  assert.equal(uploads[0].file, file);
});

const card = read('components/Production/AccessoryBomCard.tsx');
const panel = read('components/Production/PreparationPanel.tsx');

test('accessory BOM shows only non-fabric lines', () => {
  assert.match(card, /return !\(line\.category \?\? ''\)\.toLowerCase\(\)\.includes\('fabric'\)/);
  assert.match(card, /lines\.filter\(isAccessoryLine\)/);
  assert.match(card, /rows\.map\(line =>/);
  assert.doesNotMatch(card, /lines\.map\(/);
});

test('accessory BOM matches the sheet columns and has no TTD/Convert Yard', () => {
  for (const header of ['Jenis aksesoris', 'Detail', 'Berlaku untuk', 'Qty / pcs', 'Total qty', 'Unit']) {
    assert.ok(card.includes(`>${header}<`), `header ${header} hilang`);
  }
  assert.match(card, /Semua variasi/);
  assert.doesNotMatch(card, /<TableHead[^>]*>[^<]*(?:Ttd|TTD)/i);
  assert.doesNotMatch(card, /<TableHead[^>]*>\s*Foto/i, 'kolom foto aksesoris sudah dihapus');
  assert.doesNotMatch(card, /<TableHead[^>]*>[^<]*Convert Yard/i);
  assert.match(card, /BOM_TABLE/);
});

test('total qty is qty/pcs x totalPcs and totalPcs null renders a dash', () => {
  assert.match(card, /const total = line\.sizeRates \|\| totalPcs == null \|\| line\.quantity == null \? null : line\.quantity \* totalPcs;/);
  assert.match(card, /sizedRequirement\(line\.sizeRates, plans\) : total == null \? '—' : formatQty\(total\)\}/);
  assert.equal(Number(0.3 * 152), 45.6);
});

test('accessory BOM has no photo column or upload controls', () => {
  assert.doesNotMatch(card, /<TableHead[^>]*>\s*Foto/i);
  assert.doesNotMatch(card, /uploadAccessoryPhoto/);
  assert.doesNotMatch(card, /saveAccessoryPhotos/);
  assert.doesNotMatch(card, /fetchAccessoryPhotos/);
  assert.doesNotMatch(card, /<SamplingMediaField/);
  assert.doesNotMatch(card, /Lihat foto/);
});

test('Prepare renders the accessory BOM last with orderId, lines, totalPcs and locked', () => {
  // Order hasil import tidak punya snapshot sampling; BOM tetap dirender kosong.
  assert.match(panel, /<AccessoryBomCard orderId=\{orderId\} lines=\{value\.snapshot\?\.lines \?\? \[\]\} totalPcs=\{totalPcs\} locked=\{locked\} onBusyChange=\{setAccessoryBusy\} plans=\{value\.plans\} \/>/);
  assert.ok(panel.indexOf('<MarkerOutput') < panel.indexOf('<AccessoryBomCard'));
  assert.doesNotMatch(panel, /aria-label="Bill of material"/);
});