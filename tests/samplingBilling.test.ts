import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSamplingInvoiceDraft } from '../src/lib/samplingBilling.ts';
import type { SamplingBillingCandidate, SamplingBillingPanelProps } from '../src/types/samplingBilling.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';

const candidate: SamplingBillingCandidate = {
  attemptId: 'attempt-1', requestId: 'request-1', sampleCode: 'S-1', clientId: 'client-1', amountRupiah: 150000, billed: false,
};

test('combines explicit attempt charges across sample codes for one client without tax or discount', () => {
  const lines = [candidate, { ...candidate, attemptId: 'attempt-2', requestId: 'request-2', sampleCode: 'S-2', amountRupiah: 75000 }];
  const before = structuredClone(lines);
  const draft = buildSamplingInvoiceDraft(lines);
  assert.deepEqual(draft, {
    clientId: 'client-1', totalRupiah: 225000,
    items: lines.map(({ attemptId, requestId, sampleCode, amountRupiah }) => ({ attemptId, requestId, sampleCode, amountRupiah })),
  });
  assert.deepEqual(lines, before);
  assert.notEqual(draft.items[0], lines[0]);
});

test('rejects empty, duplicate, already billed, mixed-client and malformed attempt selections', () => {
  assert.throws(() => buildSamplingInvoiceDraft([]), /Pilih/);
  assert.throws(() => buildSamplingInvoiceDraft([candidate, candidate]), /duplikat/);
  assert.throws(() => buildSamplingInvoiceDraft([{ ...candidate, billed: true }]), /ditagih/);
  assert.throws(() => buildSamplingInvoiceDraft([candidate, { ...candidate, attemptId: 'other', clientId: 'other' }]), /client/);
  for (const field of ['attemptId', 'requestId', 'sampleCode', 'clientId']) {
    assert.throws(() => buildSamplingInvoiceDraft([{ ...candidate, [field]: ' ' }]), /Identitas/);
  }
});

test('requires positive safe integer rupiah and rejects unsafe totals', () => {
  for (const amountRupiah of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => buildSamplingInvoiceDraft([{ ...candidate, amountRupiah }]), /rupiah/);
  }
  assert.equal(buildSamplingInvoiceDraft([{ ...candidate, amountRupiah: Number.MAX_SAFE_INTEGER }]).totalRupiah, Number.MAX_SAFE_INTEGER);
  assert.throws(() => buildSamplingInvoiceDraft([
    { ...candidate, amountRupiah: Number.MAX_SAFE_INTEGER }, { ...candidate, attemptId: 'other', amountRupiah: 1 },
  ]), /Total/);
});

interface Element { type: unknown; props: Record<string, unknown> }
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function harness(overrides: Partial<SamplingBillingPanelProps> = {}) {
  const states: unknown[] = [];
  let cursor = 0;
  const exports: Record<string, (props: SamplingBillingPanelProps) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingBillingPanel.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Error, require: (name: string) => {
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'react') return {
      useId: () => 'billing',
      useState: (initial: unknown) => { const i = cursor++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
      useRef: (initial: unknown) => { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
    };
    if (name === '@/lib/samplingBilling') return { buildSamplingInvoiceDraft };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    throw new Error(`Unexpected IO/import ${name}`);
  } });
  const props: SamplingBillingPanelProps = { candidates: [candidate], role: 'owner', pending: false, onIssue() {}, ...overrides };
  return { props, render: () => { cursor = 0; return exports.SamplingBillingPanel(props); } };
}
function control(tree: Element, type: string, label?: string) {
  const result = elements(tree).find(item => item.type === type && (!label || item.props['aria-label'] === label));
  assert.ok(result, `${type} ${label ?? ''} exists`);
  return result;
}
function select(tree: Element, attemptId = candidate.attemptId) {
  (control(tree, 'Checkbox', `Pilih ${attemptId}`).props.onCheckedChange as (checked: boolean) => void)(true);
}
function issue(tree: Element) { (control(tree, 'Button').props.onClick as () => void)(); }

test('panel explicitly issues manual amounts, guards double click and awaits authoritative readback', async () => {
  const calls: unknown[] = [];
  const { render } = harness({ onIssue: draft => { calls.push(draft); } });
  assert.equal(calls.length, 0);
  assert.equal(control(render(), 'Button').props.disabled, true);
  select(render());
  (control(render(), 'Input', `Nominal rupiah ${candidate.attemptId}`).props.onChange as (event: unknown) => void)({ target: { value: '200000' } });
  issue(render()); issue(render());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as { totalRupiah: number }).totalRupiah, 200000);
  assert.match(text(render()), /belum.*lunas/i);
  assert.equal(control(render(), 'Button').props.disabled, true);
});

test('panel blocks unauthorized and pending actions even when handlers are invoked', () => {
  for (const overrides of [{ role: 'inventory' as const }, { role: 'staff' as const }, { role: 'supervisor' as const }, { pending: true }]) {
    let calls = 0;
    const { render } = harness({ ...overrides, onIssue: () => { calls++; } });
    select(render()); issue(render());
    assert.equal(calls, 0);
    assert.equal(control(render(), 'Button').props.disabled, true);
    assert.equal(control(render(), 'Input', `Nominal rupiah ${candidate.attemptId}`).props.disabled, true);
  }
});

test('panel surfaces callback failure and can retry without inventing invoice records', async () => {
  let calls = 0;
  const { render } = harness({ role: 'finance', onIssue: async () => { calls++; throw new Error('Server unavailable'); } });
  select(render()); issue(render());
  await new Promise(resolve => setImmediate(resolve));
  assert.match(text(render()), /Server unavailable/);
  control(render(), 'Alert');
  assert.equal(control(render(), 'Button').props.disabled, false);
  issue(render());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
});

test('panel hides only the recovered callback error after parent readback bills every failed attempt', async () => {
  let calls = 0;
  const other = { ...candidate, attemptId: 'attempt-2' };
  const { props, render } = harness({ candidates: [candidate, other], onIssue: async () => {
    calls++;
    throw new Error('Initial issue failed');
  } });
  select(render()); select(render(), other.attemptId); issue(render());
  await new Promise(resolve => setImmediate(resolve));
  assert.match(text(control(render(), 'Alert')), /Initial issue failed/);
  (control(render(), 'Checkbox', `Pilih ${other.attemptId}`).props.onCheckedChange as (checked: boolean) => void)(false);

  // Changed selection, refreshes and partial billing cannot resolve the failed payload.
  for (const candidates of [
    [{ ...candidate }, { ...other }, { ...candidate, attemptId: 'unrelated', billed: true }],
    [{ ...candidate, billed: true }],
    [{ ...candidate, billed: true }, other],
  ]) {
    Object.assign(props, { candidates });
    assert.match(text(control(render(), 'Alert')), /Initial issue failed/);
  }
  Object.assign(props, { candidates: [{ ...candidate, billed: true }, { ...other, billed: true }], error: 'Current parent error' });
  assert.doesNotMatch(text(render()), /Initial issue failed/);
  assert.equal(text(control(render(), 'Alert')), 'Current parent error');
  assert.equal(control(render(), 'Button').props.disabled, true);
  Object.assign(props, { error: '' });
  assert.equal(elements(render()).some(item => item.type === 'Alert'), false);
  assert.equal(calls, 1, 'parent recovery must not reissue through the panel');
});

test('panel revalidates changed candidates, billed state, mixed clients, duplicates and invalid manual amounts', () => {
  let calls = 0;
  const { props, render } = harness({ onIssue: () => { calls++; } });
  select(render());
  for (const raw of ['', '0', '-1', '1.5', '1e3', '9007199254740992']) {
    (control(render(), 'Input', `Nominal rupiah ${candidate.attemptId}`).props.onChange as (event: unknown) => void)({ target: { value: raw } });
    assert.equal(control(render(), 'Button').props.disabled, true);
    issue(render());
  }
  (control(render(), 'Input', `Nominal rupiah ${candidate.attemptId}`).props.onChange as (event: unknown) => void)({ target: { value: '150000' } });
  const cases = [
    [], [{ ...candidate, billed: true }], [candidate, candidate],
    [candidate, { ...candidate, attemptId: 'other', clientId: 'other-client' }],
  ];
  for (const candidates of cases) {
    Object.assign(props, { candidates });
    if (candidates.some(item => item.attemptId === 'other')) select(render(), 'other');
    assert.equal(control(render(), 'Button').props.disabled, true);
    issue(render());
  }
  assert.equal(calls, 0);
});
