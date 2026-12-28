import assert from 'node:assert/strict';
import test from 'node:test';
import { button, createHarness, text } from './renderHarness.ts';
import { progressReport } from '../src/lib/productionTimeline.ts';
import { historyVideoId, loadHistoryVideo } from '../src/services/qrHistoryVideo.ts';

const uuid = '12345678-1234-4123-8123-123456789abc';
const origin = 'https://worker.invalid';
const signal = new AbortController().signal;
const session = async () => 'fixture-session';

test('old finalized reports retain video identity without imageName, never inferred from PIC/qty', () => {
  const record = { id: `QR-${uuid}`, workOrderId: 'wo' };
  const { rows } = progressReport({ workOrders: [{ id: 'wo' }], sewing: [record], finishing: [{ ...record, id: `QR-${uuid.slice(0,-1)}d` }] }, 'all');
  assert.deepEqual(rows.map(row => [row.bukti, historyVideoId(row)]), [['', uuid], ['', `${uuid.slice(0,-1)}d`]]);
  for (const id of ['ordinary', uuid, `QR-${uuid}/extra`, `QR-${uuid}?token`, undefined]) {
    assert.equal(historyVideoId({ stage: 'sewing', id }), null);
  }
  assert.equal(historyVideoId({ stage: 'cutting', id: record.id }), null);
});

test('Riwayat Laporan: Bukti shows a dash for a Finishing save and Video for an old recording', async () => {
  const id = `QR-FINISHING-${uuid}`;
  assert.equal(historyVideoId({ stage: 'finishing', id }), null);
  type Table = { columns: { key: string; render: (row: unknown) => unknown }[]; data: unknown[] };
  const app = createHarness({
    real: ['@/components/Production/QrHistoryVideo'],
    stubs: {
      '@/services/qrHistoryVideo': { historyVideoId },
      '@/services/qrCustomerPublishClient': {},
      '@/contexts/AuthContext': { useAuth: () => ({ profile: { role: 'owner' } }) },
      recharts: {},
      '@/components/Table/DataTable': { DataTable: ({ columns, data }: Table) => {
        const proof = columns.find(column => column.key === 'bukti');
        return proof ? proof.render(data[0]) : null;
      } },
    },
  });
  const { KanbanCardDetail } = app.load('@/components/Production/KanbanCardDetail');
  const report = (id: string) => app.mount(KanbanCardDetail, {
    group: { workOrders: [{ id: 'wo' }], productNote: 'TEST', product: 'Jaket' },
    sewingRecords: [], finishingRecords: [{ id, workOrderId: 'wo', qtyFinishing: 1 }],
  });
  const current = await report(id);
  assert.match(text(current), /Riwayat Laporan—/);
  assert.equal(button(current, 'Putar video bukti'), undefined);
  assert.ok(button(await report(`QR-${uuid}`), 'Putar video bukti'));
});

test('only current bearer goes to the private Worker; no redirects, cookies or cache', async () => {
  const blob = await loadHistoryVideo(uuid, signal, origin, session, async (url, init) => {
    assert.equal(url, `${origin}/qr-evidence/video/${uuid}`);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-session');
    return new Response('fixture', { headers: { 'Content-Type': 'video/webm' } });
  });
  assert.equal(blob.type, 'video/webm');
});

test('invalid identity, endpoint or session fails before any request', async () => {
  let requests = 0;
  const send = async () => { requests++; return new Response(); };
  for (const endpoint of ['', 'http://worker.invalid', `${origin}/path`, 'https://user@worker.invalid']) {
    await assert.rejects(loadHistoryVideo(uuid, signal, endpoint, session, send));
  }
  await assert.rejects(loadHistoryVideo(uuid, signal, origin, async () => null, send));
  await assert.rejects(loadHistoryVideo('../other', signal, origin, session, send));
  assert.equal(requests, 0);
});

test('denied, missing, empty and non-video responses never become media', async () => {
  for (const response of [new Response('private', { status: 403 }), new Response('', { status: 404 }),
    new Response('<html>'), new Response('', { headers: { 'Content-Type': 'video/mp4' } })]) {
    await assert.rejects(loadHistoryVideo(uuid, signal, origin, session, async () => response), /QR_HISTORY_UNAVAILABLE/);
  }
});
