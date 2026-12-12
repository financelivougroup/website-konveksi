import assert from 'node:assert/strict';
import test from 'node:test';
import { lifecycleSteps, canViewLifecycleStep, resolveLifecycleStage } from '../src/lib/kanbanLifecycle.ts';

test('selection resets for another card or changed actual status', () => {
  assert.equal(resolveLifecycleStage('PROGRESS', null), 'PROGRESS');
  assert.equal(resolveLifecycleStage('FINISHED', { current: 'PROGRESS', stage: 'NEW' }), 'FINISHED');
  assert.equal(resolveLifecycleStage('NEW', { current: 'NEW', stage: 'INVOICED' }), 'NEW');
  assert.equal(resolveLifecycleStage('INVOICED', { current: 'INVOICED', stage: 'NEW' }), 'NEW');
});

test('lifecycle maps Completed to FINISHED without changing production statuses', () => {
  assert.deepEqual(lifecycleSteps.map(step => [step.status, step.label]), [
    ['NEW', 'New'], ['PROGRESS', 'Progress'], ['FINISHED', 'Completed'], ['INVOICED', 'Invoiced'],
  ]);
});
for (const [index, status] of ['NEW', 'PROGRESS', 'FINISHED', 'INVOICED'].entries()) {
  test(`${status} permits only current and earlier viewing stages`, () => {
    assert.deepEqual(lifecycleSteps.map(step => canViewLifecycleStep(status, step.status)),
      lifecycleSteps.map((_, stepIndex) => stepIndex <= index));
  });
}
