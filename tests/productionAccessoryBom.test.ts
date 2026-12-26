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

test('Prepare shares the Request editor and keeps the stage lock and pending gate', () => {
  const editor = read('components/OrderEntry/MaterialSourcingEditor.tsx');
  assert.match(read('components/OrderEntry/OrderEntryDialog.tsx'), /<MaterialSourcingEditor title="Sumber material"/);
  assert.match(card, /<MaterialSourcingEditor title="BOM Prepare"/);
  assert.match(card, /!locked && bom\?\.editable === true/);
  assert.match(card, /onBusyChange\(!bom \|\| dirty \|\| saving\)/);
  assert.doesNotMatch(card, /isAccessoryLine|saveMaterialSourcing|fetchMaterialSourcing|uploadAccessoryPhoto/);
  assert.match(editor, /sizedRequirement\(rates, scope.plans\)/);
  assert.match(editor, /materialRequirement\(row.qtyPerPiece, materialPlan\)/);
  assert.match(panel, /<AccessoryBomCard orderId=\{orderId\} locked=\{locked\} onBusyChange=\{setAccessoryBusy\} plans=\{value.plans\} \/>/);
  assert.ok(panel.indexOf('<MarkerOutput') < panel.indexOf('<AccessoryBomCard'));
});

test('Prepare saves all materials separately and reloads the order without prices', async () => {
  const materials = [
    { materialId: 'Kain', variationColor: 'Black', category: 'FABRIC', unit: 'm', providedBy: 'CLIENT', qtyPerPiece: 1, unitPrice: null,
      shippedQty: 1, shippedUnit: 'roll', sizeRates: [{ size: 'S', qtyPerPiece: 1.25 }, { size: 'L', qtyPerPiece: 1.75 }] },
    { materialId: 'Kancing', category: 'KANCING', unit: 'pcs', providedBy: 'KONVEKSI', qtyPerPiece: 3, unitPrice: 500 },
  ];
  const rows = materials.map(line => Object.fromEntries(Object.entries(line).filter(([key]) => key !== 'unitPrice')));
  const value = { orderId: 'PO-1', rows, revision: 1, editable: true };
  orderStubs.calls.length = 0;
  const { service } = serviceHarness('services/prepareBom.ts', orderStubs(() => value));
  await service.savePrepareBom('PO-1', 0, materials);
  const reopened = await service.fetchPrepareBom('PO-1');
  assert.deepEqual(JSON.parse(JSON.stringify(reopened)), value);
  assert.deepEqual(JSON.parse(JSON.stringify(orderStubs.calls)), [
    { name: 'production_prepare_bom_save', args: { p_input: { orderId: 'PO-1', rows, revision: 0 } } },
    { name: 'production_prepare_bom_get', args: { p_order_id: 'PO-1' } },
  ]);
  await assert.rejects(service.fetchPrepareBom('PO-2') as Promise<unknown>, /diverifikasi/);
  await assert.rejects(service.savePrepareBom('PO-1', 0, [{ ...materials[0], providedBy: null }]) as Promise<unknown>, /Periksa/);
  await assert.rejects(service.savePrepareBom('PO-1', 0, []) as Promise<unknown>, /Periksa/);
  await assert.rejects(service.savePrepareBom('PO-1', 0, [{ ...materials[0], variationColor: ' ' }]) as Promise<unknown>, /Periksa/);
  assert.equal(orderStubs.calls.length, 3);
});
