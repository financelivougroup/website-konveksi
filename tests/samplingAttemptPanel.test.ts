import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import * as React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { createSamplingRequest, startSamplingAttempt, recordSamplingDecision, saveSamplingBomDraft, confirmSamplingBom } from '../src/lib/sampling.ts';
import * as samplingFormErrors from '../src/lib/samplingFormErrors.ts';
import type { SamplingRequest } from '../src/types/sampling.ts';
import { renderSamplingMediaField } from './samplingMediaHarness.ts';

// Stub for AppDatePicker in this DOM-less harness: renders an Input whose
// typed text is the dd/MM/yyyy display of the controlled ISO value, and whose
// change forwards a real 'YYYY-MM-DD' string to the parent handler.
function renderAppDatePickerStub(props: Record<string, unknown>) {
  const iso = String(props.value ?? props.defaultValue ?? '');
  const display = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
  return jsxRuntime.jsx('Input', {
    id: props.id, type: 'text', value: display, disabled: props.disabled, required: props.required,
    'aria-required': props.required, 'aria-label': props['aria-label'],
    onChange: (event: { target: { value: string } } | string) => {
      const text = typeof event === 'string' ? event : event.target.value;
      const onChange = props.onChange as ((value: string) => void) | undefined;
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) { onChange?.(text); return; }
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
      if (match) { onChange?.(`${match[3]}-${match[2]}-${match[1]}`); return; }
      onChange?.(text);
    },
  } as Record<string, unknown>);
}

// Exercise the real component's rendered public controls; no Auth, services or network.
function harness(request: SamplingRequest, overrides: Record<string, unknown> = {}, catalog: unknown[] = []) {
  const states: unknown[] = [];
  let cursor = 0;
  const domainExports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/sampling.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: domainExports });
  const exports: Record<string, (props: unknown) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingAttemptPanel.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Error, require: (name: string) => {
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'lucide-react') return { History: 'History' };
    if (name === 'react') return {
      useId: () => 'test',
      useEffect: (effect: () => void) => { const index = cursor++; if (!(index in states)) { states[index] = true; effect(); } },
      useState: (initial: unknown) => { const index = cursor++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
      useRef: (initial: unknown) => { const index = cursor++; if (!(index in states)) states[index] = { current: initial }; return states[index]; },
    };
    if (name === '@/lib/sampling') return domainExports;
    if (name === '@/lib/tableStyles') return { BOM_TABLE: 'bom-table', BOM_TABLE_CARD: 'bom-card', BOM_TABLE_CONTENT: 'p-0' };
    if (name === '@/services/samplingMedia') return { samplingMediaUrl: () => null, uploadSamplingMedia: overrides.uploadSamplingMedia ?? (async () => ({ data: null, error: new Error('503 Sampling upload unavailable') })) };
    if (name === '@/services/materialCatalog') return { list: async () => ({ data: catalog, error: null }) };
    if (name === '@/lib/draftDiscussion') return { createDraftDiscussionId: () => 'local-safe-id' };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    if (name === './SamplingMediaField') return { SamplingMediaField: renderSamplingMediaField };
    if (name === '@/components/AppDatePicker') return { AppDatePicker: renderAppDatePickerStub };
    throw new Error(`Unexpected import ${name}`);
  } });
  const props = { request, role: 'owner', pending: false, onStartAttempt() {}, onDecision() {}, onSaveBom() {}, onConfirmBom() {}, ...overrides };
  return () => {
    cursor = 0;
    const wrapper = exports.SamplingAttemptPanel(props);
    return wrapper ? (wrapper.type as (props: unknown) => Element)(wrapper.props) : null as unknown as Element;
  };
}
interface Element { type: unknown; props: Record<string, unknown> }
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (element.type === renderSamplingMediaField) return elements(renderSamplingMediaField(element.props));
  if (element.type === renderAppDatePickerStub) return elements(renderAppDatePickerStub(element.props));
  return [element, ...elements(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node && typeof (node as Element).type === 'function') return text(((node as Element).type as (props: unknown) => unknown)((node as Element).props));
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function button(tree: Element, label: string) {
  const result = elements(tree).find(item => item.type === 'Button' && text(item).includes(label));
  assert.ok(result, `Button ${label} exists`);
  return result;
}
function click(element: Element) { (element.props.onClick as () => void)(); }
const audit = { recordedBy: 'account-id', recordedAt: '2026-11-07T01:00:00Z', clientReportedDate: '2026-11-07', note: 'Reason', evidenceRef: null };
const initial = createSamplingRequest({ id: 'req', sampleCode: 'S-1', clientId: 'client', product: 'Product' });
const progress = startSamplingAttempt(initial, { expectedRevision: 0, attemptId: 'attempt' });
// Legacy approved Waiting fixtures retain their old revisions; decisions now require Waiting.
const waiting = { ...progress, stage: 'WAITING_CONFIRMATION' as const, attempts: progress.attempts.map(attempt => ({ ...attempt, stage: 'WAITING_CONFIRMATION' as const })) };
const approved = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'APPROVED', audit });
const saved = saveSamplingBomDraft(approved, { expectedRevision: 2, attemptId: 'attempt', expectedBomRevision: 0, materialSource: 'CLIENT', lines: [{ id: 'line', category: 'Fabric', materialId: 'fabric', quantity: 1.5, unit: 'm' }] });

test('saved stage facts use labeled readonly normal Inputs in historical, restricted and Completed views', () => {
  const completed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  const request = { ...completed, attempts: completed.attempts.map(attempt => ({ ...attempt, completionDate: '2026-11-13', polaMaster: 'Pattern Progress Waiting Confirmation Completed' })) };
  for (const viewStage of ['PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']) {
    for (const pending of [false, true]) {
      const tree = harness(request, { viewStage, pending })();
      const expected = viewStage === 'PROGRESS' ? [['completion-date', '2026-11-13']] : [['pola-master', 'Pattern Progress Waiting Confirmation Completed'], ['decision', 'Approved'], ['source', 'Client'], ...(viewStage === 'COMPLETED' ? [['completion-date', '2026-11-13']] : [])];
      for (const [suffix, value] of expected) {
        const input = elements(tree).find(item => item.type === 'Input' && item.props.id === `test-${suffix}`);
        assert.ok(input, suffix); assert.equal(input.props.value, value); assert.equal(input.props.readOnly, true);
        assert.ok(!input.props.disabled); assert.equal(input.props.onChange, undefined);
        assert.ok(elements(tree).some(item => item.type === 'Label' && item.props.htmlFor === input.props.id));
      }
    }
  }
  for (const [current, viewStage, suffixes] of [[progress, 'PROGRESS', ['completion-date']], [waiting, 'WAITING_CONFIRMATION', ['pola-master', 'decision', 'source']]] as const) {
    const tree = harness(current, { role: 'staff', viewStage })();
    for (const suffix of suffixes) {
      const input = elements(tree).find(item => item.type === 'Input' && item.props.id === `test-${suffix}`);
      assert.ok(input); assert.equal(input.props.value, '—'); assert.equal(input.props.readOnly, true); assert.ok(!input.props.disabled);
    }
  }
});

test('review and completion fields render exactly the standard Kode Client Input classes in editable and historical views', () => {
  function loadComponent(path: string, dependencies: Record<string, unknown>) {
    const exports: Record<string, unknown> = {};
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { exports, require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name in dependencies) return dependencies[name];
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      throw new Error(`Unexpected import ${name}`);
    } });
    return exports;
  }
  const { Input } = loadComponent('../src/components/ui/input.tsx', {
    react: React, '@/lib/utils': { cn: (...values: Parameters<typeof clsx>) => twMerge(clsx(...values)) },
  }) as { Input: { render: (props: Record<string, unknown>, ref: null) => Element } };
  const { SamplingRequestDetailsForm } = loadComponent('../src/components/Sampling/SamplingRequestDetailsForm.tsx', {
    react: { useState: (value: unknown) => [value, () => {}], useEffect: () => {} },
    '@/lib/sampling': { samplingAttemptVersion: () => '1' },
    '@/lib/samplingFormErrors': samplingFormErrors,
    '@/services/materialCatalog': {}, './SamplingMediaField': { SamplingMediaField: renderSamplingMediaField },
  }) as { SamplingRequestDetailsForm: (props: unknown) => Element };
  const reference = elements(SamplingRequestDetailsForm({ value: { materials: [], materialSource: 'CLIENT' }, disabled: true, clientCode: '001-LVU', onChange() {} }))
    .find(item => item.props.id === 'sampling-client-code')!;
  assert.ok(reference);
  const referenceClass = Input.render(reference.props, null).props.className;
  const completed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const [request, overrides] of [[progress, {}], [progress, { role: 'staff' }], [completed, { viewStage: 'PROGRESS' }], [completed, { viewStage: 'COMPLETED' }]] as const) {
    const tree = harness(request, overrides)();
    for (const suffix of ['-review-attempt', '-review-version', '-completion-date']) {
      const field = elements(tree).find(item => item.type === 'Input' && String(item.props.id).endsWith(suffix));
      assert.ok(field, suffix);
      assert.equal(Input.render(field.props, null).props.className, referenceClass, `${suffix} matches real Kode Client Input`);
    }
  }
});

test('concise provenance replaces screenshot metadata and history without losing saved facts or guards', () => {
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit: { ...audit, note: 'Saved confirmation', evidenceRef: 'saved-reference' } });
  const request = { ...confirmed, attempts: confirmed.attempts.map(attempt => ({ ...attempt, workNote: 'Saved work', progressRecordedBy: 'recorder-uuid', progressRecordedAt: audit.recordedAt, evidenceWaivedForTesting: true, evidenceWaivedBy: 'waiver-uuid', evidenceWaivedAt: audit.recordedAt })) };
  const before = JSON.stringify(request);
  for (const viewStage of ['PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']) {
    const tree = harness(request, { viewStage })();
    const content = text(tree);
    assert.equal(content.split('Tanpa bukti (testing)').length - 1, viewStage === 'WAITING_CONFIRMATION' ? 0 : 1);
    for (const removed of ['Tanggal dari client:', 'Dicatat oleh', 'recorder-uuid', 'waiver-uuid', audit.recordedBy, audit.recordedAt, 'Riwayat tahap', 'BOM terkonfirmasi', 'Riwayat revisi BOM tersimpan', 'Attempt 1 · BOM revisi', 'Belum ada bukti tersimpan. Memilih file saja tidak cukup untuk mengirim.']) assert.ok(!content.includes(removed), removed);
    assert.equal(elements(tree).some(item => item.type === 'details'), false);
    assert.equal(elements(tree).filter(item => (item.type === 'Button' && !item.props.disabled) || (item.type === 'Input' && !item.props.readOnly && !item.props.disabled)).length, 0);
    if (viewStage !== 'PROGRESS') {
      assert.ok(content.includes('Saved confirmation'));
      assert.ok(content.includes('saved-reference'));
      assert.ok(content.includes('Reason'));
      assert.ok(content.includes('fabric'));
    } else assert.ok(elements(tree).some(item => item.type === 'Textarea' && item.props.value === 'Saved work' && item.props.readOnly));
  }
  assert.equal(JSON.stringify(request), before);
});

test('Waiting omits redundant BOM explanations while preserving saved values, controls and warnings', () => {
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const request of [waiting, approved, saved, confirmed]) {
    for (const role of ['owner', 'staff']) {
      const tree = harness(request, { role, viewStage: 'WAITING_CONFIRMATION', error: 'Retry required' })();
      const content = text(tree);
      for (const explanation of ['Belum diketahui (legacy)', 'Belum ada revisi tersimpan', 'Kuantitas untuk satu pakaian, tanpa konversi unit otomatis.', 'Belum ada material BOM.', 'Dicatat secara internal. Identitas pencatat dan waktu rekam ditentukan oleh server.']) {
        assert.ok(!content.includes(explanation), explanation);
      }
      assert.ok(content.includes('Retry required'));
      assert.ok(content.includes('Pola Master'));
      assert.ok(content.includes('Keputusan client'));
      if (request === saved || request === confirmed) {
        assert.ok(content.includes('MaterialQtySatuan'));
        assert.ok(!content.includes('Attempt 1 · BOM revisi 1 · CLIENT'));
        assert.ok(elements(tree).some(item => (item.props.audit as typeof audit | undefined)?.recordedBy === audit.recordedBy));
      }
    }
  }
  const editable = harness(saved)();
  assert.ok(elements(editable).some(item => item.type === 'Select' && item.props.value === 'CLIENT'));
  assert.ok(elements(editable).some(item => item.props['aria-label'] === 'Kategori baris 1'));
  assert.ok(elements(editable).some(item => item.props['aria-label'] === 'Qty per pcs baris 1' && item.props.value === 1.5));
  button(editable, 'Konfirmasi BOM revisi 1');
  const waived = { ...waiting, attempts: waiting.attempts.map(attempt => ({ ...attempt, evidenceWaivedForTesting: true, evidenceWaivedBy: 'tester', evidenceWaivedAt: audit.recordedAt })) };
  const waivedTree = harness(waived)();
  assert.ok(!text(waivedTree).includes('Tanpa bukti (testing)'));
  assert.ok(!text(waivedTree).includes('Bukti Pengerjaan Sampel (Foto/Video)'));
  assert.ok(text(waivedTree).includes('Proof Pola'));
  assert.ok(text(waivedTree).includes('Tanggal dari client (wajib)'));
  assert.ok(!text(waivedTree).includes('Catatan Penerimaan Sampel / alasan penolakan'));
});

test('Rejected Completed omits BOM while approved Completed retains saved BOM explanations', () => {
  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'REJECTED', audit });
  const empty = text(harness(rejected)());
  assert.ok(!empty.includes('Belum diketahui (legacy)'));
  assert.ok(!empty.includes('Belum ada revisi tersimpan'));
  assert.ok(!empty.includes('Belum ada material BOM.'));
  assert.equal(elements(harness(rejected)()).some(item => item.props['aria-label'] === 'BOM per pcs'), false);
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  // Baris "Revisi tersimpan … Kuantitas untuk satu pakaian…" dihapus atas permintaan user.
  assert.ok(!text(harness(confirmed)()).includes('Kuantitas untuk satu pakaian'));
});

test('approved Waiting shows BOM table before rows and requires explicit source before adding blank materials', () => {
  const render = harness(approved);
  const section = elements(render()).find(item => item.props['aria-label'] === 'BOM per pcs');
  assert.ok(section);
  assert.equal(text(elements(section).find(item => item.type === 'h3')), 'BOM');
  assert.equal(elements(section).filter(item => item.type === 'Table').length, 1);
  assert.deepEqual(elements(section).filter(item => item.type === 'TableHead').map(text), ['Kategori', 'Material', 'Qty', 'Satuan', 'Aksi']);
  assert.equal(button(render(), 'Tambah material').props.disabled, true);
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, true);
  const source = elements(render()).find(item => item.type === 'Select' && item.props.value === '');
  assert.ok(source);
  (source.props.onValueChange as (value: string) => void)('CLIENT');
  assert.equal(button(render(), 'Tambah material').props.disabled, false);
  click(button(render(), 'Tambah material'));
  const fields = elements(render());
  for (const label of ['Kategori baris 1', 'Material ID baris 1', 'Qty per pcs baris 1', 'Unit baris 1']) {
    assert.equal(fields.find(item => item.props['aria-label'] === label)?.props.value, '');
  }
  const row = fields.find(item => item.type === 'TableRow' && elements(item).some(child => child.props['aria-label'] === 'Kategori baris 1'));
  assert.ok(row);
  const cells = elements(row).filter(item => item.type === 'TableCell');
  assert.equal(cells.length, 5);
  for (const [index, label] of ['Kategori baris 1', 'Material ID baris 1', 'Qty per pcs baris 1', 'Unit baris 1', 'Hapus BOM baris 1'].entries()) {
    assert.ok(elements(cells[index]).some(item => item.props['aria-label'] === label), `${label} has its own column`);
  }
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, true);
  const remove = elements(render()).find(item => item.props['aria-label'] === 'Hapus BOM baris 1');
  assert.ok(remove);
  click(remove);
  assert.equal(elements(render()).filter(item => item.type === 'Table').length, 1);
  assert.equal(elements(render()).some(item => item.props['aria-label'] === 'Kategori baris 1'), false);
});

test('saved historical and completed BOM tables retain values without edit controls', () => {
  const completed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const viewStage of ['WAITING_CONFIRMATION', 'COMPLETED']) {
    const tree = harness(completed, { viewStage })();
    const table = elements(tree).find(item => item.type === 'Table');
    assert.ok(table);
    assert.ok(text(table).includes('Fabric'));
    assert.ok(text(table).includes('fabric'));
    assert.ok(text(table).includes('1.5'));
    assert.equal(elements(table).some(item => item.type === 'Input' || item.type === 'Button'), false);
  }
});

test('Konveksi picker uses active master records and snapshots category/unit without editable manual fields', async () => {
  const source = structuredClone(saved);
  Object.assign(source.attempts[0].bomRevisions[0], { materialSource: 'KONVEKSI' });
  const calls: unknown[][] = [];
  const render = harness(source, { onSaveBom: (...args: unknown[]) => { calls.push(args); } }, [
    { id: 'catalog', materialId: 'MASTER', name: 'Master fabric', category: 'Kain', unit: 'yard', active: true },
    { id: 'inactive', materialId: 'INACTIVE', name: 'Old', category: 'Old', unit: 'm', active: false },
  ]);
  render();
  await new Promise(resolve => setImmediate(resolve));
  const items = elements(render()).filter(item => item.type === 'CommandItem');
  assert.equal(items.length, 1);
  (items[0].props.onSelect as () => void)();
  const tree = render();
  assert.equal(elements(tree).some(item => item.type === 'Input' && ['Kategori baris 1', 'Unit baris 1', 'Material ID baris 1'].includes(String(item.props['aria-label']))), false);
  assert.ok(text(tree).includes('Kain'));
  assert.ok(text(tree).includes('yard'));
  click(button(tree, 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'KONVEKSI');
  assert.equal((calls[0][0] as { category: string }[])[0].category, 'Kain');
});

test('source switch requires explicit destructive confirmation, clears rows and never reinterprets manual data', () => {
  const render = harness(saved);
  const select = elements(render()).find(item => item.type === 'Select' && item.props.value === 'CLIENT');
  assert.ok(select);
  (select.props.onValueChange as (value: string) => void)('KONVEKSI');
  assert.ok(elements(render()).some(item => item.props['aria-label'] === 'Kategori baris 1'));
  const confirm = elements(render()).find(item => item.type === 'AlertDialogAction');
  assert.ok(confirm);
  click(confirm);
  assert.equal(elements(render()).some(item => item.props['aria-label'] === 'Kategori baris 1'), false);
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, true);
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, true);
});

test('legacy source is unknown and cannot be saved as a new draft without explicit source/category', () => {
  const legacy = structuredClone(saved);
  const revision = legacy.attempts[0].bomRevisions[0];
  Reflect.deleteProperty(revision, 'materialSource');
  Reflect.deleteProperty(revision.lines[0], 'category');
  const render = harness(legacy);
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, true);
  assert.ok(!text(render()).includes('legacy'));
  assert.ok(elements(render()).some(item => item.type === 'Select' && item.props.value === ''));
});

test('selected stages show distinct content and historical stages are read-only', () => {
  const requestView = harness(saved, { viewStage: 'REQUEST' })();
  assert.equal(requestView, null);
  assert.equal(elements(requestView).filter(item => item.type === 'Button' || item.type === 'Input').length, 0);
  assert.equal(elements(requestView).some(item => item.props['aria-label'] === 'Review attempt sebelumnya'), false);
  const progressView = harness(saved, { viewStage: 'PROGRESS' })();
  assert.ok(elements(progressView).some(item => item.props['aria-label'] === 'Review attempt sebelumnya'));
  assert.ok(elements(progressView).some(item => item.props.value === 'Belum ada attempt sebelumnya'));
  assert.equal(elements(progressView).some(item => item.props['aria-label'] === 'BOM per pcs'), false);
  assert.equal(elements(progressView).filter(item => (item.type === 'Button' && !item.props.disabled) || (item.type === 'Input' && !item.props.readOnly && !item.props.disabled)).length, 0);
  const waitingView = harness(saved, { viewStage: 'WAITING_CONFIRMATION' })();
  assert.ok(elements(waitingView).some(item => item.props['aria-label'] === 'BOM per pcs'));
  assert.equal(elements(waitingView).some(item => item.props['aria-label'] === 'Review attempt sebelumnya'), false);
  button(waitingView, 'Konfirmasi BOM');
  const completed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  assert.ok(!text(harness(completed, { viewStage: 'COMPLETED' })()).includes('BOM terkonfirmasi'));
  const historicalBom = harness(completed, { viewStage: 'WAITING_CONFIRMATION' })();
  assert.equal(elements(historicalBom).filter(item => (item.type === 'Button' && !item.props.disabled) || (item.type === 'Input' && !item.props.readOnly && !item.props.disabled)).length, 0);
  const deniedFuture = harness(initial, { viewStage: 'COMPLETED' })();
  assert.ok(elements(deniedFuture).some(item => item.props['aria-label'] === 'Identitas request'));
});

test('attempt starts only manually; duplicate clicks are guarded and rejected callbacks surface accessibly', async () => {
  let calls = 0;
  const render = harness(initial, { onStartAttempt: async () => { calls++; throw new Error('Server unavailable'); } });
  assert.equal(calls, 0);
  click(button(render(), 'Mulai attempt baru'));
  click(button(render(), 'Mulai attempt baru'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.ok(text(render()).includes('Server unavailable'));
  assert.ok(elements(render()).some(item => item.type === 'Alert'));
});

test('rejection completes without BOM and next attempt remains manual', () => {
  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'REJECTED', audit });
  const tree = harness(rejected)();
  assert.ok(elements(tree).some(item => item.type === 'Input' && item.props.id === 'test-decision' && item.props.value === 'Rejected' && item.props.readOnly));
  assert.equal(rejected.stage, 'COMPLETED');
  assert.equal(rejected.attempts[0].bomRevisions.length, 0);
  button(tree, 'Mulai attempt baru');
  assert.ok(!elements(harness(progress)()).some(item => item.type === 'Button' && text(item).includes('Mulai attempt baru')));
});

test('saved BOM can confirm exact revision; edits block confirmation until parent supplies saved revision', async () => {
  const calls: unknown[][] = [];
  const render = harness(saved, { onSaveBom: (...args: unknown[]) => { calls.push(args); } });
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, false);
  const quantity = elements(render()).find(item => item.props['aria-label'] === 'Qty per pcs baris 1');
  assert.ok(quantity);
  (quantity.props.onChange as (event: unknown) => void)({ target: { value: '2' } });
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, true);
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal((calls[0][0] as { quantity: number }[])[0].quantity, 2);
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, true);
});

test('confirmation forwards the exact saved revision and explicit audit without actor identity', async () => {
  const calls: unknown[][] = [];
  const render = harness(saved, { onConfirmBom: (...args: unknown[]) => { calls.push(args); } });
  const date = elements(render()).find(item => String(item.props.id).endsWith('-client-date')) || elements(render()).find(item => String(item.props.id).endsWith('-date'));
  assert.ok(date);
  (date.props.onChange as (event: unknown) => void)({ target: { value: '07/11/2026' } });
  click(button(render(), 'Konfirmasi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[1, '', '2026-11-07', null]]);
});

test('Finance can manually start/retry, record decisions, save BOM edits and confirm a saved revision', async () => {
  let starts = 0;
  const start = harness(initial, { role: 'finance', onStartAttempt: () => { starts++; } });
  click(button(start(), 'Mulai attempt baru'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starts, 1);

  const decisions: unknown[][] = [];
  const decide = harness(waiting, { role: 'finance', onDecision: (...args: unknown[]) => { decisions.push(args); } });
  const date = elements(decide()).find(item => String(item.props.id).endsWith('-date'));
  assert.ok(date);
  (date.props.onChange as (event: unknown) => void)({ target: { value: '07/11/2026' } });
  click(button(decide(), 'Catat keputusan client'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decisions, [['APPROVED', '', '2026-11-07', null]]);

  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'finance', decision: 'REJECTED', audit });
  const retry = harness(rejected, { role: 'finance', onStartAttempt: () => { starts++; } });
  click(button(retry(), 'Mulai attempt baru'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starts, 2);

  const saves: unknown[][] = [];
  const edit = harness(saved, { role: 'finance', onSaveBom: (...args: unknown[]) => { saves.push(args); } });
  const quantity = elements(edit()).find(item => item.props['aria-label'] === 'Qty per pcs baris 1');
  assert.ok(quantity);
  (quantity.props.onChange as (event: unknown) => void)({ target: { value: '2' } });
  assert.equal(button(edit(), 'Konfirmasi BOM').props.disabled, true);
  click(button(edit(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saves.length, 1);
  const savedLines = saves[0][0] as { id: string; materialId: string; quantity: number; unit: string }[];
  assert.equal(savedLines.length, 1);
  assert.equal(savedLines[0].id, 'line');
  assert.equal(savedLines[0].materialId, 'fabric');
  assert.equal(savedLines[0].quantity, 2);
  assert.equal(savedLines[0].unit, 'm');

  const confirmations: unknown[][] = [];
  const confirm = harness(saved, { role: 'finance', onConfirmBom: (...args: unknown[]) => { confirmations.push(args); } });
  const confirmDate = elements(confirm()).find(item => String(item.props.id).endsWith('-date'));
  assert.ok(confirmDate);
  (confirmDate.props.onChange as (event: unknown) => void)({ target: { value: '07/11/2026' } });
  click(button(confirm(), 'Konfirmasi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(confirmations, [[1, '', '2026-11-07', null]]);
});

test('Staff and Supervisor have no start, decision or BOM mutation controls at any stage', () => {
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'finance', audit });
  for (const role of ['staff', 'supervisor']) {
    for (const request of [initial, progress, approved, saved, confirmed]) {
      const tree = harness(request, { role })();
      assert.equal(elements(tree).filter(item => item.type === 'Button' && !item.props.disabled).length, 0);
    }
  }
  assert.equal(elements(harness(confirmed, { role: 'finance' })()).filter(item => item.type === 'Button' && !item.props.disabled).length, 0);
});

test('decision audit requires explicit date; unauthorized and confirmed views have no mutation controls', () => {
  let calls = 0;
  const render = harness(waiting, { onDecision: () => { calls++; } });
  click(button(render(), 'Catat keputusan client'));
  assert.equal(calls, 0);
  assert.ok(text(render()).includes('Isi tanggal'));
  const staffTree = harness(saved, { role: 'staff' })();
  assert.equal(elements(staffTree).filter(item => item.type === 'Button' && !item.props.disabled).length, 0);
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  const completed = harness(confirmed)();
  assert.equal(elements(completed).filter(item => item.type === 'Button' && !item.props.disabled).length, 0);
  assert.ok(!text(completed).includes('hanya baca'));
  const pending = harness(saved, { pending: true })();
  assert.ok(elements(pending).filter(item => item.type === 'Button' || item.type === 'Input').every(item => item.props.disabled === true || item.props.readOnly === true));
});

test('decision form collects only the required client date; reason and evidence inputs are gone for both decisions', async () => {
  const decisions: unknown[][] = [];
  const render = harness(waiting, { onDecision: (...args: unknown[]) => { decisions.push(args); } });
  const decisionSelect = (tree: Element) => elements(tree).find(item => item.type === 'Select' && (item.props.value === 'APPROVED' || item.props.value === 'REJECTED'))!;
  for (const value of ['APPROVED', 'REJECTED']) {
    const before = decisions.length;
    (decisionSelect(render()).props.onValueChange as (value: string) => void)(value);
    // Reset the date each round: state deliberately survives re-renders in this harness.
    (elements(render()).find(item => item.props.id === 'test-date')!.props.onChange as (event: unknown) => void)({ target: { value: '' } });
    const tree = render();
    const content = text(tree);
    assert.ok(content.includes('Tanggal dari client (wajib)'));
    assert.ok(!content.includes('Referensi bukti'));
    assert.ok(!content.includes('Catatan Penerimaan Sampel'));
    for (const suffix of ['-evidence', '-note']) {
      assert.equal(elements(tree).some(item => item.props.id === `test${suffix}`), false, suffix);
      assert.equal(elements(tree).some(item => item.props.htmlFor === `test${suffix}`), false, suffix);
    }
    const date = elements(tree).find(item => item.type === 'Input' && item.props.id === 'test-date')!;
    assert.ok(date); assert.equal(date.props.type, 'text'); assert.equal(date.props.required, true);
    assert.equal(date.props['aria-required'], true);

    click(button(tree, 'Catat keputusan client'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(decisions.length, before, 'blank date blocks submission');
    assert.ok(text(render()).includes('Isi tanggal'));

    (elements(render()).find(item => item.props.id === 'test-date')!.props.onChange as (event: unknown) => void)({ target: { value: '30/02/2026' } });
    click(button(render(), 'Catat keputusan client'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(decisions.length, before, 'invalid calendar date blocks submission');

    (elements(render()).find(item => item.props.id === 'test-date')!.props.onChange as (event: unknown) => void)({ target: { value: '07/11/2026' } });
    click(button(render(), 'Catat keputusan client'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(decisions.at(-1), [value, '', '2026-11-07', null]);
    assert.equal(decisions.length, before + 1);
  }
});

test('historical decision audit keeps rendering saved note and evidence without editable inputs', () => {
  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'REJECTED', audit: { ...audit, note: 'Client feedback', evidenceRef: 'client-video-reference' } });
  for (const viewStage of ['WAITING_CONFIRMATION', 'COMPLETED'] as const) {
    const tree = harness(rejected, { viewStage })();
    const content = text(tree);
    assert.ok(content.includes('Catatan: Client feedback'));
    assert.ok(content.includes('Referensi bukti: client-video-reference'));
    assert.equal(elements(tree).some(item => item.props.id === 'test-evidence' || item.props.id === 'test-note'), false);
    assert.equal(elements(tree).filter(item => item.type === 'Button' && !item.props.disabled).length, viewStage === 'COMPLETED' ? 1 : 0);
  }
  const staff = harness(waiting, { role: 'staff' })();
  assert.equal(elements(staff).some(item => item.type === 'Button' && text(item).includes('Catat keputusan client')), false);
  assert.equal(elements(staff).some(item => item.props.id === 'test-date'), false);
});

test('explicit testing opt-in enables empty-evidence submit only with manual date and note', async () => {
  const submitted: unknown[][] = [];
  const render = harness(progress, { onSubmitProgress: (...args: unknown[]) => { submitted.push(args); } });
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  (elements(render()).find(item => String(item.props.id).endsWith('-testing-waiver'))!.props.onCheckedChange as (value: boolean) => void)(true);
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  (elements(render()).find(item => String(item.props.id).endsWith('-work-note'))!.props.onChange as (e: unknown) => void)({ target: { value: 'Testing selesai' } });
  (elements(render()).find(item => String(item.props.id).endsWith('-completion-date'))!.props.onChange as (e: unknown) => void)({ target: { value: '13/11/2026' } });
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, false);
  click(button(render(), 'Kirim ke Waiting'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(submitted)), [['Testing selesai', [], '2026-11-13', true]]);
});

test('successful upload locks navigation while pending and forwards verified evidence to submit', async () => {
  const locks: boolean[] = [];
  const submitted: unknown[][] = [];
  let finish!: (value: unknown) => void;
  const receipt = { path: 'verified.png', contentType: 'image/png', mediaType: 'PHOTO', sizeBytes: 8 };
  const render = harness(progress, {
    uploadSamplingMedia: () => new Promise(resolve => { finish = resolve; }),
    onUploadPendingChange: (value: boolean) => locks.push(value),
    onSubmitProgress: (...args: unknown[]) => submitted.push(args),
  });
  (elements(render()).find(item => item.type === 'Textarea' && String(item.props.id).endsWith('-work-note'))!.props.onChange as (e: unknown) => void)({ target: { value: 'Finished' } });
  (elements(render()).find(item => item.props.type === 'file')!.props.onChange as (e: unknown) => void)({ target: { files: [{ name: 'evidence.png' }] } });
  (elements(render()).find(item => String(item.props.id).endsWith('-completion-date'))!.props.onChange as (e: unknown) => void)({ target: { value: '13/11/2026' } });
  click(button(render(), 'Unggah bukti'));
  assert.deepEqual(locks, [true]);
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  finish({ data: receipt, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(locks, [true, false]);
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, false);
  click(button(render(), 'Kirim ke Waiting'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(submitted)), [['Finished', [receipt], '2026-11-13', false]]);
});

test('Progress draft can save empty work but picking a file cannot submit; failed upload retains selection and note', async () => {
  const saves: unknown[][] = [];
  const render = harness(progress, { onSaveProgress: (...args: unknown[]) => { saves.push(args); }, onSubmitProgress() {} });
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  click(button(render(), 'Simpan draft Progress'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saves, [['', [], null]]);
  const note = elements(render()).find(item => item.type === 'Textarea' && String(item.props.id).endsWith('-work-note'))!;
  (note.props.onChange as (event: unknown) => void)({ target: { value: 'Jahitan selesai' } });
  const file = elements(render()).find(item => item.props.type === 'file')!;
  (file.props.onChange as (event: unknown) => void)({ target: { files: [{ name: 'bukti.jpg' }] } });
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  click(button(render(), 'Unggah bukti'));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(text(render()).includes('503'));
  assert.ok(text(render()).includes('bukti.jpg'));
  assert.equal(elements(render()).find(item => item.type === 'Textarea' && String(item.props.id).endsWith('-work-note'))?.props.value, 'Jahitan selesai');
  assert.equal(button(render(), 'Kirim ke Waiting').props.disabled, true);
  assert.equal(elements(render()).some(item => item.type === 'Button' && text(item).includes('Catat keputusan')), false);
});


test('previous review uses exact prior decision feedback rather than prior work note', () => {
  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'REJECTED', audit: { ...audit, note: 'Client feedback', evidenceRef: 'client-video-reference' } });
  const retry = startSamplingAttempt(rejected, { expectedRevision: rejected.revision, attemptId: 'retry' });
  const tree = harness({ ...retry, attempts: retry.attempts.map((attempt, index) => index ? attempt : { ...attempt, workNote: 'NOT client feedback' }) })();
  assert.ok(elements(tree).some(item => item.type === 'Textarea' && item.props.value === 'Client feedback' && item.props.readOnly));
  assert.ok(text(tree).includes('client-video-reference'));
  assert.ok(!text(tree).includes('NOT client feedback'));
  assert.ok(elements(tree).some(item => item.props.value === '1'));
  assert.ok(elements(tree).some(item => item.props.value === '1'));
});

test('Progress stacks review media above full-width feedback with reference field heights and distinct sticky actions', () => {
  const tree = harness(progress, { onSaveProgress() {}, onSubmitProgress() {} })();
  const review = elements(tree).find(item => item.props['aria-label'] === 'Review attempt sebelumnya')!;
  assert.ok(elements(review).some(item => item.type === 'CardHeader' && String(item.props.className).includes('h-[53px]')));
  const note = elements(review).find(item => String(item.props.id).endsWith('-review-note'))!;
  assert.equal(note.props.readOnly, true);
  assert.ok(String(note.props.className).includes('h-[175px]'));
  assert.equal(elements(review).some(item => item.type === 'img' || item.type === 'video'), false);
  const content = elements(review).find(item => item.type === 'CardContent')!;
  const children = content.props.children as Element[];
  assert.equal(children[1].props.className, 'w-[375px] max-w-full space-y-2');
  assert.ok(elements(children[2]).includes(note));
  assert.ok(String(elements(tree).find(item => String(item.props.id).endsWith('-work-note'))!.props.className).includes('h-[140px]'));
  for (const suffix of ['-review-attempt', '-review-version', '-completion-date']) {
    const field = elements(tree).find(item => String(item.props.id).endsWith(suffix))!;
    assert.equal(field.props.className, undefined, `${suffix} uses the unmodified standard Input`);
    assert.ok(!String(field.props.className).includes('54px'));
  }
  assert.equal(content.props.className, 'space-y-7 p-4');
  const footer = elements(tree).find(item => 'data-sampling-progress-footer' in item.props)!;
  assert.ok(String(footer.props.className).includes('sticky'));
  assert.ok(String(footer.props.className).includes('min-h-[72px]'));
  assert.equal(button(tree, 'Simpan draft Progress').props.disabled, false);
  assert.equal(button(tree, 'Kirim ke Waiting').props.disabled, true);
});

test('camera and file picker share the same work upload pipeline; video stays a normal picker', () => {
  const tree = harness(progress)();
  const files = elements(tree).filter(item => item.props.type === 'file');
  assert.equal(files.length, 2);
  assert.equal(files[0].props.onChange, files[1].props.onChange);
  assert.equal(files[0].props.capture, undefined);
  assert.ok(String(files[0].props.accept).includes('video/mp4'));
  assert.equal(files[1].props.capture, 'environment');
  assert.ok(!String(files[1].props.accept).includes('video'));
});

test('historical empty Progress and Completed retain full disabled evidence field and normal step typography', () => {
  const confirmed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const viewStage of ['PROGRESS', 'COMPLETED']) {
    const tree = harness(confirmed, { viewStage })();
    const controls = elements(tree).filter(item => String(item.props['aria-label']).includes('· Bukti Pengerjaan Sampel'));
    // Trigger Tambah + dua input tersembunyi (file & kamera); tombol kamera terpisah sudah dihapus.
    assert.equal(controls.length, 3);
    assert.ok(controls.every(item => item.props.disabled === true));
    assert.ok(elements(tree).some(item => String(item.props.className).includes('min-h-[68px]')));
    assert.ok(elements(tree).some(item => item.props.children === 'Tambah foto atau video'));
    const work = elements(tree).find(item => String(item.props.id).endsWith('-work-note'))!;
    assert.ok(String(work.props.className).includes('text-sm'));
    assert.equal(work.props.readOnly, true);
    assert.ok(elements(tree).filter(item => item.type === 'Label' && String(item.props.className).includes('text-lg')).length === 0);
    assert.ok(elements(tree).some(item => item.type === 'CardTitle' && String(item.props.className).includes('text-base')));
  }
});

test('Waiting saves nullable proof and text before decision, and proof upload stays disabled', async () => {
  const calls: unknown[][] = [];
  const render = harness(waiting, { onSaveWaitingDetails: (...args: unknown[]) => calls.push(args) });
  const capturedDecision = button(render(), 'Catat keputusan client');
  const textarea = elements(render()).find(item => String(item.props.id).endsWith('-pola-master'))!;
  (textarea.props.onChange as (event: unknown) => void)({ target: { value: 'Master pattern text' } });
  click(capturedDecision);
  assert.equal(button(render(), 'Catat keputusan client').props.disabled, true);
  assert.ok(elements(render()).filter(item => item.props.type === 'file').every(item => item.props.disabled));
  click(button(render(), 'Simpan detail Waiting'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[null, 'Master pattern text']]);
  assert.equal(button(render(), 'Catat keputusan client').props.disabled, true);
});
