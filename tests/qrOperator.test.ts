import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createQrOperatorService, readOperatorScan } from '../src/services/qrOperator.ts';

const productToken = '00000000-0000-4000-8000-000000000001';
const tailorToken = '00000000-0000-4000-8000-000000000002';
const reservationId = '00000000-0000-4000-8000-000000000003';
const actorId = '00000000-0000-4000-8000-000000000004';
const input = { station: 'sewing', productToken, tailorToken, finishingPicId: null } as const;
const target = { stage: 'sewing', orderId: 'PO-1', workOrderId: 'WO-1', variationId: productToken, serial: 'G0005-007', tailorId: 1, tailorCode: 'PNJ-01', finishingPicId: null };
const receipt = { reservationId, verified: true, contentType: 'video/webm', sizeBytes: 3 };
const finalized = { ...target, reservationId, actorId, recordedAt: '2026-12-08T12:01:02.123456+00:00', projectionId: `QR-${reservationId}`, quantity: 1 };
const reservation = { reservationId, contentType: 'video/webm', sizeBytes: 3, expiresAt: '2026-12-08T12:15:00+00:00', state: 'pending' };

test('reads only correctly typed internal QR payloads, not serials or URLs', () => {
  const value = `KONVEKSI:QR:1:PRODUCT:${productToken.toUpperCase()}`;
  assert.equal(readOperatorScan(value, 'product'), productToken);
  for (const invalid of [value + '\n', 'G0005-007', `https://example.com/${value}`]) assert.equal(readOperatorScan(invalid, 'product'), null);
  assert.equal(readOperatorScan(value, 'tailor'), null);
});

test('configured operator decodes both label formats locally and rejects non-exact customer links', () => {
  const origin = 'https://labels.example.com';
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example', customerOrigin: origin,
    session: async () => assert.fail('unexpected session read'),
    rpc: async () => assert.fail('unexpected RPC'), upload: async () => assert.fail('unexpected network access'),
  });
  for (const [kind, key, token] of [['product', 'p', productToken], ['tailor', 't', tailorToken]] as const) {
    const link = `${origin}/qr-customer#${key}=${token}`;
    const legacy = `KONVEKSI:QR:1:${kind.toUpperCase()}:${token.toUpperCase()}`;
    assert.equal(service.readScan(legacy, kind), token);
    assert.equal(service.readScan(link, kind), token);
    assert.equal(service.readScan(link, kind === 'product' ? 'tailor' : 'product'), null);
    assert.equal(readOperatorScan(link, kind), null);
    for (const invalid of [link + '\n', ' ' + link, link + '&x=1', link + '#', link.slice(0, -1),
      `${origin}/qr-customer?x=1#${key}=${token}`, `${origin}/qr-customer?#${key}=${token}`,
      `${origin}/qr-customer/#${key}=${token}`, `${origin}/./qr-customer#${key}=${token}`,
      `${origin}/%71r-customer#${key}=${token}`, `${origin}/other#${key}=${token}`,
      `${origin}/qr-customer#${key}=%30${token.slice(1)}`, `${origin}/qr-customer#${key.toUpperCase()}=${token}`,
      `${origin}.evil.com/qr-customer#${key}=${token}`, `${origin}:443/qr-customer#${key}=${token}`,
      link.replace('https://', 'http://'), link.replace('https://', 'https://user@'),
      link.replace('labels.example.com', 'LABELS.example.com'), link.replace('labels.example.com', 'other.example.com')]) {
      assert.equal(service.readScan(invalid, kind), null, invalid);
    }
  }
});

test('pairs, then retries a lost reservation response and a lost upload with the original bytes and reservation', async () => {
  const calls: unknown[][] = [];
  let reserveCount = 0;
  let uploadCount = 0;
  const clip = new Blob(['abc'], { type: 'video/webm;codecs=vp8' });
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'qr_operator_pair') return { data: target, error: null };
      if (++reserveCount === 1) throw new Error('reserve timeout');
      return { data: reservation, error: null };
    },
    upload: async (path, options) => {
      calls.push([path, options]);
      assert.equal(options.body, clip);
      if (++uploadCount === 1) throw new Error('network timeout');
      return Response.json(receipt);
    },
  });
  const pair = await service.pair(input);
  assert.deepEqual(pair.target, target);
  const draft = service.prepare(pair, clip);
  await assert.rejects(draft.send());
  await assert.rejects(draft.send());
  assert.deepEqual(await draft.send(), receipt);
  assert.deepEqual(await draft.send(), receipt);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0], ['qr_operator_pair', { p_station: 'sewing', p_product_token: productToken, p_tailor_token: tailorToken, p_finishing_pic_id: null }]);
  assert.deepEqual(calls[1], ['qr_operator_reserve_video', { ...(calls[0][1] as object), p_content_type: 'video/webm', p_size_bytes: 3 }]);
  assert.deepEqual(calls[1], calls[2]);
  assert.equal(calls[3][0], `https://worker.example/qr-evidence/video/${reservationId}`);
  assert.deepEqual(calls[3], calls[4]);
  assert.equal((calls[3][1] as RequestInit).redirect, 'error');
});

test('Kancing uses its own stage and PIC in both RPCs and rejects a different stage or PIC in the final receipt', async () => {
  const kancing = { ...input, station: 'kancing', finishingPicId: 8 } as const;
  const kancingTarget = { ...target, stage: 'kancing', finishingPicId: 8 };
  const accepted = { ...finalized, ...kancingTarget };
  const argsForPair = { p_station: 'kancing', p_product_token: productToken, p_tailor_token: tailorToken, p_finishing_pic_id: 8 };
  let paired: unknown = { ...kancingTarget, tailorId: 8, tailorCode: 'PNJ-08' };
  let result: unknown = { ...accepted, stage: 'finishing' };
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name, args) => {
      if (name === 'qr_operator_pair') {
        assert.deepEqual(args, argsForPair);
        return { data: paired, error: null };
      }
      if (name === 'qr_operator_reserve_video') {
        assert.deepEqual(args, { ...argsForPair, p_content_type: 'video/webm', p_size_bytes: 3 });
        return { data: reservation, error: null };
      }
      assert.deepEqual(args, { p_reservation_id: reservationId });
      return { data: result, error: null };
    },
    upload: async (path) => {
      assert.equal(path, `https://worker.example/qr-evidence/video/${reservationId}`);
      return Response.json(receipt);
    },
  });
  await assert.rejects(service.pair({ ...kancing, finishingPicId: null }), /QR_PAIR_INPUT/);
  await assert.rejects(service.pair(kancing), /QR_INVALID_RESPONSE/);
  paired = kancingTarget;
  const draft = service.prepare(await service.pair(kancing), new Blob(['abc'], { type: 'video/webm' }));
  await draft.send();
  await assert.rejects(draft.finalize(), /QR_INVALID_RESPONSE/);
  result = { ...accepted, finishingPicId: 7 };
  await assert.rejects(draft.finalize(), /QR_INVALID_RESPONSE/);
  result = accepted;
  assert.deepEqual(await draft.finalize(), accepted);
});

test('disabled and changed-session services cannot access the RPC', async () => {
  let sessionReads = 0;
  const deps = { actorId, workerOrigin: 'https://worker.example', session: async () => { sessionReads++; return { actorId: tailorToken, token: 'fixture-token' }; }, rpc: async () => assert.fail('unexpected RPC'), upload: async () => assert.fail('unexpected upload') };
  await assert.rejects(createQrOperatorService({ ...deps, enabled: false }).pair(input), /QR_OPERATOR_NOT_READY/);
  assert.equal(sessionReads, 0);
  await assert.rejects(createQrOperatorService({ ...deps, enabled: true }).pair(input), /QR_SESSION_REQUIRED/);
});

// Node has no Vite env, so load qrOperatorApp in a vm with a stubbed
// import.meta.env (same pattern as the label-admin and sidebar tests) and a
// capturing createQrOperatorService. This pins which env combinations enable
// the station; SQL actor/activation checks still govern real writes.
type QrOperatorAppModule = {
  isQrOperatorAvailable: () => boolean;
  connectQrOperator: (actorId: string) => unknown;
};

function loadQrOperatorApp(env: Record<string, unknown>, captured: { deps?: { enabled: boolean } }) {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/services/qrOperatorApp.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText.replaceAll('import.meta.env', 'env'),
    {
      exports,
      module: { exports },
      env,
      console,
      Error,
      fetch,
      require(name: string) {
        if (name === '@supabase/supabase-js') {
          return { createClient: () => { throw new Error('createClient must not run in this harness'); } };
        }
        if (name === '@/lib/supabase') {
          return { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } } };
        }
        if (name.includes('qrOperator')) {
          return { createQrOperatorService: (deps: { enabled: boolean }) => { captured.deps = deps; return deps; } };
        }
        throw new Error(`unexpected require ${name}`);
      },
    },
  );
  return exports as unknown as QrOperatorAppModule;
}

test('Vite DEV makes the operator available without the readiness flag; production still gates on it', () => {
  const devCaptured: { deps?: { enabled: boolean } } = {};
  const dev = loadQrOperatorApp({ DEV: true }, devCaptured);
  assert.equal(dev.isQrOperatorAvailable(), true);
  dev.connectQrOperator(actorId);
  // enabled=true is what drives QrOperatorPage scanOnly=false.
  assert.equal(devCaptured.deps?.enabled, true);
  assert.equal(!dev.isQrOperatorAvailable(), false);

  const prodCaptured: { deps?: { enabled: boolean } } = {};
  const prod = loadQrOperatorApp({ DEV: false }, prodCaptured);
  assert.equal(prod.isQrOperatorAvailable(), false);
  prod.connectQrOperator(actorId);
  assert.equal(prodCaptured.deps?.enabled, false);

  const prodReadyCaptured: { deps?: { enabled: boolean } } = {};
  const prodReady = loadQrOperatorApp({ DEV: false, VITE_QR_OPERATOR_READY: 'true' }, prodReadyCaptured);
  assert.equal(prodReady.isQrOperatorAvailable(), true);
  prodReady.connectQrOperator(actorId);
  assert.equal(prodReadyCaptured.deps?.enabled, true);
});

test('validates returned pair, clip and Worker identity without treating attestation as finalization', async () => {
  let returnedTarget: unknown = { ...target, stage: 'finishing' };
  let reservations = 0;
  const service = createQrOperatorService({ enabled: true, actorId, workerOrigin: 'https://worker.example', session: async () => ({ actorId, token: 'fixture-token' }), rpc: async (name) => {
    if (name === 'qr_operator_pair') return { data: returnedTarget, error: null };
    reservations++;
    return { data: reservation, error: null };
  }, upload: async () => Response.json({ ...receipt, reservationId: tailorToken }) });
  await assert.rejects(service.pair(input), /QR_INVALID_RESPONSE/);
  returnedTarget = target;
  const pair = await service.pair(input);
  for (const blob of [new Blob([],{ type: 'video/webm' }), new Blob(['abc'], {type:'video/ogg'}), new Blob([new Uint8Array(20_971_521)], {type:'video/webm'})]) {
    assert.throws(() => service.prepare(pair, blob), /QR_INVALID_VIDEO_INPUT/);
  }
  assert.equal(reservations, 0);
  const draft = service.prepare(pair, new Blob(['abc'], { type: 'video/webm' }));
  await assert.rejects(draft.send(), /QR_INVALID_RESPONSE/);
  await assert.rejects(draft.send(), /QR_INVALID_RESPONSE/);
  await assert.rejects(draft.finalize(), /QR_ATTESTATION_REQUIRED/);
  assert.equal(reservations, 1);
});

test('finalizes only after attestation and reconciles a lost response without reserving or uploading again', async () => {
  const calls: string[] = [];
  let response: unknown = undefined;
  let sessionActor = actorId;
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId: sessionActor, token: 'fixture-token' }),
    rpc: async (name, args) => {
      calls.push(name);
      if (name === 'qr_operator_pair') return { data: target, error: null };
      if (name === 'qr_operator_reserve_video') return { data: reservation, error: null };
      assert.deepEqual(args, { p_reservation_id: reservationId });
      if (!response) throw new Error('finalize response lost');
      return { data: response, error: null };
    },
    upload: async () => { calls.push('upload'); return Response.json(receipt); },
  });
  const draft = service.prepare(await service.pair(input), new Blob(['abc'], { type: 'video/webm' }));
  await assert.rejects(draft.finalize(), /QR_ATTESTATION_REQUIRED/);
  await draft.send();
  const first = draft.finalize();
  assert.equal(first, draft.finalize());
  await assert.rejects(first, /finalize response lost/);
  const wrong = { reservationId: tailorToken, actorId: tailorToken, serial: 'other', stage: 'finishing',
    orderId: 'PO-2', workOrderId: 'WO-2', variationId: tailorToken, tailorId: 2, tailorCode: 'PNJ-02',
    finishingPicId: 7, quantity: 2, projectionId: `QR-${tailorToken}`, recordedAt: 'yesterday', extra: true };
  for (const [key, value] of Object.entries(wrong)) {
    response = { ...finalized, [key]: value };
    await assert.rejects(draft.finalize(), /QR_INVALID_RESPONSE/, key);
  }
  response = finalized;
  sessionActor = tailorToken;
  await assert.rejects(draft.finalize(), /QR_SESSION_REQUIRED/);
  sessionActor = actorId;
  assert.deepEqual(await draft.finalize(), finalized);
  assert.deepEqual(await draft.finalize(), finalized);
  assert.deepEqual(calls.slice(0, 3), ['qr_operator_pair', 'qr_operator_reserve_video', 'upload']);
  assert.deepEqual(calls.slice(3), Array(Object.keys(wrong).length + 2).fill('qr_operator_finalize'));
});
