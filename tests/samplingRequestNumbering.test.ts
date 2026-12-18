import test from 'node:test';
import assert from 'node:assert/strict';
import { samplingAttemptNumber } from '../src/lib/sampling.ts';

test('Attempt displays actual attempt sequence, never concurrency revision or a fabricated first attempt', () => {
  assert.equal(samplingAttemptNumber(null), 'Belum ada attempt');
  assert.equal(samplingAttemptNumber({ sequence: 1 }), '1');
  assert.equal(samplingAttemptNumber({ sequence: 2 }), '2');
  assert.equal(samplingAttemptNumber({ sequence: 100 }), '100');
  assert.equal(samplingAttemptNumber({ sequence: 0 }), 'Tidak tersedia');
  assert.equal(samplingAttemptNumber({ sequence: 1.5 }), 'Tidak tersedia');
});
test('product attempt suffix wins over local sequence; gaps are never guessed', () => {
  const code = 'SMPL_CSC-14_AT-8';
  const first = { sequence: 1 };
  const latest = { sequence: 2 };
  assert.equal(samplingAttemptNumber(first, code), '8');
  assert.equal(samplingAttemptNumber(latest, code, [first, latest]), '8');
  assert.equal(samplingAttemptNumber({ ...first, sampleCode: 'SMPL_CSC-14_AT-3' }, code, [first, latest]), '3');
  assert.equal(samplingAttemptNumber(first, code, [first, latest]), 'Tidak tersedia');
  assert.equal(samplingAttemptNumber(first, 'SMPL_CSC-14_AT-2', [first, latest]), '1');
  assert.equal(samplingAttemptNumber(first, 'SMP-123', [first, latest]), '1');
});
