import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraftDiscussionId, DraftDiscussionQueue, confirmDiscussionInsert } from '../src/lib/draftDiscussion.ts';

test('draft message IDs work without secure-context randomUUID and are unique', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
  try {
    const ids = Array.from({ length: 1000 }, () => createDraftDiscussionId());
    assert.equal(new Set(ids).size, 1000);
    assert.ok(ids.every(id => /^DSC-[a-f0-9]{32}$/.test(id)));
  } finally {
    if (original) Object.defineProperty(globalThis.crypto, 'randomUUID', original);
    else Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
  }
});

test('local queue never writes before binding the actual saved code, and retains failures for retry', async () => {
  const calls: string[] = [];
  let fail = true;
  const queue = new DraftDiscussionQueue(async input => {
    calls.push(`${input.id}:${input.productNote}`);
    if (fail && input.body === 'second') throw new Error('offline');
  });
  queue.enqueue({ id: 'a', body: 'first', author: 'Owner', authorRole: 'owner', stage: 'general' });
  queue.enqueue({ id: 'b', body: 'second', author: 'Owner', authorRole: 'owner', stage: 'general' });
  await queue.flush();
  assert.deepEqual(calls, []);
  queue.bind('SERVER-002');
  await Promise.all([queue.flush(), queue.flush()]);
  assert.deepEqual(calls, ['a:SERVER-002', 'b:SERVER-002']);
  assert.equal(queue.pending.length, 1);
  fail = false;
  await queue.flush();
  assert.deepEqual(calls, ['a:SERVER-002', 'b:SERVER-002', 'b:SERVER-002']);
  assert.equal(queue.pending.length, 0);
  assert.throws(() => queue.bind('OTHER'));
});

test('ambiguous insert succeeds only after exact stable-ID readback, never by overwriting', async () => {
  const input = { id: 'stable', productNote: 'ACTUAL', body: 'hello', author: 'Owner', authorRole: 'owner', stage: 'general' as const };
  const row = { ...input, createdAt: '2026-11-07' };
  assert.deepEqual(await confirmDiscussionInsert(input, async () => { throw new Error('timeout'); }, async () => row), row);
  await assert.rejects(confirmDiscussionInsert(input, async () => { throw new Error('duplicate'); }, async () => ({ ...row, productNote: 'OTHER' })), /collision/);
  for (const mismatch of [{ id: 'other' }, { body: 'other' }, { author: 'other' }, { authorRole: 'staff' }, { stage: 'sewing' as const }]) {
    await assert.rejects(confirmDiscussionInsert(input, async () => { throw new Error('duplicate'); }, async () => ({ ...row, ...mismatch })), /collision/);
  }
  await assert.rejects(confirmDiscussionInsert(input, async () => { throw new Error('timeout'); }, async () => null), /timeout/);
});

test('in-flight queue drains newly enqueued messages once without rebinding', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ids: string[] = [];
  const queue = new DraftDiscussionQueue(async input => { ids.push(input.id); if (input.id === 'first') await gate; });
  const message = { body: 'message', author: 'Owner', authorRole: 'owner', stage: 'general' as const };
  queue.enqueue({ ...message, id: 'first' });
  queue.bind('ACTUAL');
  const first = queue.flush();
  queue.enqueue({ ...message, id: 'second' });
  const second = queue.flush();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(ids, ['first', 'second']);
  assert.equal(queue.pending.length, 0);
});
