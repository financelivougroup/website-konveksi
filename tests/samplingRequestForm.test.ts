import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { samplingAttemptNumber, samplingProductCode } from '../src/lib/sampling.ts';
import * as samplingFormErrors from '../src/lib/samplingFormErrors.ts';

type Element = { type: unknown; props: Record<string, unknown> };
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  return [element, ...nodes(element.props.children)];
}
function harness(disabled = false, showFieldErrors = false) {
  const exports: Record<string, (props: unknown) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingRequestDetailsForm.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === './samplingSettings.css') return {};
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState: (initial: unknown) => [initial, () => {}], useEffect: () => {} };
      if (name === '@/lib/sampling') return { samplingAttemptNumber, samplingProductCode };
      if (name === '@/lib/samplingFormErrors') return samplingFormErrors;
      if (name === '@/services/materialCatalog') return {};
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      throw new Error(name);
    },
  });
  const changes: unknown[] = [];
  const value = { size: 'L', requestDate: '2026-11-12', materialSource: 'CLIENT', materials: [{ materialId: 'fabric', name: 'Cotton', category: 'Fabric', quantity: 2, unit: 'YARD' }], additionalItems: '' };
  const render = (attempt: { sequence: number; designVersion?: number | null } | null = null, sampleCode: string | undefined = 'SMP-91', compactCreate = false) => exports.SamplingRequestDetailsForm({ value, disabled, compactCreate, showFieldErrors, onChange: (next: unknown) => changes.push(next), children: [jsx.jsx('input', { id: 'product' }), jsx.jsx('input', { id: 'client' })], sampleCode, clientCode: '01-LVU', attempt });
  return { render, changes, value };
}

test('Request renders approved row order, retained unit and no duplicate design upload', () => {
  const tree = harness().render();
  assert.deepEqual(nodes(tree).filter(node => node.props['data-request-row']).map(node => node.props['data-request-row']), ['product-size', 'attempt-code', 'version-date', 'fabric-details', 'additional-items', 'fabric-category-quantity', 'client-code', 'pic-client', 'workcode-design']);
  assert.ok(!nodes(tree).some(node => node.props.type === 'file' || node.props.id === 'sampling-design-photo'));
  const labels = nodes(tree).filter(node => node.type === 'Label');
  assert.ok(labels.some(node => Array.isArray(node.props.children) && node.props.children.join('') === 'Jumlah Kain (YARD)'));
  assert.equal(nodes(tree).find(node => node.props.id === 'sampling-version')?.props.value, '—');
  for (const designVersion of [undefined, null, 3]) {
    const fields = nodes(harness().render({ sequence: 1, designVersion }, 'SMPL_LVU-06_AT-14'));
    assert.equal(fields.find(node => node.props.id === 'sampling-code')?.props.value, 'SMPL_LVU-06');
    assert.equal(fields.find(node => node.props.id === 'sampling-workcode')?.props.value, 'SMPL_LVU-06_AT-14');
    assert.equal(fields.find(node => node.props.id === 'sampling-attempt')?.props.value, '14');
    assert.equal(fields.find(node => node.props.id === 'sampling-version')?.props.value, designVersion == null ? '—' : '3');
  }
});

test('Request labels Code separately from Kode Client and groups the settings fields', () => {
  const tree = harness().render();
  const all = nodes(tree);
  assert.equal(all.find(node => node.type === 'Label' && node.props.htmlFor === 'sampling-code')?.props.children, 'Code');
  assert.equal(all.find(node => node.type === 'Label' && node.props.htmlFor === 'sampling-client-code')?.props.children, 'Kode Client');
  assert.deepEqual(all.filter(node => node.type === 'h3').map(node => node.props.children), ['Detail Request', 'Material', 'Client', 'Identitas Sample']);
  assert.match(String(tree.props.className), /max-w-\[650px\]/);
  assert.ok(all.some(node => node.props.id === 'product'));
});

test('compact create leaves product and photo to the parent, retaining client and editable fields', () => {
  const h = harness();
  const fields = nodes(h.render(null, '', true));
  assert.ok(!fields.some(node => node.props.id === 'product' || node.props.type === 'file'));
  assert.equal(fields.find(node => node.props.id === 'sampling-version')?.props.value, '1');
  for (const id of ['client', 'sampling-size', 'sampling-request-date', 'sampling-pic-client']) {
    assert.equal(fields.filter(node => node.props.id === id).length, 1);
  }
  const size = fields.find(node => node.props.id === 'sampling-size')!;
  (size.props.onChange as (event: unknown) => void)({ target: { value: 'XL' } });
  assert.deepEqual({ ...h.changes[0] as typeof h.value }, { ...h.value, size: 'XL' });
});

test('Request shows one Detail Kain editor, compact units and no instructional paragraphs', () => {
  const h = harness();
  const tree = h.render();
  const labels = nodes(tree).filter(node => node.type === 'Label').map(node => node.props.children);
  assert.equal(labels.filter(label => label === 'Detail Kain').length, 1);
  assert.equal(nodes(tree).some(node => node.props.id === 'request-material-id-0'), false);
  assert.equal(labels.includes('Satuan asli'), false);
  assert.equal(nodes(tree).filter(node => node.type === 'p' && !String(node.props.id ?? '').endsWith('-hint') && node.props.children !== 'Tambah foto').length, 0);
  const name = nodes(tree).find(node => node.props.id === 'request-material-name-0')!;
  (name.props.onChange as (event: unknown) => void)({ target: { value: 'Cotton baru' } });
  const changed = h.changes[0] as typeof h.value;
  assert.equal(changed.materials[0].materialId, 'fabric');
  assert.equal(changed.materials[0].name, 'Cotton baru');
  assert.equal(changed.materials[0].unit, 'YARD');
  const unit = nodes(tree).find(node => node.props.id === 'request-unit-0')!;
  assert.equal(unit.props.value, 'YARD');
  assert.equal(unit.props.required, true);
  assert.equal(unit.props['aria-label'], 'Satuan jumlah kain 1');
});

test('Request stacks one source above repeated fabric details', () => {
  for (const materialSource of ['CLIENT', 'KONVEKSI']) {
    for (const disabled of [false, true]) {
      const h = harness(disabled);
      h.value.materialSource = materialSource;
      h.value.materials.push({ materialId: 'linen', name: 'Linen', category: 'Fabric', quantity: 3, unit: 'METER' });
      const tree = h.render();
      const row = nodes(tree).find(node => node.props['data-request-row'] === 'fabric-details')!;
      assert.doesNotMatch(String(row.props.className), /grid-cols/);
      const columns = row.props.children as Element[];
      assert.equal(columns.length, 2);
      assert.ok(nodes(columns[0]).some(node => node.props.id === 'sampling-request-source'));
      assert.equal(nodes(columns[1]).some(node => node.props.id === 'sampling-request-source'), false);
      assert.deepEqual(nodes(columns[1]).filter(node => node.props['aria-label']).map(node => node.props['aria-label']), ['Material Request 1', 'Material Request 2']);
      for (const index of [0, 1]) {
        const id = materialSource === 'CLIENT' ? `request-material-name-${index}` : `request-material-${index}`;
        assert.ok(nodes(columns[1]).some(node => node.props.id === id));
      }
      assert.equal(tree.props.disabled, disabled);
      const source = nodes(columns[0]).find(node => node.type === 'Select')!;
      assert.equal(source.props.disabled, disabled);
      assert.equal(source.props.value, materialSource);
      assert.equal(h.changes.length, 0);
    }
  }
});

test('new manual Detail Kain is its exact identity and does not invent a unit', () => {
  const h = harness();
  h.value.materials[0] = { materialId: '', name: '', category: '', quantity: 0, unit: '' };
  const name = nodes(h.render(null, '')).find(node => node.props.id === 'request-material-name-0')!;
  (name.props.onChange as (event: unknown) => void)({ target: { value: ' Cotton / biru ' } });
  const changed = h.changes[0] as typeof h.value;
  assert.equal(changed.materials[0].materialId, ' Cotton / biru ');
  assert.equal(changed.materials[0].name, ' Cotton / biru ');
  assert.equal(changed.materials[0].unit, '');
});

test('PIC Client is manual and respects read-only history guards', () => {
  for (const disabled of [false, true]) {
    const h = harness(disabled);
    const input = nodes(h.render()).find(node => node.props.id === 'sampling-pic-client')!;
    assert.equal(input.props.value, '');
    (input.props.onChange as (event: unknown) => void)({ target: { value: 'Ibu Ayu' } });
    assert.equal(h.changes.length, disabled ? 0 : 1);
    if (!disabled) assert.equal((h.changes[0] as { picClient: string }).picClient, 'Ibu Ayu');
  }
});

test('Tanggal accepts typed DD/MM/YYYY, previews ISO and normalises on blur', () => {
  const h = harness();
  (h.value as { requestDate: string }).requestDate = '25/12/2026';
  const tree = h.render();
  const date = nodes(tree).find(node => node.props.id === 'sampling-request-date')!;
  assert.equal(date.props.type, 'text');
  assert.equal(date.props.value, '25/12/2026');
  assert.equal(date.props['aria-invalid'], undefined);
  assert.equal(date.props['aria-describedby'], 'sampling-request-date-hint');
  const hint = nodes(tree).find(node => node.props.id === 'sampling-request-date-hint')!;
  assert.equal((hint.props.children as unknown[]).join(''), 'Akan disimpan sebagai 2026-12-25');
  (date.props.onBlur as () => void)();
  assert.equal((h.changes.at(-1) as { requestDate: string }).requestDate, '2026-12-25');
});

test('Tanggal keeps an invalid draft inline as a human sentence', () => {
  const invalid = harness();
  (invalid.value as { requestDate: string }).requestDate = '31/04/2026';
  const tree = invalid.render();
  const date = nodes(tree).find(node => node.props.id === 'sampling-request-date')!;
  assert.equal(date.props['aria-invalid'], true);
  assert.equal(date.props['aria-describedby'], 'sampling-request-date-error');
  const error = nodes(tree).find(node => node.props.id === 'sampling-request-date-error')!;
  assert.deepEqual(error.props.children, 'Tanggal request tidak valid (YYYY-MM-DD)');
  assert.equal(error.props.role, 'alert');
  // A pristine blank date is not flagged until the page reports an edit.
  const blank = harness();
  (blank.value as { requestDate: string }).requestDate = '';
  const untouched = blank.render();
  assert.equal(nodes(untouched).find(node => node.props.id === 'sampling-request-date')!.props['aria-invalid'], undefined);
  assert.equal(nodes(untouched).some(node => node.props.id === 'sampling-request-date-error'), false);
  // After the page marks the form as edited the required sentence appears.
  const flagged = harness(false, true);
  (flagged.value as { requestDate: string }).requestDate = '';
  const flaggedTree = flagged.render();
  assert.equal(nodes(flaggedTree).find(node => node.props.id === 'sampling-request-date')!.props['aria-invalid'], true);
  assert.deepEqual(nodes(flaggedTree).find(node => node.props.id === 'sampling-request-date-error')!.props.children, 'Tanggal wajib diisi (format YYYY-MM-DD)');
});

test('unit input offers meter/yard/kg/pcs/roll/lembar/pack and stays free text', () => {
  const h = harness();
  const tree = h.render();
  const unit = nodes(tree).find(node => node.props.id === 'request-unit-0')!;
  assert.equal(unit.props.list, 'request-unit-options-0');
  assert.equal(unit.props.readOnly, false);
  assert.deepEqual(nodes(tree).filter(node => node.type === 'option').map(node => node.props.value), ['meter', 'yard', 'kg', 'pcs', 'roll', 'lembar', 'pack']);
  (unit.props.onChange as (event: unknown) => void)({ target: { value: 'kain khusus' } });
  assert.equal((h.changes.at(-1) as { materials: { unit: string }[] }).materials[0].unit, 'kain khusus');
});

test('a new Client material row defaults to meter without overwriting a typed unit', () => {
  const h = harness();
  const tree = h.render();
  const add = nodes(tree).find(node => node.type === 'Button' && node.props.children === 'Tambah material Request')!;
  (add.props.onClick as () => void)();
  assert.equal((h.changes.at(-1) as { materials: { unit: string }[] }).materials[1].unit, 'meter');
  // The existing row keeps its exact saved unit.
  assert.equal((h.changes.at(-1) as { materials: { unit: string }[] }).materials[0].unit, 'YARD');
});

test('switching an empty Client draft to Konveksi clears the default unit', () => {
  const h = harness();
  (h.value as { materialSource: string; materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[] }).materialSource = 'CLIENT';
  (h.value as { materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[] }).materials[0] = { materialId: '', name: '', category: '', quantity: 0, unit: 'meter' };
  const tree = h.render();
  const source = nodes(tree).find(node => node.type === 'Select' && node.props.value === 'CLIENT')!;
  (source.props.onValueChange as (value: string) => void)('KONVEKSI');
  const changed = h.changes.at(-1) as { materialSource: string; materials: { unit: string }[] };
  assert.equal(changed.materialSource, 'KONVEKSI');
  assert.equal(changed.materials[0].unit, '');
});

test('showFieldErrors marks every invalid required control with aria-invalid', () => {
  const h = harness(false, true);
  (h.value as { size: string }).size = '';
  (h.value as { materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[] }).materials[0] = { materialId: '', name: '', category: '', quantity: 0, unit: '' };
  const tree = h.render();
  for (const id of ['sampling-size', 'request-material-name-0', 'request-category-0', 'request-quantity-0', 'request-unit-0']) {
    assert.equal(nodes(tree).find(node => node.props.id === id)!.props['aria-invalid'], true, id);
  }
  // A valid form has nothing flagged even when the page is in "edited" mode.
  const valid = harness(false, true).render();
  for (const id of ['sampling-size', 'request-material-name-0', 'request-category-0', 'request-quantity-0', 'request-unit-0']) {
    assert.equal(nodes(valid).find(node => node.props.id === id)!.props['aria-invalid'], undefined, id);
  }
});