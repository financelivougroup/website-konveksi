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
import { renderSamplingMediaField, renderSamplingMediaPreview } from './samplingMediaHarness.ts';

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

// Render the shared DataTable contract without the full grid runtime: headers,
// rows and each column's real `render(row)` so editable controls stay testable.
function renderDataTableStub(props: Record<string, unknown>) {
  const columns = props.columns as { key: string; label: string; render?: (row: Record<string, unknown>) => unknown }[];
  const data = props.data as Record<string, unknown>[];
  const el = (type: string, values: Record<string, unknown>, key?: string) =>
    jsxRuntime.jsx(type as never, values as never, key);
  return el('Table', {
    'data-fill-template': props.fillTemplate,
    'aria-label': 'BOM table',
    children: [
      el('TableHeader', { children: el('TableRow', {
        children: columns.map(column => el('TableHead', { children: column.label }, column.key)),
      }) }),
      el('TableBody', { children: data.length
        ? data.map(row => el('TableRow', {
            children: columns.map(column => el('TableCell', {
              children: column.render ? column.render(row) : String(row[column.key] ?? ''),
            }, column.key)),
          }, String(row.id)))
        : props.emptyMessage }),
    ],
  });
}

// Exercise the real component's rendered public controls; no Auth, services or network.
function harness(request: SamplingRequest, overrides: Record<string, unknown> = {}, catalog: unknown[] = []) {
  const states: unknown[] = [];
  let cursor = 0;
  let nextId = 0;
  const domainExports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/sampling.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: domainExports });
  const bomDomain = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/samplingBom.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: bomDomain, Number, JSON, Object, Array, Boolean, String });
  const reactStub = {
    useId: () => 'test',
    useMemo: (factory: () => unknown) => factory(),
    useEffect: (effect: () => void) => { const index = cursor++; if (!(index in states)) { states[index] = true; effect(); } },
    useState: (initial: unknown) => { const index = cursor++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
    useRef: (initial: unknown) => { const index = cursor++; if (!(index in states)) states[index] = { current: initial }; return states[index]; },
  };
  const requireStub = (name: string) => {
    if (name === './samplingSettings.css') return {};
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'lucide-react') return { Trash2: 'Trash2' };
    if (name === 'react') return reactStub;
    if (name === '@/lib/sampling') return domainExports;
    if (name === '@/lib/samplingBom') return bomDomain;
    if (name === '@/services/samplingMedia') return { samplingMediaUrl: () => null, resolveSamplingMediaUrl: overrides.resolveSamplingMediaUrl ?? (async () => null), uploadSamplingMedia: overrides.uploadSamplingMedia ?? (async () => ({ data: null, error: new Error('503 Sampling upload unavailable') })) };
    if (name === '@/services/samplingProofPola') return { uploadProofPola: overrides.uploadProofPola ?? assert.fail, resolveProofPola: overrides.resolveProofPola ?? (async () => null) };
    if (name === '@/services/materialCatalog') return { list: async () => ({ data: catalog, error: null }) };
    if (name === '@/lib/draftDiscussion') return { createDraftDiscussionId: () => `local-safe-id-${++nextId}` };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    if (name === '@/components/Table/DataTable') return { DataTable: renderDataTableStub };
    if (name === './SamplingMediaField') return { SamplingMediaField: renderSamplingMediaField, SamplingMediaPreview: renderSamplingMediaPreview };
    if (name === '@/components/AppDatePicker') return { AppDatePicker: renderAppDatePickerStub };
    if (name === '@/components/Upload/FileField') return { FileField: 'FileField' };
    throw new Error(`Unexpected import ${name}`);
  };
  const bomExports: Record<string, unknown> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingBomTable.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports: bomExports, require: requireStub });
  const exports: Record<string, (props: unknown) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingAttemptPanel.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Error, URL: { createObjectURL: (file: File) => `blob:${file.name}`, revokeObjectURL() {} }, require: (name: string) => {
    if (name === './SamplingBomTable') return bomExports;
    return requireStub(name);
  } });
  const props = { request, role: 'owner', pending: false, onStartAttempt() {}, onDecision() {}, onSaveBom() {}, onConfirmBom() {}, ...overrides };
  let mounted: string | null | undefined;
  return () => {
    cursor = 0;
    const wrapper = exports.SamplingAttemptPanel(props);
    if (!wrapper) return null as unknown as Element;
    // A new key remounts the editor: everything after the wrapper's own hooks starts over.
    if (wrapper.key !== mounted) { states.length = cursor; mounted = wrapper.key; }
    return (wrapper.type as (props: unknown) => Element)(wrapper.props);
  };
}
interface Element { type: unknown; props: Record<string, unknown>; key?: string | null }
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (element.type === renderSamplingMediaPreview) return elements(renderSamplingMediaPreview(element.props));
  if (element.type === renderSamplingMediaField) return elements(renderSamplingMediaField(element.props));
  if (typeof element.type === 'function' && (element.type.name === 'SamplingMediaPreview' || element.type.name === 'SamplingBomTable')) return elements((element.type as (props: unknown) => unknown)(element.props));
  if (element.type === renderAppDatePickerStub) return elements(renderAppDatePickerStub(element.props));
  if (element.type === renderDataTableStub) return elements(renderDataTableStub(element.props));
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
  if (!result) throw new Error(`Missing button: ${label}`);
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
      const expected = viewStage === 'PROGRESS' ? [['completion-date', '2026-11-13']] : [['pola-master', 'Pattern Progress Waiting Confirmation Completed'], ['decision', 'Approved'], ...(viewStage === 'COMPLETED' ? [['completion-date', '2026-11-13']] : [])];
      for (const [suffix, value] of expected) {
        const input = elements(tree).find(item => item.type === 'Input' && item.props.id === `test-${suffix}`);
        assert.ok(input, suffix); assert.equal(input.props.value, value); assert.equal(input.props.readOnly, true);
        assert.ok(!input.props.disabled); assert.equal(input.props.onChange, undefined);
        assert.ok(elements(tree).some(item => item.type === 'Label' && item.props.htmlFor === input.props.id));
      }
    }
  }
  for (const [current, viewStage, suffixes] of [[progress, 'PROGRESS', ['completion-date']], [waiting, 'WAITING_CONFIRMATION', ['pola-master', 'decision']]] as const) {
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
      if (name === './samplingSettings.css') return {};
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name in dependencies) return dependencies[name];
      if (name === '@/components/AppDatePicker') return { AppDatePicker: () => null };
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      if (name === '@/components/Upload/FileField') return { FileField: 'FileField' };
      throw new Error(`Unexpected import ${name}`);
    } });
    return exports;
  }
  const { Input } = loadComponent('../src/components/ui/input.tsx', {
    react: React, '@/lib/utils': { cn: (...values: Parameters<typeof clsx>) => twMerge(clsx(...values)) },
  }) as { Input: { render: (props: Record<string, unknown>, ref: null) => Element } };
  const { SamplingRequestDetailsForm } = loadComponent('../src/components/Sampling/SamplingRequestDetailsForm.tsx', {
    react: { useState: (value: unknown) => [value, () => {}], useEffect: () => {} },
    '@/lib/sampling': { samplingAttemptNumber: () => '1' },
    '@/lib/samplingFormErrors': samplingFormErrors,
    '@/services/materialCatalog': {}, './SamplingMediaField': { SamplingMediaField: renderSamplingMediaField, SamplingMediaPreview: renderSamplingMediaPreview },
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
        assert.ok(content.includes('CATEGORYNAMEQTY'));
        assert.ok(!content.includes('Attempt 1 · BOM revisi 1 · CLIENT'));
        assert.ok(elements(tree).some(item => (item.props.audit as typeof audit | undefined)?.recordedBy === audit.recordedBy));
      }
    }
  }
  const editable = harness(saved)();
  assert.ok(!elements(editable).some(item => item.type === 'Select' && item.props.value === 'CLIENT'));
  assert.ok(!elements(editable).some(item => String(item.props['aria-label']).startsWith('Sumber material')));
  assert.ok(elements(editable).some(item => item.props['aria-label'] === 'Kategori baris 1'));
  const qtyInput = elements(editable).find(item => item.props['aria-label'] === 'Qty per pcs baris 1');
  assert.ok(qtyInput, 'Qty per pcs editable');
  assert.equal(qtyInput!.props.value, '1.5');
  assert.equal(elements(editable).find(item => item.props['aria-label'] === 'Unit baris 1')?.props.value, 'm');
  button(editable, 'Konfirmasi BOM revisi 1');
  const waived = { ...waiting, attempts: waiting.attempts.map(attempt => ({ ...attempt, evidenceWaivedForTesting: true, evidenceWaivedBy: 'tester', evidenceWaivedAt: audit.recordedAt })) };
  const waivedTree = harness(waived)();
  assert.ok(!text(waivedTree).includes('Tanpa bukti (testing)'));
  assert.ok(!text(waivedTree).includes('Bukti Pengerjaan Sampel (Foto/Video)'));
  assert.ok(text(waivedTree).includes('Proof Pola'));
  assert.ok(!text(waivedTree).includes('Tanggal dari client (wajib)'));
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

function field(tree: Element, label: string) {
  const control = elements(tree).find(item => item.props['aria-label'] === label);
  if (!control) throw new Error(`Missing field: ${label}`);
  return control;
}
function change(tree: Element, label: string, value: string) {
  (field(tree, label).props.onChange as (event: unknown) => void)({ target: { value } });
}
function selectFor(tree: Element, id: string) {
  const select = elements(tree).find(item => item.type === 'Select' && elements(item).some(child => child.props.id === id));
  if (!select) throw new Error(`Missing select: ${id}`);
  return select;
}
function choose(select: Element, value: string) {
  (select.props.onValueChange as (value: string) => void)(value);
}

test('Waiting opens a three-column editable blank row with editable qty and unit, not a fake 1', () => {
  for (const request of [waiting, approved]) {
    const render = harness(request);
    const section = field(render(), 'BOM per pcs');
    assert.deepEqual(elements(section).filter(item => item.type === 'TableHead').map(text), ['CATEGORY', 'NAME', 'QTY']);
    const cells = elements(section).filter(item => item.type === 'TableCell');
    assert.equal(cells.length, 3);
    assert.deepEqual(elements(cells[0]).filter(item => item.type === 'SelectItem').map(text),
      ['FABRIC', 'LABEL BRAND', 'BENANG JAHIT', 'BENANG OBRAS', 'RESLETING', 'KANCING', 'RENDA', 'PITA', 'KAIN KERAS', 'HAK KAIT', 'KARET']);
    assert.equal(field(cells[1], 'Nama baris 1').props.value, '');
    const qty = field(cells[2], 'Qty per pcs baris 1');
    assert.equal(qty.props.value, '');
    assert.equal(qty.props.placeholder, '—');
    assert.equal(field(cells[2], 'Unit baris 1').props.value, 'pcs');
    assert.equal(text(field(cells[2], 'Hapus BOM baris 1')), '');
    assert.equal(button(render(), request === waiting ? 'Simpan draft Waiting' : 'Simpan revisi BOM').props.disabled, true);
    assert.ok(!text(section).includes('Perubahan belum tersimpan'));
    if (request === waiting) {
      assert.equal(button(render(), 'Submit').props.disabled, false);
      assert.ok(!text(render()).includes('Konfirmasi BOM'));
    }
  }
});

function categoryControl(tree: Element) {
  const category = elements(tree).find(item => item.type === 'Select' && elements(item).some(child => child.props['aria-label'] === 'Kategori baris 1'));
  if (!category) throw new Error('Missing category select');
  return category;
}

test('names-only entries derive unit from category and save with null qty and CLIENT convention', async () => {
  const calls: unknown[][] = [];
  const render = harness(waiting, { onSaveBom: (...args: unknown[]) => calls.push(args) });
  for (const category of ['FABRIC', 'BENANG JAHIT', 'BENANG OBRAS', 'RENDA', 'PITA', 'KARET', 'KANCING']) {
    choose(categoryControl(render()), category);
    assert.equal(field(render(), 'Unit baris 1').props.value, category === 'KANCING' ? 'pcs' : 'm');
    assert.equal(field(render(), 'Qty per pcs baris 1').props.value, '');
    assert.equal(button(render(), 'Simpan draft Waiting').props.disabled, true);
  }
  choose(categoryControl(render()), 'KANCING');
  change(render(), 'Nama baris 1', ' Pearl ');
  assert.equal(button(render(), 'Simpan draft Waiting').props.disabled, false);
  click(button(render(), 'Simpan draft Waiting'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(structuredClone(calls), [[[{ id: 'local-safe-id-1', category: 'KANCING', materialId: 'Pearl', quantity: null, unit: 'pcs' }], 'CLIENT']]);
  assert.equal(button(render(), 'Submit').props.disabled, true);
});

test('dirty BOM blocks decision and Waiting save even for captured handlers; deleting the draft unblocks', () => {
  const calls: string[] = [];
  const request = { ...waiting, requestDetails: { materialSource: 'CLIENT' as const, size: 'M', requestDate: '2026-11-01', materials: [], additionalItems: '' } };
  const render = harness(request, { onDecision: () => calls.push('decision'), onSaveWaitingDetails: () => calls.push('waiting') });
  const decision = button(render(), 'Submit');
  const pola = elements(render()).find(item => item.props.id === 'test-pola-master')!;
  (pola.props.onChange as (event: unknown) => void)({ target: { value: 'Master' } });
  const saveWaiting = button(render(), 'Simpan draft Waiting');
  change(render(), 'Nama baris 1', 'Linen');
  click(saveWaiting);
  assert.equal(button(render(), 'Simpan draft Waiting').props.disabled, true);
  (pola.props.onChange as (event: unknown) => void)({ target: { value: '' } });
  click(decision);
  assert.deepEqual(calls, []);
  assert.equal(button(render(), 'Submit').props.disabled, true);
  click(field(render(), 'Hapus BOM baris 1'));
  assert.equal(button(render(), 'Submit').props.disabled, false);
  assert.equal(field(render(), 'Nama baris 1').props.value, '');
});

test('a saved pre-decision BOM permits a decision but never confirmation or a stale draft overwrite', () => {
  const request = { ...waiting, attempts: waiting.attempts.map(attempt => ({ ...attempt, bomRevisions: saved.attempts[0].bomRevisions })) };
  const render = harness(request);
  assert.equal(field(render(), 'Nama baris 1').props.value, 'fabric');
  assert.equal(button(render(), 'Submit').props.disabled, false);
  assert.ok(!text(render()).includes('Konfirmasi BOM'));
  click(button(render(), 'Tambah material'));
  assert.equal(button(render(), 'Submit').props.disabled, false);
  click(field(render(), 'Hapus BOM baris 1'));
  assert.equal(button(render(), 'Submit').props.disabled, true);
  click(button(render(), 'Batalkan perubahan BOM'));
  assert.equal(field(render(), 'Nama baris 1').props.value, 'fabric');
  assert.equal(button(render(), 'Submit').props.disabled, false);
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

test('historical Konveksi BOM remains read-only with stored names, quantities and units', () => {
  const source = structuredClone(saved);
  Object.assign(source.attempts[0].bomRevisions[0], { materialSource: 'KONVEKSI' });
  const completed = confirmSamplingBom(source, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  const tree = harness(completed, { viewStage: 'COMPLETED' })();
  const table = elements(tree).find(item => item.type === 'Table');
  assert.ok(table);
  assert.ok(text(table).includes('Fabric'));
  assert.ok(text(table).includes('fabric'));
  assert.ok(text(table).includes('1.5'));
  assert.ok(text(table).includes('m'));
  assert.equal(elements(table).some(item => item.type === 'Input' || item.type === 'Button'), false);
  assert.equal(elements(tree).some(item => String(item.props['aria-label']).startsWith('Sumber material') || item.props.id === 'test-source'), false);
});

test('editing a historical BOM line keeps its stored quantity and saves free text with CLIENT convention', async () => {
  const calls: unknown[][] = [];
  const render = harness(saved, { onSaveBom: (...args: unknown[]) => { calls.push(args); } });
  assert.equal(elements(render()).some(item => String(item.props['aria-label']).startsWith('Sumber material') || item.props.id === 'test-source'), false);
  change(render(), 'Nama baris 1', ' Katun ');
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, true);
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'CLIENT');
  assert.deepEqual(structuredClone(calls[0][0]), [{ id: 'line', category: 'Fabric', materialId: 'Katun', quantity: 1.5, unit: 'm' }]);
});

test('editing per-piece Qty and Unit saves the actual values for downstream PO autofill', async () => {
  const calls: unknown[][] = [];
  const render = harness(saved, { onSaveBom: (...args: unknown[]) => { calls.push(args); } });
  change(render(), 'Qty per pcs baris 1', '2,5');
  change(render(), 'Unit baris 1', ' yard ');
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, false);
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.deepEqual(structuredClone(calls[0][0]), [{ id: 'line', category: 'Fabric', materialId: 'fabric', quantity: 2.5, unit: 'yard' }]);
});

test('clearing a per-piece Qty persists an explicit null, never a fabricated 1', async () => {
  const calls: unknown[][] = [];
  const render = harness(saved, { onSaveBom: (...args: unknown[]) => { calls.push(args); } });
  change(render(), 'Qty per pcs baris 1', '');
  assert.equal(field(render(), 'Qty per pcs baris 1').props.value, '');
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal((calls[0][0] as { quantity: unknown }[])[0].quantity, null);
});

test('legacy BOM without category cannot save until category is chosen; missing source uses CLIENT convention', async () => {
  const legacy = structuredClone(saved);
  const revision = legacy.attempts[0].bomRevisions[0];
  Reflect.deleteProperty(revision, 'materialSource');
  Reflect.deleteProperty(revision.lines[0], 'category');
  const calls: unknown[][] = [];
  const render = harness(legacy, { onSaveBom: (...args: unknown[]) => { calls.push(args); } });
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, true);
  assert.ok(!text(render()).includes('legacy'));
  assert.ok(elements(render()).some(item => item.type === 'Select' && item.props.value === ''));
  choose(categoryControl(render()), 'FABRIC');
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, false);
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'CLIENT');
  assert.deepEqual(structuredClone(calls[0][0]), [{ id: 'line', category: 'FABRIC', materialId: 'fabric', quantity: 1.5, unit: 'm' }]);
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
  change(render(), 'Nama baris 1', 'Katun');
  assert.equal(button(render(), 'Konfirmasi BOM').props.disabled, true);
  click(button(render(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal((calls[0][0] as { materialId: string; quantity: number }[])[0].materialId, 'Katun');
  assert.equal((calls[0][0] as { quantity: number }[])[0].quantity, 1.5);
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
  click(button(decide(), 'Submit'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decisions, [['APPROVED', '', null, null]]);

  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'finance', decision: 'REJECTED', audit });
  const retry = harness(rejected, { role: 'finance', onStartAttempt: () => { starts++; } });
  click(button(retry(), 'Mulai attempt baru'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starts, 2);

  const saves: unknown[][] = [];
  const edit = harness(saved, { role: 'finance', onSaveBom: (...args: unknown[]) => { saves.push(args); } });
  change(edit(), 'Nama baris 1', 'Linen');
  assert.equal(button(edit(), 'Konfirmasi BOM').props.disabled, true);
  click(button(edit(), 'Simpan revisi BOM'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saves.length, 1);
  const savedLines = saves[0][0] as { id: string; materialId: string; quantity: number; unit: string }[];
  assert.equal(savedLines.length, 1);
  assert.equal(savedLines[0].id, 'line');
  assert.equal(savedLines[0].materialId, 'Linen');
  assert.equal(savedLines[0].quantity, 1.5);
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

test('BOM confirmation requires explicit date; unauthorized and confirmed views have no mutation controls', () => {
  let calls = 0;
  const render = harness(saved, { onConfirmBom: () => { calls++; } });
  click(button(render(), 'Konfirmasi BOM'));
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

test('decision form sends no client date; only rejection requires a reason', async () => {
  const decisions: unknown[][] = [];
  const render = harness(waiting, { onDecision: (...args: unknown[]) => { decisions.push(args); } });
  const decisionSelect = (tree: Element) => elements(tree).find(item => item.type === 'Select' && (item.props.value === 'APPROVED' || item.props.value === 'REJECTED'))!;
  for (const value of ['APPROVED', 'REJECTED']) {
    const before = decisions.length;
    (decisionSelect(render()).props.onValueChange as (value: string) => void)(value);
    const tree = render();
    const content = text(tree);
    assert.ok(!content.includes('Tanggal dari client (wajib)'));
    assert.ok(!elements(tree).some(node => node.type === 'h3' && text(node) === 'Keputusan'));
    assert.ok(!content.includes('Referensi bukti'));
    assert.ok(!content.includes('Catatan Penerimaan Sampel'));
    for (const suffix of ['-evidence', '-note']) {
      assert.equal(elements(tree).some(item => item.props.id === `test${suffix}`), false, suffix);
      assert.equal(elements(tree).some(item => item.props.htmlFor === `test${suffix}`), false, suffix);
    }
    assert.ok(!elements(tree).some(item => item.props.id === 'test-date'));
    if (value === 'REJECTED') {
      changeWork(render(), '-reason', { value: '  ' });
      assert.equal(button(render(), 'Submit').props.disabled, true);
      click(button(render(), 'Submit'));
      changeWork(render(), '-reason', { value: ' Fit too small ' });
    } else assert.ok(!content.includes('Alasan penolakan'));
    click(button(render(), 'Submit'));
    await flush();
    assert.deepEqual(decisions.at(-1), [value, value === 'REJECTED' ? 'Fit too small' : '', null, null]);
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
  assert.equal(elements(staff).some(item => item.type === 'Button' && text(item).includes('Submit')), false);
  assert.equal(elements(staff).some(item => item.props.id === 'test-date'), false);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const receipt = { path: 'verified.png', contentType: 'image/png', mediaType: 'PHOTO', sizeBytes: 8 } as const;
function changeWork(tree: Element, suffix: string, target: unknown) {
  const control = elements(tree).find(item => String(item.props.id).endsWith(suffix))!;
  (control.props.onChange as (event: unknown) => void)({ target });
}

test('Progress requires actual evidence even with date and note, no bypass or draft', () => {
  const render = harness(progress, { onSaveProgress: assert.fail });
  changeWork(render(), '-completion-date', { value: '2026-11-13' });
  changeWork(render(), '-work-note', { value: 'Selesai' });
  assert.doesNotMatch(text(render()), /Testing:|Kirim ke Waiting|Simpan draft Progress|Unggah bukti/i);
  assert.equal(elements(render()).some(item => item.type === 'Checkbox'), false);
  assert.equal(button(render(), 'Submit').props.disabled, true);
  click(button(render(), 'Submit'));
});

test('camera uploads immediately, locks navigation, requires date and retries Submit without uploading again', async () => {
  const locks: boolean[] = [];
  const submitted: unknown[][] = [];
  let finish!: (value: unknown) => void;
  let uploads = 0;
  const render = harness(progress, {
    uploadSamplingMedia: () => new Promise(resolve => { uploads++; finish = resolve; }),
    onUploadPendingChange: (value: boolean) => locks.push(value),
    onSaveProgress: async (...args: unknown[]) => { submitted.push(args); if (submitted.length === 1) throw new Error('Offline'); },
  });
  changeWork(render(), '-work-camera', { files: [{ name: 'evidence.png', type: 'image/png' }] });
  assert.deepEqual(locks, [true]);
  assert.ok(elements(render()).some(item => item.type === 'img' && item.props.src === 'blob:evidence.png'));
  assert.equal(button(render(), 'Submit').props.disabled, true);
  finish({ data: receipt, error: null });
  await flush();
  assert.deepEqual(locks, [true, false]);
  assert.equal(button(render(), 'Submit').props.disabled, true);
  changeWork(render(), '-completion-date', { value: '2026-02-30' });
  assert.equal(button(render(), 'Submit').props.disabled, true);
  changeWork(render(), '-completion-date', { value: '13/11/2026' });
  const submit = button(render(), 'Submit');
  assert.equal(submit.props.disabled, false);
  click(submit); click(submit);
  await flush();
  assert.match(text(render()), /Offline/);
  click(button(render(), 'Submit'));
  await flush();
  assert.equal(uploads, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(submitted)), Array(2).fill(['', [receipt], '2026-11-13']));
});

test('video preview survives failure, stale Submit blocked even with saved proof, retry reuses File', async () => {
  const request = { ...progress, attempts: progress.attempts.map(a => ({ ...a, completionDate: '2026-11-13', mediaRefs: [receipt] })) };
  const file = { name: 'video.mp4', type: 'video/mp4' };
  const video = { ...receipt, path: 'verified.mp4', mediaType: 'VIDEO', contentType: file.type };
  const files: unknown[] = [];
  const saves: unknown[][] = [];
  const render = harness(request, {
    uploadSamplingMedia: async (input: { file: unknown }) => {
      files.push(input.file);
      return files.length === 1 ? { error: new Error('503') } : { data: video };
    },
    onSaveProgress: (...args: unknown[]) => saves.push(args),
  });
  changeWork(render(), '-work-note', { value: 'Selesai' });
  const stale = button(render(), 'Submit');
  changeWork(render(), '-work-media', { files: [file] });
  click(stale);
  await flush();
  assert.match(text(render()), /503/);
  assert.ok(elements(render()).some(item => item.type === 'video' && item.props.src === 'blob:video.mp4' && item.props.controls));
  assert.equal(button(render(), 'Submit').props.disabled, true);
  click(stale);
  click(button(render(), 'Coba lagi'));
  await flush();
  assert.equal(files.length, 2);
  assert.ok(files.every(entry => entry === file));
  assert.equal(button(render(), 'Submit').props.disabled, false);
  click(button(render(), 'Submit'));
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(saves)), [['Selesai', [receipt, video], '2026-11-13']]);
});

test('historical proof resolves private photos and production videos without displaying storage paths', async () => {
  for (const [mediaType, src] of [['PHOTO', 'data:image/png;base64,AA=='], ['VIDEO', 'https://example.test/proof.mp4']] as const) {
    const media = { ...receipt, mediaType };
    const request = { ...waiting, attempts: waiting.attempts.map(a => ({ ...a, mediaRefs: [media] })) };
    const calls: string[] = [];
    const render = harness(request, { viewStage: 'PROGRESS', resolveSamplingMediaUrl: async (path: string) => { calls.push(path); return src; } });
    const preview = () => {
      const item = elements(render()).find(node => node.props.media === media)!;
      return (item.type as (props: unknown) => Element)(item.props);
    };
    assert.match(text(preview()), /Memuat/);
    await flush();
    const resolved = preview();
    assert.equal(resolved.type, renderSamplingMediaPreview);
    const tag = mediaType === 'PHOTO' ? 'img' : 'video';
    assert.ok(elements(resolved).some(item => item.type === tag && item.props.src === src));
    assert.deepEqual(calls, [media.path]);
    assert.ok(!text(resolved).includes(media.path));
  }
});

test('previous review uses exact prior decision feedback rather than prior work note', () => {
  const rejected = recordSamplingDecision(waiting, { expectedRevision: 1, attemptId: 'attempt', role: 'owner', decision: 'REJECTED', audit: { ...audit, note: 'Client feedback', evidenceRef: 'client-video-reference' } });
  const retry = startSamplingAttempt(rejected, { expectedRevision: rejected.revision, attemptId: 'retry' });
  const tree = harness({ ...retry, attempts: retry.attempts.map((attempt, index) => index ? { ...attempt, designVersion: 4 } : { ...attempt, designVersion: 3, workNote: 'NOT client feedback' }) })();
  assert.ok(elements(tree).some(item => item.type === 'Textarea' && item.props.value === 'Client feedback' && item.props.readOnly));
  assert.ok(text(tree).includes('client-video-reference'));
  assert.ok(!text(tree).includes('NOT client feedback'));
  assert.equal(elements(tree).find(item => String(item.props.id).endsWith('-review-attempt'))?.props.value, '1');
  assert.equal(elements(tree).find(item => String(item.props.id).endsWith('-review-version'))?.props.value, '3');
});

test('stage forms use a centered settings column and leave scrolling to the parent', () => {
  const completed = confirmSamplingBom(saved, { expectedRevision: 3, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const request of [progress, waiting, saved, completed]) {
    const tree = harness(request)();
    const form = elements(tree).find(item => String(item.props.className).includes('sampling-settings'))!;
    assert.match(String(form.props.className), /mx-auto.*max-w-\[650px\]/);
    assert.ok(!elements(form).some(item => /overflow-y-|sm:grid-cols-2/.test(String(item.props.className))));
    assert.ok(elements(form).some(item => item.type === 'h3'));
    assert.ok(elements(form).some(item => item.props.className === 'sampling-row'));
  }
});

test('Progress stacks previous feedback before work notes and has a single action', () => {
  const tree = harness(progress, { onSaveProgress() {} })();
  const review = elements(tree).find(item => item.props['aria-label'] === 'Review attempt sebelumnya')!;
  const note = elements(review).find(item => String(item.props.id).endsWith('-review-note'))!;
  assert.equal(note.props.readOnly, true);
  assert.equal(elements(review).some(item => item.type === 'img' || item.type === 'video'), false);
  const work = elements(tree).find(item => String(item.props.id).endsWith('-work-note'))!;
  assert.ok(elements(tree).indexOf(note) < elements(tree).indexOf(work));
  const footer = elements(tree).find(item => 'data-sampling-progress-footer' in item.props)!;
  assert.doesNotMatch(String(footer.props.className), /sticky/);
  assert.equal(elements(footer).filter(item => item.type === 'Button').length, 1);
  assert.equal(button(footer, 'Submit').props.disabled, true);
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
    assert.ok(elements(tree).some(item => item.type === 'h3' && String(item.props.className).includes('text-sm')));
  }
});

test('reopening a rejected Progress shows only the stored active Pola Master', () => {
  for (const polaMaster of ['Master CSC', null]) {
    const request = { ...progress, attempts: progress.attempts.map(entry => ({ ...entry, polaMaster, decision: { value: 'REJECTED' as const, audit } })) };
    for (const role of ['owner', 'staff']) {
      const field = elements(harness(request, { role })()).find(item => item.props.id === 'test-pola-master');
      assert.equal(field?.props.value, polaMaster ?? undefined);
      if (polaMaster) assert.equal(field?.props.readOnly, true);
    }
  }
});

test('Waiting saves a combined draft or submits all edits once, without confirming BOM', async () => {
  const calls: unknown[] = [];
  const render = harness(waiting, { onSaveWaitingBundle: (bundle: unknown) => calls.push(bundle), onDecision: assert.fail, onSaveBom: assert.fail });
  assert.equal(elements(render()).filter(item => item.type === 'Button' && text(item) === 'Submit').length, 1);
  const stale = button(render(), 'Submit');
  changeWork(render(), '-pola-master', { value: 'Master pattern text' });
  choose(categoryControl(render()), 'BENANG JAHIT');
  change(render(), 'Nama baris 1', ' Nylon ');
  click(stale);
  const draft = { proofPola: null, polaMaster: 'Master pattern text', lines: [{ id: 'local-safe-id-1', category: 'BENANG JAHIT', materialId: 'Nylon', quantity: null, unit: 'm' }], materialSource: 'CLIENT', decision: null, note: '' };
  assert.equal(button(render(), 'Simpan draft Waiting').props.disabled, false);
  click(button(render(), 'Simpan draft Waiting'));
  await flush();
  assert.deepEqual(structuredClone(calls), [draft]);
  choose(selectFor(render(), 'test-decision'), 'REJECTED');
  click(button(render(), 'Submit'));
  changeWork(render(), '-reason', { value: ' Too short ' });
  const submit = button(render(), 'Submit');
  assert.equal(submit.props.disabled, false);
  click(submit); click(submit);
  await flush();
  assert.deepEqual(structuredClone(calls), [draft, { ...draft, decision: 'REJECTED', note: 'Too short' }]);
});

test('Proof Pola previews locally, retries failed upload and submits its path without losing edits', async () => {
  const file = { name: 'pattern.png', type: 'image/png' };
  const locks: boolean[] = [];
  const uploads: unknown[][] = [];
  const calls: unknown[] = [];
  const render = harness(waiting, {
    onUploadPendingChange: (value: boolean) => locks.push(value),
    uploadProofPola: async (...args: unknown[]) => {
      uploads.push(args);
      if (uploads.length === 1) throw new Error('Offline');
      return 'private/pattern.png';
    },
    onSaveWaitingBundle: (input: unknown) => calls.push(input),
  });
  changeWork(render(), '-pola-master', { value: 'Master 4' });
  const stale = button(render(), 'Submit');
  changeWork(render(), '-pola-camera', { files: [file] });
  assert.deepEqual(locks, [true]);
  assert.ok(elements(render()).some(node => node.type === 'img' && node.props.src === 'blob:pattern.png'));
  await flush();
  assert.match(text(render()), /Offline/);
  click(stale);
  assert.equal(button(render(), 'Submit').props.disabled, true);
  assert.equal(button(render(), 'Simpan draft Waiting').props.disabled, true);
  click(button(render(), 'Coba lagi'));
  await flush();
  assert.deepEqual(locks, [true, false, true, false]);
  assert.deepEqual(uploads, [['req', 'attempt', file], ['req', 'attempt', file]]);
  assert.equal(button(render(), 'Submit').props.disabled, false);
  click(button(render(), 'Submit'));
  await flush();
  assert.deepEqual(structuredClone(calls), [{ proofPola: 'private/pattern.png', polaMaster: 'Master 4', lines: null, materialSource: null, decision: 'APPROVED', note: '' }]);
});

test('Proof Pola stays open after approval, saves itself and keeps the unsaved BOM entry', async () => {
  const file = { name: 'pattern.png', type: 'image/png' };
  const live = { ...approved, attempts: approved.attempts.map(attempt => ({ ...attempt, polaMaster: 'Master A' })) };
  const saves: unknown[][] = [];
  let uploads = 0;
  const render = harness(live, {
    uploadProofPola: async () => { if (++uploads === 1) throw new Error('Offline'); return 'private/pattern.png'; },
    resolveProofPola: async (path: string) => path === 'private/pattern.png' ? 'https://signed.test/pattern.png' : null,
    onSaveWaitingDetails: async (...args: unknown[]) => {
      saves.push(args);
      Object.assign(live, { revision: live.revision + 1, attempts: live.attempts.map(attempt => ({ ...attempt, proofPola: 'private/pattern.png' })) });
    },
  });
  choose(categoryControl(render()), 'KANCING');
  change(render(), 'Nama baris 1', 'Pearl');
  changeWork(render(), '-date', { value: '25/12/2026' });

  changeWork(render(), '-pola-file', { files: [file] });
  await flush();
  assert.match(text(render()), /Offline/);
  assert.deepEqual(saves, []);
  click(button(render(), 'Coba lagi'));
  await flush();
  assert.deepEqual(saves, [['private/pattern.png', 'Master A']]);

  // The saved revision remounts the editor: the stored photo replaces the local one, the BOM entry survives.
  render(); await flush();
  assert.ok(elements(render()).some(node => node.type === 'img' && node.props.src === 'https://signed.test/pattern.png'));
  assert.equal(field(render(), 'Nama baris 1').props.value, 'Pearl');
  assert.equal(button(render(), 'Simpan revisi BOM').props.disabled, false);
  assert.ok(elements(render()).some(node => String(node.props.id).endsWith('-date') && node.props.value === '25/12/2026'));

  // Any other revision starts from the stored BOM again.
  Object.assign(live, { revision: live.revision + 1 });
  assert.equal(field(render(), 'Nama baris 1').props.value, '');
});

test('Proof Pola closes again once the BOM is confirmed', () => {
  const done = confirmSamplingBom(saved, { expectedRevision: saved.revision, attemptId: 'attempt', bomRevision: 1, role: 'owner', audit });
  for (const [request, open] of [[approved, true], [done, false]] as const) {
    const inputs = elements(harness(request, { viewStage: request.stage })()).filter(node => node.props.type === 'file' && String(node.props.id).includes('-pola-'));
    assert.ok(inputs.length > 0);
    assert.ok(inputs.every(node => Boolean(node.props.disabled) !== open));
  }
});

test('read-only Waiting resolves saved proof without printing a private path or enabling uploads', async () => {
  const request = { ...waiting, attempts: waiting.attempts.map(attempt => ({ ...attempt, proofPola: 'private/pattern.png' })) };
  const render = harness(request, { role: 'staff', resolveProofPola: async (path: string) => path === 'private/pattern.png' ? 'https://signed.test/pattern.png' : null });
  assert.doesNotMatch(text(render()), /private\/pattern/);
  await flush();
  assert.ok(elements(render()).some(node => node.type === 'img' && node.props.src === 'https://signed.test/pattern.png'));
  assert.ok(!elements(render()).some(node => node.props.type === 'file' && !node.props.disabled));
});
