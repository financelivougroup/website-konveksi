import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as warehouseNumber from '../src/lib/warehouseNumber.ts';
import ts from 'typescript';

function compile(path: string) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const source = compile('../src/services/receiveForm.ts');
const id = '11111111-1111-4111-8111-111111111111';
const path = `order-1/${id}.jpg`;
function harness(results: unknown[], local = false) {
  const calls: [string, Record<string, unknown>][] = [];
  const exports = {} as typeof import('../src/services/receiveForm.ts');
  vm.runInNewContext(source, { exports, URL, Blob, Uint8Array, atob, btoa, require(name: string) {
    if (name === '@/lib/warehouseNumber') return warehouseNumber;
    if (name === '@/lib/utils') return { randomUuid: () => id };
    if (name === '@/services/localProductionMedia') return {
      localProductionMediaEnabled: () => local,
      isLocalProductionMedia: (key: string) => key.includes('/local-'),
      loadLocalProductionMedia: async () => 'blob:local',
      uploadLocalProductionMedia: (path: string, file: File, token?: string) => calls.push(['local', { path, file, token }]),
    };
    if (name === '@/lib/supabase') return { supabase: { async rpc(method: string, args: Record<string, unknown>) {
      calls.push([method, { ...args }]);
      const data = results.shift();
      return data instanceof Error ? { error: data } : { data };
    } } };
    throw new Error(name);
  } });
  return { ...exports, calls };
}

test('public and warehouse uploads isolate credentials and return the exact acknowledged path', async () => {
  const { calls, uploadReceiveProof } = harness([true, true, true]);
  const bytes = Buffer.alloc(300001, 255);
  const file = new File([bytes], 'phone.jpg', { type: 'image/jpeg' });
  assert.equal(await uploadReceiveProof('order-1', file, 'private-token'), path);
  const png = new File(['a'], 'other.png', { type: 'image/png' });
  assert.equal(await uploadReceiveProof('order-2', png), `order-2/${id}.png`);
  const shared = { p_path: path, p_token: 'private-token', p_count: 2, p_mime: file.type };
  assert.deepEqual(calls, [
    ['receive_proof_part', { ...shared, p_index: 0, p_part: bytes.toString('base64', 0, 300000) }],
    ['receive_proof_part', { ...shared, p_index: 1, p_part: '/w==' }],
    ['receive_proof_part', { p_path: `order-2/${id}.png`, p_token: null, p_count: 1, p_mime: png.type, p_index: 0, p_part: 'YQ==' }],
  ]);
});

test('upload stops at the first missing or negative confirmation without exposing backend errors', async () => {
  for (const result of [null, false, 'true', new Error('private-token')]) {
    const { calls, uploadReceiveProof } = harness([result]);
    await assert.rejects(uploadReceiveProof('order-1', new File([new Uint8Array(300001)], 'x.webp', { type: 'image/webp' }), 'private-token'),
      { message: 'Foto gagal diunggah.' });
    assert.equal(calls.length, 1);
  }
});

test('private read sends only the path and produces an image blob, never a remote link', async () => {
  const { receiveProofUrl, calls } = harness(['data:image/jpeg;base64,/9j/', 'https://example.org', 'data:text/html;base64,YQ==', new Error('denied')]);
  const url = await receiveProofUrl(path);
  try {
    assert.match(url, /^blob:/);
    const blob = await (await fetch(url)).blob();
    assert.equal(blob.type, 'image/jpeg');
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), Uint8Array.of(255, 216, 255));
    assert.deepEqual(calls, [['receive_proof_read', { p_path: path }]]);
  } finally { URL.revokeObjectURL(url); }
  for (let i = 0; i < 3; i++) await assert.rejects(receiveProofUrl(path));
});

test('local photos retain local transfer, token and playback', async () => {
  const { uploadReceiveProof, receiveProofUrl, calls } = harness([], true);
  const file = new File(['x'], 'x.png', { type: 'image/png' });
  const local = await uploadReceiveProof('order-1', file, 'local-token');
  assert.equal(local, `order-1/local-${id}.jpg`);
  assert.equal(await receiveProofUrl(local), 'blob:local');
  assert.deepEqual(calls, [['local', { path: local, file, token: 'local-token' }]]);
});

test('ReceiveProof revokes displayed and late object URLs on cleanup', async () => {
  const component = compile('../src/components/Production/ReceiveProof.tsx');
  const revoked: string[] = [];
  let cleanup: () => void = () => assert.fail('missing cleanup');
  let previousPath: string | undefined;
  let preview: unknown = null;
  const exports = {} as { ReceiveProof(props: { path: string }): { type: string; props: { children: { props: { children: { props: { src: string } }[] } }[] } } };
  vm.runInNewContext(component, { exports, URL: { revokeObjectURL: (url: string) => revoked.push(url) }, require(name: string) {
    if (name === 'react') return {
      useState: () => [preview, (next: unknown) => { preview = next; }],
      useEffect: (effect: () => () => void, [path]: string[]) => { if (path !== previousPath) { previousPath = path; cleanup = effect(); } },
    };
    const jsx = (type: string, props: unknown) => ({ type, props });
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => key });
    if (name === '@/services/receiveForm') return { receiveProofUrl: async (key: string) => `blob:${key}` };
    throw new Error(name);
  } });
  exports.ReceiveProof({ path: 'first' });
  await Promise.resolve();
  const dialog = exports.ReceiveProof({ path: 'first' });
  assert.equal(dialog.type, 'Dialog');
  assert.equal(dialog.props.children[1].props.children[1].props.src, 'blob:first');
  cleanup();
  assert.deepEqual(revoked, ['blob:first']);
  assert.equal(exports.ReceiveProof({ path: 'next' }).type, 'span');
  cleanup();
  await Promise.resolve();
  assert.deepEqual(revoked, ['blob:first', 'blob:next']);
});