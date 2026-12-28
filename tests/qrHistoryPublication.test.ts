import assert from 'node:assert/strict';
import test from 'node:test';
import { readHistoryPublication } from '../src/services/qrCustomerPublish.ts';

const reservation = '12345678-1234-4123-8123-123456789abc';
const token = '22345678-1234-4123-8123-123456789abc';
const pending = { reservationId: reservation, serial: 1, status: 'pending', productToken: token };

test('history lookup is read-only and bound to the selected finishing reservation', async () => {
  const result = await readHistoryPublication(reservation, async (name, args) => {
    assert.equal(name, 'qr_history_publication');
    assert.deepEqual(args, { p_reservation_id: reservation });
    return { data: pending, error: null };
  });
  assert.deepEqual(result, pending);
  for (const status of ['published', 'expired', 'revoked']) {
    const data = { ...pending, status, productToken: null };
    assert.deepEqual(await readHistoryPublication(reservation, async () => ({ data, error: null })), data);
  }
});

test('missing, mismatched and unauthorized results never enable publishing', async () => {
  for (const data of [null, {}, { ...pending, reservationId: token }, { ...pending, serial: 0 },
    { ...pending, productToken: null }, { ...pending, status: 'revoked' }, { ...pending, status: 'other' }]) {
    assert.equal(await readHistoryPublication(reservation, async () => ({ data, error: null })), null);
  }
  assert.equal(await readHistoryPublication(reservation, async () => ({ data: pending, error: {} })), null);
  assert.equal(await readHistoryPublication(reservation, async () => { throw Error(); }), null);
});
