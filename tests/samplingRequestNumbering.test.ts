import test from 'node:test';
import assert from 'node:assert/strict';
import { samplingAttemptVersion } from '../src/lib/sampling.ts';

test('Version displays actual attempt sequence, never concurrency revision or a fabricated first attempt', () => {
  assert.equal(samplingAttemptVersion(null), 'Belum ada attempt');
  assert.equal(samplingAttemptVersion({ sequence: 1 }), '01');
  assert.equal(samplingAttemptVersion({ sequence: 2 }), '02');
  assert.equal(samplingAttemptVersion({ sequence: 100 }), '100');
  assert.equal(samplingAttemptVersion({ sequence: 0 }), 'Tidak tersedia');
  assert.equal(samplingAttemptVersion({ sequence: 1.5 }), 'Tidak tersedia');
});
