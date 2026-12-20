import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const requestId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const fileId = '33333333-3333-4333-8333-333333333333';
const path = `${requestId}/${attemptId}/${fileId}.jpg`;
const source = ts.transpileModule(readFileSync(new URL('../src/services/samplingMedia.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness(result: unknown, dev = false) {
  const calls: string[] = [];
  const exports = {} as typeof import('../src/services/samplingMedia.ts');
  vm.runInNewContext(source, { exports, require(name: string) {
    if (name === '@/lib/r2') return r2;
    if (name === '@/lib/utils') return {};
    if (name === './samplingDevEvidence') return { useDevEvidence: dev, getDevEvidence: () => 'local' };
    if (name === '@/services/r2Storage') return { publicUrlFor(bucket: string, key: string) {
      calls.push(bucket);
      return `https://media.example/${bucket}/${key}`;
    } };
    if (name === '@/lib/supabase') return { supabase: { async rpc(method: string, args: unknown) {
      calls.push(`${method}:${JSON.stringify(args)}`);
      if (result instanceof Error) throw result;
      return result;
    } } };
    throw new Error(name);
  } });
  return { resolve: exports.resolveSamplingMediaUrl, calls };
}

test('valid imported evidence plays without requesting an R2 URL', async () => {
  for (const [mime, extension] of Object.entries(r2.SAMPLING_MEDIA_EXTENSIONS)) {
    const key = `${requestId}/${attemptId}/${fileId}.${extension}`;
    const data = `data:${mime};base64,YQ==`;
    const { resolve, calls } = harness({ data, error: null });
    assert.equal(await resolve(key), data);
    assert.deepEqual(calls, [`sampling_imported_evidence:{"p_path":"${key}"}`]);
  }
});

test('missing, failed or invalid imported evidence falls back to the original R2 URL', async () => {
  for (const result of [
    { data: null }, new Error('offline'), { error: {}, data: 'data:image/jpeg;base64,YQ==' },
    ...[{}, 'https://other.example', 'data:image/svg+xml;base64,YQ==', 'data:video/mp4;base64,YQ==',
      'data:image/jpeg;charset=utf-8;base64,YQ==', 'data:image/jpeg;base64,', 'data:image/jpeg;base64,Y!Q=']
      .map(data => ({ data, error: null })),
  ]) {
    const { resolve, calls } = harness(result);
    assert.equal(await resolve(path), `https://media.example/sampling-evidence/${path}`);
    assert.deepEqual(calls, [`sampling_imported_evidence:{"p_path":"${path}"}`, 'sampling-evidence']);
  }
});

test('invalid paths and local development do not contact imported evidence or R2', async () => {
  const remote = harness(null);
  assert.equal(await remote.resolve('../unsafe.jpg'), null);
  assert.deepEqual(remote.calls, []);
  const local = harness(null, true);
  assert.equal(await local.resolve(path), 'local');
  assert.equal(await local.resolve('../unsafe.jpg'), null);
  assert.deepEqual(local.calls, []);
});
