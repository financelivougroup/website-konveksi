import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const ATTEMPT = '11111111-2222-4333-8444-555555555555';

const serverRow = {
  id: 7,
  client_id: 3,
  kode_produk: 'P001',
  product: 'Kemeja Linen',
  brand: 'Livou',
  category: 'Atasan',
  pic: null,
  photo_path: null,
  product_id: 'P001',
  status_product: 'Aktif',
  warning_stock: null,
  sampling_attempt_id: ATTEMPT,
  tanggal_approve: '2026-11-02',
  kode_tertunda: false,
  kode_tertunda_alasan: null,
};

const mappedRow = {
  id: 7,
  client_id: 3,
  kode_produk: 'P001',
  nama_produk: 'Kemeja Linen',
  kategori: 'Atasan',
  pic: null,
  foto_url: null,
  tanggal_approve: '2026-11-02',
  status: 'Aktif',
  kode_tertunda: false,
  kode_tertunda_alasan: null,
};

interface RpcCall { name: string; args: unknown }
type Result = { data: unknown; error: { code?: string; message?: string } | null };

function harness(reply: unknown = serverRow, error: unknown = null) {
  const calls: RpcCall[] = [];
  const exports: Record<string, (input: unknown) => Promise<Result>> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/clientProducts.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    Error,
    Set,
    require(name: string) {
      if (name === 'zod') return { z };
      if (name === '@/lib/supabase') {
        return {
          supabase: {
            from() { throw new Error('Direct table access forbidden'); },
            async rpc(rpcName: string, args: unknown) {
              calls.push({ name: rpcName, args });
              return { data: reply, error };
            },
          },
        };
      }
      throw new Error(name);
    },
  });
  return { service: exports, calls };
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('createFromSampling calls the approval path and maps the server row to the UI shape', async () => {
  const h = harness();
  const result = await h.service.createFromSampling(ATTEMPT);
  assert.equal(result.error, null);
  assert.deepEqual(plain(h.calls), [{
    name: 'master_product_create_from_sampling',
    args: { p_attempt_id: ATTEMPT },
  }]);
  assert.deepEqual(plain(result.data), mappedRow);
});

test('there is no manual create entry point', () => {
  const h = harness();
  assert.equal('create' in h.service, false);
});

test('createFromSampling rejects a malformed attempt id before transport', async () => {
  for (const invalid of ['', 'abc', '11111111-2222-4333-8444-55555555555', 7]) {
    const h = harness();
    const result = await h.service.createFromSampling(invalid as never);
    assert.equal(result.error?.code, 'INVALID_INPUT', JSON.stringify(invalid));
    assert.equal(h.calls.length, 0);
  }
});

test('createFromSampling rejects a row belonging to another attempt', async () => {
  const result = await harness({ ...serverRow, sampling_attempt_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })
    .service.createFromSampling(ATTEMPT);
  assert.equal(result.error?.code, 'INVALID_RPC_RESPONSE');
});

test('update sends only non-identity fields mapped to server columns: id, category, pic, photo_path', async () => {
  const h = harness();
  const input = { id: 7, kategori: ' Atasan ', pic: null, foto_url: null };
  assert.equal((await h.service.update(input)).error, null);
  assert.deepEqual(plain(h.calls), [{
    name: 'master_product_update',
    args: { p_input: { id: 7, category: 'Atasan', pic: null, photo_path: null } },
  }]);
  const sent = (h.calls[0].args as { p_input: object }).p_input;
  for (const identity of ['kode_produk', 'nama_produk', 'client_id', 'tanggal_approve', 'sampling_attempt_id', 'product_id']) {
    assert.equal(identity in sent, false, identity);
  }
});

test('update rejects identity edits (nama, client, kode, tanggal, attempt) before transport', async () => {
  const editable = { id: 7, kategori: null, pic: null, foto_url: null };
  for (const injected of [
    { ...editable, nama_produk: 'Nama lain' },
    { ...editable, client_id: 4 },
    { ...editable, kode_produk: 'P001' },
    { ...editable, tanggal_approve: '2026-11-02' },
    { ...editable, sampling_attempt_id: ATTEMPT },
    { ...editable, product_id: 'P001' },
    { ...editable, id: '7' },
    { ...editable, id: 0 },
  ]) {
    const h = harness();
    const result = await h.service.update(injected);
    assert.equal(result.error?.code, 'INVALID_INPUT', JSON.stringify(injected));
    assert.equal(h.calls.length, 0);
  }
});

test('update rejects a saved row that does not match the edited fields', async () => {
  for (const bad of [
    { ...serverRow, id: 8 },
    { ...serverRow, category: 'Bawahan' },
    { ...serverRow, pic: 'Budi' },
    { ...serverRow, photo_path: 'product-photos/x.jpg' },
  ]) {
    const result = await harness(bad).service.update({ id: 7, kategori: null, pic: null, foto_url: null });
    assert.equal(result.error?.code, 'INVALID_RPC_RESPONSE', JSON.stringify(bad));
  }
});

test('list sends p_client_id literally: null for all clients, id for one client', async () => {
  const all = harness([serverRow]);
  assert.equal((await all.service.list()).error, null);
  assert.deepEqual(plain(all.calls), [{ name: 'master_product_list', args: { p_client_id: null } }]);

  const one = harness([serverRow]);
  assert.equal((await one.service.list(3)).error, null);
  assert.deepEqual(plain(one.calls), [{ name: 'master_product_list', args: { p_client_id: 3 } }]);

  for (const invalid of [0, -1, 1.5, '3', NaN]) {
    const h = harness([serverRow]);
    assert.equal((await h.service.list(invalid as never)).error?.code, 'INVALID_INPUT');
    assert.equal(h.calls.length, 0);
  }
});

test('list carries the kode_tertunda flag and its reason through unchanged', async () => {
  const result = await harness([{ ...serverRow, kode_tertunda: true, kode_tertunda_alasan: 'LABEL_QR_TERBIT: ...' }])
    .service.list(3);
  assert.equal(result.error, null);
  const row = (result.data as { kode_tertunda?: boolean; kode_tertunda_alasan?: string | null }[])[0];
  assert.equal(row.kode_tertunda, true);
  assert.equal(row.kode_tertunda_alasan, 'LABEL_QR_TERBIT: ...');
});

test('list rejects rows that violate the read contract or the requested client filter', async () => {
  for (const bad of [
    [{ ...serverRow, kode_produk: 'P01' }],
    [{ ...serverRow, kode_produk: 'A001' }],
    [{ ...serverRow, tanggal_approve: '02/11/2026' }],
    [{ ...serverRow, kode_tertunda: 'true' }],
    [{ ...serverRow, status_product: 1 }],
    [{ ...serverRow, extra: true }],
    [{ ...serverRow, sampling_attempt_id: null }],
    [serverRow, serverRow],
    [serverRow, { ...serverRow, id: 8, kode_produk: 'P001' }],
    { products: [serverRow] },
  ]) {
    assert.equal((await harness(bad).service.list()).error?.code, 'INVALID_RPC_RESPONSE', JSON.stringify(bad));
  }
  assert.equal((await harness([{ ...serverRow, client_id: 4 }]).service.list(3)).error?.code, 'INVALID_RPC_RESPONSE');
});

test('a missing RPC (transport error) is surfaced, never converted to an empty success', async () => {
  const error = { code: 'PGRST202', message: 'Could not find the function public.master_product_list' };
  const h = harness(null, error);
  assert.equal((await h.service.list(3)).error, error);
  assert.equal(h.calls.length, 1);
});

test('listForOrderEntry keeps attempt id and Product ID for V2 identity linking', async () => {
  const h = harness([serverRow]);
  const result = await h.service.listForOrderEntry();
  assert.equal(result.error, null);
  assert.deepEqual(plain(h.calls), [{ name: 'master_product_list', args: { p_client_id: null } }]);
  assert.deepEqual(plain(result.data), [{
    id: 7,
    client_id: 3,
    kode_produk: 'P001',
    product_id: 'P001',
    nama_produk: 'Kemeja Linen',
    foto_url: null,
    sampling_attempt_id: ATTEMPT,
  }]);
});
