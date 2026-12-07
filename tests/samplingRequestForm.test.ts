import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { samplingAttemptVersion } from '../src/lib/sampling.ts';
import { renderSamplingMediaField } from './samplingMediaHarness.ts';

type Element = { type: unknown; props: Record<string, unknown> };
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  if (element.type === renderSamplingMediaField) return nodes(renderSamplingMediaField(element.props));
  return [element, ...nodes(element.props.children)];
}
function harness(disabled = false) {
  const exports: Record<string, (props: unknown) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingRequestDetailsForm.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState: (initial: unknown) => [initial, () => {}], useEffect: () => {} };
      if (name === '@/lib/sampling') return { samplingAttemptVersion };
      if (name === '@/services/materialCatalog') return {};
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      if (name === './SamplingMediaField') return { SamplingMediaField: renderSamplingMediaField };
      throw new Error(name);
    },
  });
  const changes: unknown[] = [];
  const value = { size: 'L', requestDate: '2026-11-12', materialSource: 'CLIENT', materials: [{ materialId: 'fabric', name: 'Cotton', category: 'Fabric', quantity: 2, unit: 'YARD' }], additionalItems: '' };
  const render = (attempt: { sequence: number } | null = null, sampleCode: string | undefined = 'SMP-91') => exports.SamplingRequestDetailsForm({ value, disabled, onChange: (next: unknown) => changes.push(next), children: ['Product control', 'Client control'], sampleCode, clientCode: '01-LVU', attempt });
  return { render, changes, value };
}

test('Request renders approved row order, retained unit and explicit disabled media controls', () => {
  const tree = harness().render();
  assert.deepEqual(nodes(tree).filter(node => node.props['data-request-row']).map(node => node.props['data-request-row']), ['product-size', 'attempt-code', 'version-date', 'fabric-details', 'additional-items', 'fabric-category-quantity', 'client-code', 'document-pic', 'workcode-design']);
  for (const id of ['sampling-document', 'sampling-design-photo']) {
    const input = nodes(tree).find(node => node.props.id === id)!;
    assert.equal(input.props.type, 'file'); assert.equal(input.props.disabled, true);
    assert.match(String(input.props.title), /Upload (belum tersedia|Request ditunda sampai integrasi Cloudflare)/);
  }
  const labels = nodes(tree).filter(node => node.type === 'Label');
  assert.ok(labels.some(node => Array.isArray(node.props.children) && node.props.children.join('') === 'Jumlah Kain (YARD)'));
  assert.equal(nodes(tree).find(node => node.props.id === 'sampling-version')?.props.value, 'Belum ada attempt');
  assert.equal(nodes(harness().render({ sequence: 2 })).find(node => node.props.id === 'sampling-version')?.props.value, '02');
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
