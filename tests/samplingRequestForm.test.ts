import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { samplingAttemptNumber, samplingProductCode } from '../src/lib/sampling.ts';
import * as samplingFormErrors from '../src/lib/samplingFormErrors.ts';

type Element = { type: unknown; props: Record<string, unknown> };
function expand(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expand);
  if (value && typeof value === 'object' && 'props' in value) {
    const element = value as Element;
    return typeof element.type === 'function' ? expand((element.type as (props: unknown) => unknown)(element.props)) : { ...element, props: { ...element.props, children: expand(element.props.children) } };
  }
  return value;
}
function nodes(value: unknown): Element[] {
  const expanded = expand(value);
  if (Array.isArray(expanded)) return expanded.flatMap(nodes);
  if (!expanded || typeof expanded !== 'object' || !('props' in expanded)) return [];
  const element = expanded as Element;
  return [element, ...nodes(element.props.children)];
}
function text(value: unknown): string {
  const expanded = expand(value);
  if (typeof expanded === 'string' || typeof expanded === 'number') return String(expanded);
  if (Array.isArray(expanded)) return expanded.map(text).join('');
  if (expanded && typeof expanded === 'object' && 'props' in expanded) return text((expanded as Element).props.children);
  return '';
}
function harness(disabled = false, showFieldErrors = false) {
  const exports: Record<string, (props: unknown) => Element> = {};
  const datePicker = (props: Record<string, unknown>) => {
    const iso = String(props.value ?? '');
    const display = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;
    return jsx.jsx('Input' as never, { id: props.id, type: 'text', value: display, disabled: props.disabled, required: props.required, onChange: (event: { target: { value: string } }) => (props.onChange as (value: string) => void)(event.target.value) } as never);
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingRequestDetailsForm.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === './samplingSettings.css') return {};
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState: (initial: unknown) => [initial, () => {}], useEffect: () => {} };
      if (name === '@/lib/sampling') return { samplingAttemptNumber, samplingProductCode };
      if (name === '@/lib/samplingFormErrors') return samplingFormErrors;
      if (name === '@/services/materialCatalog') return {};
      if (name === '@/components/AppDatePicker') return { AppDatePicker: datePicker };
      if (name === '@/components/Upload/FileField') return { FileField: 'FileField' };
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

test('compact create uses Data Client, Informasi Produk and Material order with compact label helpers', () => {
  for (const materialSource of ['CLIENT', 'KONVEKSI']) {
    const h = harness();
    (h.value as { materialSource: string }).materialSource = materialSource;
    const tree = h.render(null, 'SMP-91', true);
    const all = nodes(tree);
    assert.deepEqual(all.filter(node => node.type === 'h3').map(node => node.props.children), ['Data Client', 'Informasi Produk', 'Material']);
    assert.deepEqual(all.filter(node => node.props['data-request-row']).map(node => node.props['data-request-row']), ['client', 'pic-client', 'request-date', 'product-size', 'version', 'attempt', 'code', 'workcode', 'material-source', 'material-category-0', 'material-detail-0', 'material-quantity-0', 'additional-items']);
    assert.deepEqual(all.filter(node => node.type === 'Label').map(node => text(node.props.children)), ['Client *', 'PIC Client', 'Tanggal Request', 'Size', 'Version', 'Attempt', 'Code', 'Workcode Sample', 'Sumber Material Request', 'Kategori Kain', 'Detail Kain', 'Jumlah Kain (YARD)', 'Details Item Tambahan']);
    assert.ok(all.filter(node => node.props['data-request-row']).every(node => String(node.props.className).includes('sampling-compact-row')));
    const rendered = text(tree);
    const detailHint = materialSource === 'KONVEKSI' ? 'Material dari katalog aktif' : 'Nama atau detail kain';
    for (const hint of ['Pemilik request sample', 'Penanggung jawab request', 'Kapan sample diminta', 'Ukuran sample yang diminta', 'Versi desain aktif', 'Attempt sample saat ini', 'Kode sample tersimpan', 'Kode kerja sample', 'Asal material sample', 'Kategori kain', detailHint, 'Total kebutuhan kain', 'Item tambahan di luar kain']) {
      assert.ok(rendered.includes(hint), hint);
    }
  }
});

test('compact create keeps required-field flags, date preview and read-only placeholders', () => {
  const h = harness(false, true);
  (h.value as { size: string; requestDate: string; materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[] }).size = '';
  (h.value as { requestDate: string }).requestDate = '2026-12-25';
  (h.value as { materials: { materialId: string; name: string; category: string; quantity: number; unit: string }[] }).materials[0] = { materialId: '', name: '', category: '', quantity: 0, unit: '' };
  const tree = h.render(null, '', true);
  const fields = nodes(tree);
  for (const id of ['sampling-size', 'request-material-name-0', 'request-category-0', 'request-quantity-0', 'request-unit-0']) {
    assert.equal(fields.find(node => node.props.id === id)!.props['aria-invalid'], true, id);
  }
  const date = fields.find(node => node.props.id === 'sampling-request-date')!;
  assert.equal(date.props.type, 'text');
  assert.equal(date.props.value, '25/12/2026');
  assert.equal(fields.find(node => node.props.id === 'sampling-attempt')!.props.value, 'Belum ada attempt');
  assert.equal(fields.find(node => node.props.id === 'sampling-code')!.props.value, 'Belum disimpan');
  assert.equal(fields.find(node => node.props.id === 'sampling-workcode')!.props.value, 'Terisi setelah disimpan');
});

test('compact create rows align label/helper left and equal controls right in the panel container', () => {
  const css = readFileSync(new URL('../src/components/Sampling/samplingSettings.css', import.meta.url), 'utf8');
  assert.match(css, /\.sampling-row\.sampling-compact-row\s*\{[^}]*py-3\.5/s);
  assert.match(css, /grid-template-columns:\s*minmax\(160px,\s*44fr\)\s*minmax\(0,\s*56fr\)/);
  assert.match(css, /\.sampling-compact-row\s*>\s*:first-child\s*\{\s*padding-top:\s*0;/);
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

test('compact create explains an empty Konveksi material catalog instead of showing a silent dropdown', () => {
  const h = harness();
  (h.value as { materialSource: string }).materialSource = 'KONVEKSI';
  const rendered = text(h.render(null, '', true));
  assert.ok(rendered.includes('Katalog material Konveksi belum berisi material aktif. Tambahkan material di Master Data → Register Material.'));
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

test('Tanggal uses the shared AppDatePicker with ISO value and sends ISO changes', () => {
  const h = harness();
  (h.value as { requestDate: string }).requestDate = '2026-12-25';
  const tree = h.render();
  const date = nodes(tree).find(node => node.props.id === 'sampling-request-date')!;
  assert.equal(date.props.type, 'text');
  assert.equal(date.props.value, '25/12/2026');
  assert.equal(date.props.required, true);
  assert.equal(nodes(tree).some(node => node.props.id === 'sampling-request-date-hint' || node.props.id === 'sampling-request-date-error'), false);
  (date.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: '2026-12-26' } });
  assert.equal((h.changes.at(-1) as { requestDate: string }).requestDate, '2026-12-26');
});

test('Tanggal stays read-only in historical views and does not render a raw date error', () => {
  const disabled = harness(true);
  (disabled.value as { requestDate: string }).requestDate = '';
  const tree = disabled.render();
  const date = nodes(tree).find(node => node.props.id === 'sampling-request-date')!;
  assert.equal(date.props.disabled, true);
  assert.equal(date.props.required, true);
  assert.equal(nodes(tree).some(node => node.props.id === 'sampling-request-date-error'), false);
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