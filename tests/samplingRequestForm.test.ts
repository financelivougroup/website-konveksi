import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { samplingAttemptVersion } from '../src/lib/sampling.ts';
import * as samplingFormErrors from '../src/lib/samplingFormErrors.ts';
import { renderSamplingMediaField } from './samplingMediaHarness.ts';

type Element = { type: unknown; props: Record<string, unknown> };
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  if (element.type === renderSamplingMediaField) return nodes(renderSamplingMediaField(element.props));
  return [element, ...nodes(element.props.children)];
}
function harness(disabled = false, showFieldErrors = false) {
  const exports: Record<string, (props: unknown) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingRequestDetailsForm.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState: (initial: unknown) => [initial, () => {}], useEffect: () => {} };
      if (name === '@/lib/sampling') return { samplingAttemptVersion };
      if (name === '@/lib/samplingFormErrors') return samplingFormErrors;
      if (name === '@/services/materialCatalog') return {};
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      if (name === './SamplingMediaField') return { SamplingMediaField: renderSamplingMediaField };
      throw new Error(name);
    },
  });
  const changes: unknown[] = [];
  const value = { size: 'L', requestDate: '2026-11-12', materialSource: 'CLIENT', materials: [{ materialId: 'fabric', name: 'Cotton', category: 'Fabric', quantity: 2, unit: 'YARD' }], additionalItems: '' };
  const render = (attempt: { sequence: number } | null = null, sampleCode: string | undefined = 'SMP-91') => exports.SamplingRequestDetailsForm({ value, disabled, showFieldErrors, onChange: (next: unknown) => changes.push(next), children: ['Product control', 'Client control'], sampleCode, clientCode: '01-LVU', attempt });
  return { render, changes, value };
}

test('Request renders approved row order, retained unit and explicit disabled media controls', () => {
  const tree = harness().render();
  assert.deepEqual(nodes(tree).filter(node => node.props['data-request-row']).map(node => node.props['data-request-row']), ['product-size', 'attempt-code', 'version-date', 'fabric-details', 'additional-items', 'fabric-category-quantity', 'client-code', 'pic-client', 'workcode-design']);
  // Document Sample is removed entirely; the design picker is wired (page owns it),
  // so without a page handler it stays enabled-by-default rather than force-disabled.
  assert.equal(nodes(tree).some(node => node.props.id === 'sampling-document'), false);
  const input = nodes(tree).find(node => node.props.id === 'sampling-design-photo')!;
  assert.equal(input.props.type, 'file');
  assert.notEqual(input.props.disabled, true);
  assert.doesNotMatch(String(input.props.title ?? ''), /Upload (belum tersedia|Request ditunda)/);
  const labels = nodes(tree).filter(node => node.type === 'Label');
  assert.ok(labels.some(node => Array.isArray(node.props.children) && node.props.children.join('') === 'Jumlah Kain (YARD)'));
  assert.equal(nodes(tree).find(node => node.props.id === 'sampling-version')?.props.value, 'Belum ada attempt');
  assert.equal(nodes(harness().render({ sequence: 2 })).find(node => node.props.id === 'sampling-version')?.props.value, '2');
});

test('Request labels Code separately from Kode Client and divides identity from version/date', () => {
  const tree = harness().render();
  const all = nodes(tree);
  assert.equal(all.find(node => node.type === 'Label' && node.props.htmlFor === 'sampling-code')?.props.children, 'Code');
  assert.equal(all.find(node => node.type === 'Label' && node.props.htmlFor === 'sampling-client-code')?.props.children, 'Kode Client');
  const children = tree.props.children as Element[];
  const attemptIndex = children.findIndex(node => node.props['data-request-row'] === 'attempt-code');
  assert.equal(children[attemptIndex + 1].type, 'Separator');
  assert.equal(children[attemptIndex + 1].props.orientation, 'horizontal');
  assert.equal(children[attemptIndex + 2].props['data-request-row'], 'version-date');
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

test('Request pairs one source column with repeated fabric details on desktop and stacks on mobile', () => {
  for (const materialSource of ['CLIENT', 'KONVEKSI']) {
    for (const disabled of [false, true]) {
      const h = harness(disabled);
      h.value.materialSource = materialSource;
      h.value.materials.push({ materialId: 'linen', name: 'Linen', category: 'Fabric', quantity: 3, unit: 'METER' });
      const tree = h.render();
      const row = nodes(tree).find(node => node.props['data-request-row'] === 'fabric-details')!;
      assert.equal(row.props.className, 'grid gap-3 sm:grid-cols-2');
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
