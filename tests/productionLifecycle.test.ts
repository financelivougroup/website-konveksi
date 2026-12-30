import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import * as productionLifecycle from '../src/lib/productionLifecycle.ts';
import * as legacyLifecycle from '../src/lib/kanbanLifecycle.ts';
import { productionLifecycleSteps, canViewProductionLifecycleStep, resolveProductionLifecycleStage } from '../src/lib/productionLifecycle.ts';
import { loadStepTrail } from './stepTrailHarness.ts';

interface Element { type: unknown; props: Record<string, unknown> }
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (typeof element.type === 'function') return elements(element.type(element.props));
  return [element, ...elements(element.props.children)];
}
function renderStepper(props: Record<string, unknown>): Element[] {
  const exports: { LifecycleStepper?: (props: unknown) => unknown } = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Production/LifecycleStepper.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: (name: string) => {
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === '@/components/StepTrail') return { StepTrail: loadStepTrail() };
    if (name === '@/lib/productionLifecycle') return productionLifecycle;
    if (name === '@/lib/kanbanLifecycle') return legacyLifecycle;
    if (name === '@/lib/stageEditing') return { EDIT_ANY_STAGE: true };
    throw new Error(`Unexpected import ${name}`);
  } });
  assert.ok(exports.LifecycleStepper);
  return elements(exports.LifecycleStepper(props));
}
function buttons(props: Record<string, unknown>) {
  return renderStepper(props).filter(element => element.type === 'Button');
}

test('explicit lifecycle renders eight stages with history selection and no future locks', () => {
  const calls: unknown[] = [];
  const props = { lifecycleCurrent: 'RECEIVE', lifecycleSelected: 'COSTING', onLifecycleSelect: (stage: unknown) => calls.push(stage) };
  const steps = buttons(props);
  assert.deepEqual(steps.map(step => step.props['aria-label']), ['Request', 'Costing', 'Receive', 'Prepare', 'Cutting', 'Progress', 'Delivery', 'Completed']);
  assert.deepEqual(steps.map(step => step.props.disabled), [false, false, false, false, false, false, false, false]);
  assert.deepEqual(steps.filter(step => step.props['aria-current']).map(step => step.props['aria-label']), ['Costing']);
  for (const step of steps) (step.props.onClick as () => void)();
  assert.deepEqual(calls, ['REQUEST', 'COSTING', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED']);
});

test('board preview highlights the selected stage, not the earlier persisted stage', () => {
  const steps = buttons({ lifecycleCurrent: 'REQUEST', lifecycleSelected: 'COSTING', onLifecycleSelect: () => {} });
  assert.deepEqual(steps.filter(step => step.props['aria-current']).map(step => step.props['aria-label']), ['Costing']);
});

test('busy navigation disables all buttons and callback guards also block forced clicks', () => {
  let calls = 0;
  for (const props of [
    { lifecycleCurrent: 'COMPLETED', onLifecycleSelect: () => calls++ },
    { current: 'INVOICED', selected: 'NEW', onSelect: () => calls++ },
  ]) {
    const steps = buttons({ ...props, busy: true });
    assert.ok(steps.every(step => step.props.disabled === true));
    for (const step of steps) (step.props.onClick as () => void)();
  }
  assert.equal(calls, 0);
});

test('explicit lifecycle never derives from financial legacy status or calls legacy selection', () => {
  let legacyCalls = 0;
  const steps = buttons({ current: 'INVOICED', selected: 'INVOICED', onSelect: () => legacyCalls++, lifecycleCurrent: 'REQUEST', lifecycleSelected: 'COMPLETED' });
  assert.deepEqual(steps.filter(step => step.props['aria-current']).map(step => step.props['aria-label']), ['Request']);
  assert.deepEqual(steps.map(step => step.props.disabled), [false, false, false, false, false, false, false, false]);
  (steps[0].props.onClick as () => void)();
  assert.equal(legacyCalls, 0);
});

test('legacy callers retain four status steps and legacy callbacks', () => {
  const calls: unknown[] = [];
  const steps = buttons({ current: 'FINISHED', selected: 'NEW', onSelect: (stage: unknown) => calls.push(stage) });
  assert.deepEqual(steps.map(step => step.props['aria-label']), ['New', 'Progress', 'Completed', 'Invoiced']);
  assert.deepEqual(steps.map(step => step.props.disabled), [false, false, false, false]);
  for (const step of steps) (step.props.onClick as () => void)();
  assert.deepEqual(calls, ['NEW', 'PROGRESS', 'FINISHED', 'INVOICED']);
});

test('Production has eight physical stages and no financial invoice stage', () => {
  assert.deepEqual(productionLifecycleSteps.map(step => [step.status, step.label]), [
    ['REQUEST', 'Request'], ['COSTING', 'Costing'], ['RECEIVE', 'Receive'], ['PREPARE', 'Prepare'],
    ['CUTTING', 'Cutting'], ['PROGRESS', 'Progress'], ['DELIVERY', 'Delivery'], ['COMPLETED', 'Completed'],
  ]);
});

for (const [index, current] of ['REQUEST', 'COSTING', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED'].entries()) {
  test(`${current} allows history and concurrent shipment during production`, () => {
    assert.deepEqual(productionLifecycleSteps.map(step => canViewProductionLifecycleStep(current, step.status)),
      [0, 1, 2, 3, 4, 5, 6, 7].map(target => target <= index || (current === 'PROGRESS' && target === 6)));
  });
}

test('unknown and financial statuses fail closed', () => {
  for (const invalid of ['', 'NEW', 'FINISHED', 'INVOICED', 'request', 'UNKNOWN']) {
    assert.equal(canViewProductionLifecycleStep(invalid, 'REQUEST'), false);
    assert.equal(canViewProductionLifecycleStep('COMPLETED', invalid), false);
  }
});

test('selection uses the current snapshot and discards stale or future navigation', () => {
  assert.equal(resolveProductionLifecycleStage('COMPLETED', { current: 'PROGRESS', stage: 'DELIVERY' }), 'COMPLETED');
  assert.equal(resolveProductionLifecycleStage('COMPLETED', { current: 'DELIVERY', stage: 'DELIVERY' }), 'COMPLETED');
  assert.equal(resolveProductionLifecycleStage('DELIVERY', { current: 'DELIVERY', stage: 'PROGRESS' }), 'PROGRESS');
  assert.equal(resolveProductionLifecycleStage('CUTTING', null), 'CUTTING');
  assert.equal(resolveProductionLifecycleStage('CUTTING', { current: 'CUTTING', stage: 'RECEIVE' }), 'RECEIVE');
  // EDIT_ANY_STAGE aktif: pilihan tahap tidak lagi dibatasi tahap berjalan.
  assert.equal(resolveProductionLifecycleStage('PROGRESS', { current: 'CUTTING', stage: 'REQUEST' }), 'REQUEST');
  assert.equal(resolveProductionLifecycleStage('REQUEST', { current: 'REQUEST', stage: 'CUTTING' }), 'CUTTING');
});

test('Receive aktif mengikuti Prepare, pilihan riwayat dan edit tidak ikut berpindah', () => {
  assert.equal(resolveProductionLifecycleStage('PREPARE', { current: 'RECEIVE', stage: 'RECEIVE' }), 'PREPARE');
  assert.equal(resolveProductionLifecycleStage('PREPARE', { current: 'PREPARE', stage: 'RECEIVE' }), 'RECEIVE');
  assert.equal(resolveProductionLifecycleStage('PREPARE', { current: 'RECEIVE', stage: 'COSTING' }), 'COSTING');
});

test('stepper memakai satu baris penuh dengan label di samping bulatan', () => {
  const all = renderStepper({ lifecycleCurrent: 'CUTTING', lifecycleSelected: 'CUTTING' });
  const nav = all.find(element => element.type === 'nav');
  assert.ok(nav, 'nav stepper harus ada');
  const className = String(nav.props.className);
  assert.match(className, /flex/);
  assert.match(className, /w-full/);
  assert.match(className, /items-center/);
  assert.doesNotMatch(className, /max-w-/);
  // Satu garis penghubung di antara setiap pasangan tahap, bukan di ujung.
  const connectors = all.filter(element => element.props['aria-hidden'] === true);
  assert.equal(connectors.length, all.filter(element => element.type === 'Button').length - 1);
});