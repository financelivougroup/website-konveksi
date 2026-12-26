import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { createQrLabelService, parseQrLabelPayload, printableQrPayload, qrLabelPayload, qrLabelAdminAvailable } from '../src/services/qrLabels.ts';
import { readQrCustomerFragment } from '../src/services/qrCustomer.ts';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';

const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const issuedAt = '2026-12-08T12:04:02.1241+00:00';
const batch = { orderId: 'PO-X', batchCode: 'CSC/P01-G0001', product: 'TEST Top', quantity: 251, issuedAt };
const identity = { tailorId: 23, tailorCode: 'PNJ-23', name: 'TEST Tailor', avatarKey: 'biru', joinDate: '2025-03-25', token, issuedAt };
function label(serialNo: number) {
  return { serialNo, serial: `CSC/P01-G0001-${String(serialNo).padStart(3, '0')}`, token: `00000000-0000-4000-8000-${String(serialNo).padStart(12, '0')}`, workOrderId: 'WO-X', variationId: token, color: null, size: 'M' };
}
function page(after: number) {
  const last = Math.min(after + 250, batch.quantity);
  return { ...batch, labels: Array.from({ length: last - after }, (_, i) => label(after + i + 1)), nextAfterSerialNo: last < batch.quantity ? last : null };
}

test('readiness requires exact opt-in and contract role; gated calls never reach RPC', async () => {
  assert.equal(qrLabelAdminAvailable(undefined, 'owner'), false);
  assert.equal(qrLabelAdminAvailable('TRUE', 'owner'), false);
  assert.equal(qrLabelAdminAvailable('true', 'finance'), false);
  assert.equal(qrLabelAdminAvailable('true', 'inventory'), true);
  const service = createQrLabelService(false, async () => assert.fail('gated RPC called'));
  await assert.rejects(service.readBatch('PO-X'), /QR_LABEL_ADMIN_NOT_READY/);
  await assert.rejects(service.issueBatch('PO-X'), /QR_LABEL_ADMIN_NOT_READY/);
  await assert.rejects(service.readTailor(23), /QR_LABEL_ADMIN_NOT_READY/);
});

// Node has no Vite env, so load the admin module in a vm with a stubbed
// import.meta.env (as the sidebar tests do for navigation) and a recording
// supabase.rpc. This pins which env combinations enable the service; it does
// not exercise a live database.
type QrLabelAdminModule = {
  isQrLabelAdmin: (role: string) => boolean;
  showQrLabelAdmin: (role: string) => boolean;
  qrLabels: { readBatch: (orderId: string) => Promise<unknown> };
};

function loadQrLabelAdmin(env: Record<string, unknown>, rpc: (name: string, args: Record<string, unknown>) => unknown): QrLabelAdminModule {
  const transpile = (relative: string) => ts.transpileModule(
    readFileSync(new URL(relative, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const load = (code: string, requireStub: (name: string) => unknown) => {
    const exports: Record<string, unknown> = {};
    vm.runInNewContext(code.replaceAll('import.meta.env', 'env'), {
      exports,
      module: { exports },
      env,
      require: requireStub,
      console,
      Error,
    });
    return exports as never;
  };
  const customer = load(transpile('../src/services/qrCustomer.ts'), () => ({}));
  const labels = load(transpile('../src/services/qrLabels.ts'), (name: string) => {
    if (name === 'zod') return { z };
    if (name.includes('qrCustomer')) return customer;
    throw new Error(`unexpected require ${name}`);
  });
  return load(transpile('../src/services/qrLabelAdmin.ts'), (name: string) => {
    if (name === '@/lib/supabase') return { supabase: { rpc } };
    if (name.includes('qrLabels')) return labels;
    throw new Error(`unexpected require ${name}`);
  });
}

test('Vite DEV enables the label admin service without the readiness flag; production still gates on it', async () => {
  const calls: unknown[][] = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    return { data: null, error: null };
  };

  // DEV: both role helpers pass for owner/inventory and the service reaches RPC
  // (null batch = no labels issued yet) instead of throwing NOT_READY.
  const dev = loadQrLabelAdmin({ DEV: true }, rpc);
  assert.equal(dev.isQrLabelAdmin('owner'), true);
  assert.equal(dev.showQrLabelAdmin('owner'), true);
  assert.equal(dev.isQrLabelAdmin('inventory'), true);
  assert.equal(dev.isQrLabelAdmin('finance'), false);
  assert.equal(await dev.qrLabels.readBatch('PO-X'), null);
  // Args come from the vm realm; normalize before deepEqual (same trick as
  // sidebarRailPanel.test.ts).
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['qr_product_labels_get', { p_order_id: 'PO-X', p_after_serial_no: 0, p_limit: 250 }]]);

  // Production without the flag: still gated, no RPC.
  calls.length = 0;
  const prod = loadQrLabelAdmin({ DEV: false }, rpc);
  assert.equal(prod.isQrLabelAdmin('owner'), false);
  assert.equal(prod.showQrLabelAdmin('owner'), false);
  await assert.rejects(prod.qrLabels.readBatch('PO-X'), /QR_LABEL_ADMIN_NOT_READY/);
  assert.deepEqual(calls, []);

  // Production with the exact opt-in: enabled again.
  const prodReady = loadQrLabelAdmin({ DEV: false, VITE_QR_LABEL_ADMIN_READY: 'true' }, rpc);
  assert.equal(prodReady.isQrLabelAdmin('owner'), true);
  assert.equal(await prodReady.qrLabels.readBatch('PO-X'), null);
  assert.equal(calls.length, 1);
});

test('issue calls only the explicit RPC, then checks all authoritative serials with exact keyset cursors', async () => {
  const calls: unknown[] = [];
  const service = createQrLabelService(true, async (name, args) => {
    calls.push([name, args]);
    return { data: name === 'qr_product_labels_issue' ? batch : page(Number(args.p_after_serial_no)), error: null };
  });
  const issued = await service.issueBatch('PO-X');
  assert.equal(issued.labels.length, 251);
  assert.deepEqual(issued.labels[250], label(251));
  assert.deepEqual(calls, [
    ['qr_product_labels_issue', { p_order_id: 'PO-X' }],
    ['qr_product_labels_get', { p_order_id: 'PO-X', p_after_serial_no: 0, p_limit: 250 }],
    ['qr_product_labels_get', { p_order_id: 'PO-X', p_after_serial_no: 250, p_limit: 250 }],
  ]);
  calls.length = 0;
  assert.deepEqual(await service.readBatch('PO-X'), issued);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => (call as string[])[0] === 'qr_product_labels_get'));
});

test('read-only empty state cannot issue; stale, malformed or partial batches never become printable', async () => {
  for (const badSecondPage of [null, { ...page(250), quantity: 252 }, { ...page(250), labels: [label(1)] },
    { ...page(250), labels: [{ ...label(251), token: label(1).token }] }, { ...page(250), nextAfterSerialNo: 250 },
    { ...page(250), labels: [{ ...label(251), serial: 'WRONG' }] }, { ...page(250), labels: [] },
    { ...page(250), labels: [{ ...label(251), unexpectedField: 'x' }] }]) {
    const service = createQrLabelService(true, async (name, args) => {
      assert.equal(name, 'qr_product_labels_get');
      return { data: args.p_after_serial_no === 0 ? page(0) : badSecondPage, error: null };
    });
    await assert.rejects(service.readBatch('PO-X'), /QR_INVALID_RESPONSE/);
  }
  const missing = createQrLabelService(true, async name => {
    assert.equal(name, 'qr_product_labels_get');
    return { data: null, error: null };
  });
  assert.equal(await missing.readBatch('PO-X'), null);
  const changed = createQrLabelService(true, async () => ({ data: null, error: { message: 'QR_CUTTING_CHANGED' } }));
  await assert.rejects(changed.readBatch('PO-X'), /QR_CUTTING_CHANGED/);
});

test('batch preflight blocks preview after issue or on later pages, preserving actionable errors', async () => {
  const { qrBatchErrorMessage } = await import('../src/services/qrLabels.ts');
  for (const [message, hint] of [
    ['QR_BATCH_PENDING_PROGRESS', /Submit Cutting.*Progress/],
    ['QR_BATCH_APPROVAL_REQUIRED', /persetujuan/],
    ['QR_ACTIVATION_HELD', /Stasiun QR/],
    ['QR_BATCH_NOT_ELIGIBLE', /syarat/],
    ['QR_BATCH_INTEGRITY_FAILED', /data label/i],
    ['QR_CUTTING_CHANGED', /Actual Cutting/],
  ] as const) {
    const service = createQrLabelService(true, async (name, args) => {
      if (name === 'qr_product_labels_issue') return { data: batch, error: null };
      if (args.p_after_serial_no === 0) return { data: page(0), error: null };
      return { data: null, error: { message } };
    });
    for (const action of [service.issueBatch, service.readBatch]) {
      await assert.rejects(action('PO-X'), (error: Error) => {
        assert.equal(error.message, message);
        assert.match(qrBatchErrorMessage(error), hint);
        return true;
      });
    }
  }
  assert.doesNotMatch(qrBatchErrorMessage(new Error(token)), new RegExp(token));
});

test('employee RPC cannot edit code/date; saved avatar and issued token are verified by readback', async () => {
  const calls: unknown[] = [];
  const service = createQrLabelService(true, async (name, args) => {
    calls.push([name, args]);
    return { data: identity, error: null };
  });
  assert.deepEqual(await service.saveTailorAvatar(23, 'biru'), identity);
  assert.deepEqual(await service.issueTailor(23), identity);
  assert.deepEqual(calls.map(([, args]) => args), [
    { p_tailor_id: 23, p_avatar_key: 'biru', p_issue: false }, { p_tailor_id: 23, p_avatar_key: null, p_issue: false },
    { p_tailor_id: 23, p_avatar_key: null, p_issue: true }, { p_tailor_id: 23, p_avatar_key: null, p_issue: false },
  ]);
  for (const malformed of [{ ...identity, tailorCode: 'PNJ-99' }, { ...identity, joinDate: '2025-02-31' },
    { ...identity, token: null }, { ...identity, issuedAt: 'yesterday' }, { ...identity, avatarKey: 'green' }]) {
    const bad = createQrLabelService(true, async () => ({ data: malformed, error: null }));
    await assert.rejects(bad.readTailor(23), /QR_INVALID_RESPONSE/);
  }
  const mismatch = createQrLabelService(true, async (_, args) => ({ data: { ...identity, token: args.p_issue ? token : label(1).token }, error: null }));
  await assert.rejects(mismatch.issueTailor(23), /QR_INVALID_RESPONSE/);
});

test('internal payload is a versioned text namespace, not a public route or a display serial', () => {
  const text = 'KONVEKSI:QR:1:PRODUCT:AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
  assert.equal(qrLabelPayload('product', token), text);
  assert.deepEqual(parseQrLabelPayload(text), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('tailor', token)), { kind: 'tailor', token });
  assert.equal(parseQrLabelPayload('https://example.test/p/CSC/P01-G0001-001'), null);
  assert.equal(parseQrLabelPayload('PNJ-23'), null);
  assert.throws(() => qrLabelPayload('tailor', 'PNJ-23'), /QR_INVALID_INPUT/);
});

const publicOrigin = 'https://labels.example.com';

test('printable labels opt in to customer QR URLs for both kinds, otherwise retaining the old encoding', () => {
  for (const [kind, key] of [['product', 'p'], ['tailor', 't']] as const) {
    const legacy = { text: qrLabelPayload(kind, token), mode: 'Alphanumeric' };
    assert.deepEqual(printableQrPayload(kind, token, undefined, undefined), legacy);
    assert.deepEqual(printableQrPayload(kind, token, 'false', publicOrigin), legacy);
    assert.deepEqual(printableQrPayload(kind, token, true, publicOrigin), legacy);
    assert.deepEqual(printableQrPayload(kind, token, 'true', ''), legacy);
    const { text, mode } = printableQrPayload(kind, token, 'true', publicOrigin);
    assert.equal(mode, 'Byte');
    assert.equal(text, `${publicOrigin}/qr-customer#${key}=${token}`);
    assert.deepEqual(readQrCustomerFragment(new URL(text).hash), kind === 'product' ? { productToken: token } : { tailorToken: token });

    const qr = qrcode(0, 'M');
    qr.addData(text, mode);
    qr.make();
    const scale = 6;
    const width = (qr.getModuleCount() + 8) * scale;
    const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
    for (let y = 0; y < qr.getModuleCount(); y++) {
      for (let x = 0; x < qr.getModuleCount(); x++) {
        if (!qr.isDark(y, x)) continue;
        for (let row = 0; row < scale; row++) for (let col = 0; col < scale; col++) {
          const offset = (((y + 4) * scale + row) * width + (x + 4) * scale + col) * 4;
          pixels.fill(0, offset, offset + 3);
        }
      }
    }
    assert.equal(jsQR(pixels, width, width)?.data, text);
  }
  assert.throws(() => printableQrPayload('tailor', 'PNJ-23', 'true', publicOrigin), /QR_INVALID_INPUT/);
});

test('non-canonical or local configured origins fall back to internal labels and cannot authorize URLs', () => {
  for (const origin of ['http://labels.example.com', `${publicOrigin}/`, `${publicOrigin}/qr-customer`,
    `${publicOrigin}?`, `${publicOrigin}#`, `${publicOrigin}:443`, `${publicOrigin}.`, ` ${publicOrigin}`,
    'https://LABELS.EXAMPLE.COM', 'https://user:secret@labels.example.com', 'https://@labels.example.com',
    'https://localhost', 'https://sub.localhost', 'https://machine.local', 'https://127.0.0.1',
    'https://127.1', 'https://2130706433', 'https://[::1]', 'https://192.0.2.1', 'https://[2001:db8::1]']) {
    assert.deepEqual(printableQrPayload('product', token, 'true', origin),
      { text: qrLabelPayload('product', token), mode: 'Alphanumeric' }, origin);
    assert.equal(parseQrLabelPayload(`${origin}/qr-customer#p=${token}`, origin), null, origin);
  }
});

test('/scan/ URLs default to product without a caller context; customer kinds stay typed', () => {
  const scanUrl = `http://192.168.1.10:5173/scan/${token}`;
  // Public-page default unchanged: no expected kind => product.
  assert.deepEqual(parseQrLabelPayload(scanUrl), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(scanUrl, publicOrigin), { kind: 'product', token });
  // Station context: the same URL reads as the step's kind.
  assert.deepEqual(parseQrLabelPayload(scanUrl, undefined, 'tailor'), { kind: 'tailor', token });
  assert.deepEqual(parseQrLabelPayload(scanUrl, undefined, 'product'), { kind: 'product', token });
  // Kinded payloads are never re-typed by the context argument.
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('product', token), undefined, 'tailor'), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('tailor', token), undefined, 'product'), { kind: 'tailor', token });
  assert.deepEqual(parseQrLabelPayload(`${publicOrigin}/qr-customer#p=${token}`, publicOrigin, 'tailor'), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(`${publicOrigin}/qr-customer#t=${token}`, publicOrigin, 'product'), { kind: 'tailor', token });
});
