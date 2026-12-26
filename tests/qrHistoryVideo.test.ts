import assert from 'node:assert/strict';
import test from 'node:test';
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
