import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import * as model from '../src/components/TailorDesign/model.ts';

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;

function jpegOf(decodedBytes: number): string {
  const padding = (3 - (decodedBytes % 3)) % 3;
  const length = Math.ceil(decodedBytes / 3) * 4;
  return `data:image/jpeg;base64,${'A'.repeat(length - padding)}${'='.repeat(padding)}`;
}

const design = {
  key: 'd1',
  product: 'Mii Pants',
  brand: 'Cassca',
  photo: `${uuid(1)}/${uuid(2)}/${uuid(3)}.jpg`,
  version: 2,
  orders: ['PO/CSC/2612/B01'],
};

const record = {
  id: uuid(10),
  tailorId: 1,
  tailor: 'Asni',
  designKey: 'd1',
  product: 'Mii Pants',
  brand: 'Cassca',
  version: 2,
  testDate: '2026-12-23',
  qty: 3,
  note: 'rapi',
  status: 'pending',
  feedback: '',
  reviewer: null,
  reviewedAt: null,
  photoCount: 2,
};

function bundle(overrides: Record<string, unknown> = {}) {
  return {
    canReview: true,
    tailors: [{ id: 1, name: 'Asni' }],
    designs: [design],
    records: [record],
    ...overrides,
  };
}

const ok = (data: unknown) => ({ data, error: null });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function harness(responses: ({ data: unknown; error: unknown } | Error)[]) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (...args: never[]) => Promise<unknown>> = {};
  const source = readFileSync(new URL('../src/services/tailorDesign.ts', import.meta.url), 'utf8');
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      Error,
      Date,
      require: (name: string) => {
        if (name === '@/lib/supabase') {
          return {
            supabase: {
              rpc: async (name: string, args: unknown) => {
                calls.push({ name, args });
                assert.ok(responses.length, `unexpected RPC ${name}`);
                const response = responses.shift();
                if (response instanceof Error) throw response;
                return response;
              },
            },
          };
        }
        if (name === 'zod') return { z };
        if (name === '../components/TailorDesign/model') return model;
        throw new Error(`Unexpected import ${name}`);
      },
    },
  );
  return { service: exports, calls };
}

const submitInput = {
  id: uuid(99),
  tailorId: 1,
  designKey: ' d1 ',
  testDate: '2026-12-23',
  qty: 3,
  note: ' rapi ',
  photos: [jpegOf(1000), jpegOf(2000)],
};

test('list parses the full bundle, optional versions and orders', async () => {
  const h = harness([ok(bundle({ designs: [{ ...design, version: null, orders: undefined }] }))]);
  const result = (await h.service.listTailorDesigns()) as unknown as {
    designs: { version?: number; orders: string[] }[];
    records: { status: string }[];
  };
  assert.equal(h.calls.length, 1);
  assert.deepEqual(plain(h.calls[0]), { name: 'tailor_design_list' });
  assert.equal(result.designs[0].version, undefined);
  assert.deepEqual(plain(result.designs[0].orders), []);
  assert.equal(result.records[0].status, 'pending');
});

test('order-specific qualification keys survive parsing without changing history', async () => {
  const orderDesignKeys = { 'PO/1': ['d1', 'legacy:one'], 'order-id': ['d1'] };
  const result = await harness([ok(bundle({ orderDesignKeys }))]).service.listTailorDesigns();
  assert.deepEqual(plain(result), bundle({ orderDesignKeys }));
  await assert.rejects(harness([ok(bundle({ orderDesignKeys: { bad: 'd1' } }))]).service.listTailorDesigns(), /tidak valid/);
});

test('list rejects malformed data and maps server errors', async () => {
  await assert.rejects(harness([ok({ canReview: true })]).service.listTailorDesigns(), /tidak valid/);
  await assert.rejects(
    harness([{ data: null, error: new Error('boom') }]).service.listTailorDesigns(),
    /Gagal memproses/,
  );
  await assert.rejects(
    harness([{ data: null, error: new Error('NOT_AUTHORIZED: nope') }]).service.listTailorDesigns(),
    /tidak memiliki akses/,
  );
});

test('submit sends the trimmed input, verifies the readback and returns the record id', async () => {
  const h = harness([ok(record.id), ok(bundle())]);
  const id = await h.service.submitTailorDesign(submitInput as never);
  assert.equal(id, record.id);
  assert.deepEqual(plain(h.calls[0]), {
    name: 'tailor_design_submit',
    args: { p_input: { ...submitInput, designKey: 'd1', note: 'rapi' } },
  });
  assert.deepEqual(plain(h.calls[1]), { name: 'tailor_design_list' });
});

test('submit rejects invalid input before any RPC', async () => {
  const invalid = [
    { ...submitInput, id: 'not-a-uuid' },
    { ...submitInput, tailorId: 0 },
    { ...submitInput, designKey: '   ' },
    { ...submitInput, testDate: '2026-02-30' },
    { ...submitInput, qty: 0 },
    { ...submitInput, qty: 1.5 },
    { ...submitInput, note: 'a'.repeat(1001) },
    { ...submitInput, photos: [] },
    { ...submitInput, photos: [jpegOf(1000), jpegOf(1000)] },
    { ...submitInput, photos: [jpegOf(1000), 'data:image/png;base64,AAAA'] },
    { ...submitInput, photos: [jpegOf(1000), jpegOf(350 * 1024 + 1)] },
  ];
  for (const input of invalid) {
    const h = harness([]);
    await assert.rejects(h.service.submitTailorDesign(input as never));
    assert.equal(h.calls.length, 0);
  }
});

test('submit fails when the list readback does not confirm the saved test', async () => {
  const missing = harness([ok(record.id), ok(bundle({ records: [] }))]);
  await assert.rejects(missing.service.submitTailorDesign(submitInput as never), /belum terkonfirmasi/);

  const wrongStatus = harness([ok(record.id), ok(bundle({ records: [{ ...record, status: 'approved' }] }))]);
  await assert.rejects(wrongStatus.service.submitTailorDesign(submitInput as never), /belum terkonfirmasi/);

  const wrongPhotos = harness([ok(record.id), ok(bundle({ records: [{ ...record, photoCount: 3 }] }))]);
  await assert.rejects(wrongPhotos.service.submitTailorDesign(submitInput as never), /belum terkonfirmasi/);

  const badId = harness([ok('nope')]);
  await assert.rejects(badId.service.submitTailorDesign(submitInput as never), /belum terkonfirmasi/);
});

test('review sends the trimmed feedback and verifies the readback status', async () => {
  const approved = { ...record, status: 'approved', feedback: 'bagus', reviewer: 'Nadia', reviewedAt: '2026-12-23T10:00:00Z' };
  const h = harness([ok(record.id), ok(bundle({ records: [approved] }))]);
  const id = await h.service.reviewTailorDesign({
    id: record.id,
    status: 'approved',
    feedback: ' bagus ',
  } as never);
  assert.equal(id, record.id);
  assert.deepEqual(plain(h.calls[0]), {
    name: 'tailor_design_review',
    args: { p_input: { id: record.id, status: 'approved', feedback: 'bagus' } },
  });

  const rejected = harness([
    ok(record.id),
    ok(bundle({ records: [{ ...record, status: 'rejected', feedback: '' }] })),
  ]);
  await rejected.service.reviewTailorDesign({ id: record.id, status: 'rejected', feedback: '' } as never);
  assert.equal(rejected.calls.length, 2);
});

test('review rejects invalid input and unconfirmed readback', async () => {
  for (const input of [
    { id: 'nope', status: 'approved', feedback: '' },
    { id: record.id, status: 'pending', feedback: '' },
    { id: record.id, status: 'approved', feedback: 'a'.repeat(1001) },
  ]) {
    const h = harness([]);
    await assert.rejects(h.service.reviewTailorDesign(input as never));
    assert.equal(h.calls.length, 0);
  }
  const stale = harness([ok(record.id), ok(bundle())]);
  await assert.rejects(
    stale.service.reviewTailorDesign({ id: record.id, status: 'approved', feedback: '' } as never),
    /belum terkonfirmasi/,
  );
  const wrongId = harness([ok('nope')]);
  await assert.rejects(
    wrongId.service.reviewTailorDesign({ id: record.id, status: 'approved', feedback: '' } as never),
    /belum terkonfirmasi/,
  );
});

test('photos load JPEG data URLs and reject bad ids or payloads', async () => {
  const photos = [jpegOf(1000), jpegOf(2000)];
  const h = harness([ok(photos)]);
  assert.deepEqual(await h.service.listTailorDesignPhotos(record.id as never), photos);
  assert.deepEqual(plain(h.calls[0]), {
    name: 'tailor_design_photos',
    args: { p_id: record.id },
  });

  const badId = harness([]);
  await assert.rejects(badId.service.listTailorDesignPhotos('nope' as never));
  assert.equal(badId.calls.length, 0);

  await assert.rejects(harness([ok('nope')]).service.listTailorDesignPhotos(record.id as never), /tidak dapat dimuat/);
  await assert.rejects(
    harness([ok([jpegOf(1000), 'data:image/png;base64,AAAA'])]).service.listTailorDesignPhotos(record.id as never),
    /tidak valid/,
  );
  await assert.rejects(
    harness([ok([jpegOf(350 * 1024 + 1)])]).service.listTailorDesignPhotos(record.id as never),
    /tidak valid/,
  );
});
