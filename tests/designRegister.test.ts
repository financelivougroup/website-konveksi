import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as model from '../src/lib/designRegister.ts';
import {
  productSchema,
  mediaPayload,
  photoSchema,
  matchesDesign,
  type Design,
} from '../src/lib/designRegister.ts';
const row: Design = {
  id: 1,
  product: 'A-line Skirt',
  brand: 'Test',
  clientId: 1,
  kodeProduk: 'P001',
  sampleCode: 'SMPL_CSC-01',
  pic: 'Ana',
  createdAt: '2026-01-01',
  mediaCount: 0,
  revision: 3,
  coverId: null,
};
test('approved identity and PIC search combines both filters', () => {
  for (const query of ['skirt', ' smpl_csc-01 ', 'p001', 'ANA', 'test'])
    assert.ok(matchesDesign(row, query, 'Test', 'Ana'));
  assert.equal(matchesDesign(row, 'skirt', 'Other', 'Ana'), false);
  assert.equal(matchesDesign(row, 'skirt', 'Test', 'Other'), false);
});
const saved = {
  id: crypto.randomUUID(),
  name: 'one.jpg',
  drawing: [
    {
      tool: 'pen',
      color: '#ff0011',
      points: [
        [20, 50],
        [30, 80],
      ],
    },
    { tool: 'eraser', color: '#ff0011', points: [[21, 60]] },
  ],
};
test('existing media rehydrates editable strokes without resending bytes', () => {
  const photo = photoSchema.parse({ ...saved, dataUrl: 'ignored' });
  const next = { ...photo, id: crypto.randomUUID(), dataUrl: 'new' };
  assert.deepEqual(mediaPayload([next, photo]), [next, saved]);
  assert.throws(() =>
    photoSchema.parse({ ...saved, drawing: [{ ...saved.drawing[0], points: [[20000, 0]] }] }),
  );
});
test('over-limit batches fail before submission', () => {
  const photo = photoSchema.parse(saved);
  assert.throws(() => mediaPayload(Array(9).fill(photo)), /8 media/);
  assert.throws(() => mediaPayload([{ ...photo, dataUrl: 'x'.repeat(28000000) }]), /20 MB/);
});
test('manual design keeps its original code without a product number', () => {
  const draft = productSchema.parse({ ...row, id: -5, kodeProduk: null, sampleCode: 'AD_LVU-09' });
  assert.ok(matchesDesign(draft, 'AD_LVU-09', '', ''));
  assert.equal(matchesDesign(draft, 'P001', '', ''), false);
});

test('a borrowed row names its owner brand; own rows and older responses go without it', () => {
  assert.equal(productSchema.parse({ ...row, sharedFrom: 'Cassca' }).sharedFrom, 'Cassca');
  assert.equal(productSchema.parse({ ...row, sharedFrom: null }).sharedFrom, null);
  assert.equal('sharedFrom' in productSchema.parse(row), false);
  assert.throws(() => productSchema.parse({ ...row, sharedFrom: 2 }));
});

test('validates sample codes and optional mixed attachments per file', () => {
  for (const code of ['AD_LVU-09', ' smpl_lvu-09 ', 'SMPL_CSC-120']) assert.ok(model.validCode(code));
  for (const code of ['', 'AD_LVU-00', 'SMPL_LVU-09_AT-1', 'LVU-09']) assert.ok(!model.validCode(code));
  const files = model.mediaTypes.map((type) => ({ type, size: 20 * 1024 * 1024 }));
  model.checkFiles(files, 2);
  assert.throws(() => model.checkFiles(files, 3), /8 media/);
  assert.throws(() => model.checkFiles([{ type: 'video/mp4', size: files[0].size + 1 }], 0), /20 MB/);
  assert.throws(() => model.checkFiles([{ type: 'image/svg+xml', size: 10 }], 0), /valid/);
});

function adapter(rpc: (name: string, args: Record<string, unknown>) => unknown) {
  const source = readFileSync(new URL('../src/services/designRegister.ts', import.meta.url), 'utf8');
  const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  const service = {} as typeof import('../src/services/designRegister.ts');
  new Function('exports', 'require', js)(service, (name: string) => {
    if (name === '@/lib/designRegister') return model;
    if (name === '@/lib/supabase') return { supabase: { rpc } };
    throw new Error(name);
  });
  return service;
}

test('create and save send ordered chunks for large videos only, with empty strokes', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const service = adapter((name, args) => {
    calls.push({ name, args });
    return { data: name === 'design_register_create' ? -1 : true };
  });
  const requestId = crypto.randomUUID();
  const video = { ...photoSchema.parse(saved), dataUrl: 'data:video/mp4;base64,' + 'A'.repeat(960000) };
  const small = {
    id: crypto.randomUUID(),
    name: 'x.png',
    drawing: [],
    dataUrl: 'data:image/png;base64,AAAA',
  };
  assert.equal(await service.createDesign(requestId, ' Test ', 'ad_lvu-09', [video, small]), -1);
  await service.saveDesign({ ...row, id: -1 }, '', [video, small]);
  for (const name of ['design_register_create', 'design_register_save']) {
    const chunks = calls.splice(0, 3);
    assert.deepEqual(
      chunks.map((c) => c.args.p_index),
      [0, 1, 2],
    );
    assert.ok(
      chunks.every(
        (c) =>
          c.name === 'design_media_chunk' &&
          c.args.p_id === video.id &&
          String(c.args.p_content).length <= 480000,
      ),
    );
    assert.equal(chunks.map((c) => c.args.p_content).join(''), video.dataUrl);
    const call = calls.shift()!;
    assert.equal(call.name, name);
    assert.deepEqual(call.args.p_media, [
      { id: video.id, name: video.name, drawing: [], chunkCount: 3 },
      small,
    ]);
    if (name === 'design_register_create') {
      assert.equal(call.args.p_request_id, requestId);
      assert.equal(call.args.p_code, 'AD_LVU-09');
      assert.equal(call.args.p_product, 'Test');
    } else assert.equal(call.args.p_product_id, -1);
  }
});

test('a failed chunk never reaches create; a valid empty request needs no media calls', async () => {
  const id = crypto.randomUUID();
  const calls: string[] = [];
  const service = adapter((name) => {
    calls.push(name);
    return { data: name === 'design_media_chunk' ? false : -2 };
  });
  const photo = { ...photoSchema.parse(saved), dataUrl: 'data:image/png;base64,' + 'A'.repeat(500000) };
  await assert.rejects(service.createDesign(id, 'Test', 'AD_LVU-09', [photo]), /Unggahan/);
  assert.deepEqual(calls, ['design_media_chunk']);
  await assert.rejects(service.createDesign(id, 'Test', 'BAD', []), /AD_LVU/);
  assert.equal(await service.createDesign(id, 'Test', 'SMPL_LVU-09', []), -2);
  assert.deepEqual(calls, ['design_media_chunk', 'design_register_create']);
});
