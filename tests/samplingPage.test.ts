import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as samplingDomain from '../src/lib/sampling.ts';
import * as designLinks from '../src/lib/designLinks.ts';
import * as samplingDesign from '../src/lib/samplingDesign.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { z } from 'zod';
import { formatCardDate, formatDate } from '../src/lib/dateFormat.ts';
import * as samplingFormErrors from '../src/lib/samplingFormErrors.ts';
import { loadStepTrail } from './stepTrailHarness.ts';

const StepTrail = loadStepTrail();

interface Element { type: unknown; props: Record<string, unknown> }
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  // Penanda langkahnya komponen bersama; dijabarkan supaya tombolnya ikut diperiksa.
  if (element.type === StepTrail) return [element, ...nodes(StepTrail(element.props))];
  return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const { type, props } = node as Element;
    if (type === 'OrderCardCover') return text([props.product, props.sizes, props.brand, props.children]);
    return text(props.children);
  }
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function boardCard(tree: unknown, code = 'SMP-91') {
  const card = nodes(tree).find(node => node.props['data-sampling-card'] === code);
  if (!card) throw new Error(`Missing Sampling card ${code}`);
  return card;
}
const request = { id: '11111111-1111-4111-8111-111111111111', sampleCode: 'SMP-91', clientId: '12', product: 'TEST shirt', revision: 0, stage: 'REQUEST', activeAttemptId: null, attempts: [] };
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(role = 'owner', overrides: Record<string, unknown> = {}, clientId = 12, designLinkRows: designLinks.DesignLink[] = []) {
  const setRole = (next: string) => { role = next; };
  const states: unknown[] = [];
  const effects: (() => void)[] = [];
  let cursor = 0;
  const calls: { method: string; input: unknown }[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  class TestFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() { this.result = 'data:image/jpeg;base64,AQID'; this.onload?.(); }
  }
  const service = {
    list: async (input: unknown) => { calls.push({ method: 'list', input }); return { data: { items: [request], nextRequestId: null }, error: null }; },
    get: async () => ({ data: request, error: null }),
    actionGet: async (input: unknown) => { calls.push({ method: 'actionGet', input }); return { data: null, error: null }; },
    recoverOperation: async (operation: { actionKey: string }) => { calls.push({ method: 'actionGet', input: operation.actionKey }); return { data: null, error: null }; },
    SamplingReadbackError: class extends Error {},
    ...Object.fromEntries(['createRequest', 'startAttempt', 'recordDecision', 'saveBomDraft', 'confirmBom'].map(method => [method, async (input: unknown) => { calls.push({ method, input }); return { data: null, error: new Error('RPC unavailable') }; }])),
    ...overrides,
  };
  const exports: Record<string, () => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/pages/SamplingPage.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, crypto, Error, URL, File, FileReader: TestFileReader, fetch: overrides.fetch, window: { addEventListener() {}, removeEventListener() {} },
    setTimeout: (callback: () => void) => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
      if (name === 'react') return {
        useState(initial: unknown) { const index = cursor++; if (!(index in states)) states[index] = initial; return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
        useRef(initial: unknown) { const index = cursor++; if (!(index in states)) states[index] = { current: initial }; return states[index]; },
        useEffect(effect: () => void) { const index = cursor++; if (!(index in states)) { states[index] = true; effects.push(effect); } },
      };
      if (name === '@/lib/dateFormat') return { formatCardDate, formatDate };
      if (name === '@/lib/sampling') return samplingDomain;
      if (name === '@/lib/samplingFormErrors') return samplingFormErrors;
      if (name === '@/lib/samplingDesign') return samplingDesign;
      if (name === '@/lib/designLinks') return designLinks;
      if (name === '@/hooks/useDesignLinks') return { useDesignLinks: () => ({ links: designLinkRows, reload: async () => {} }) };
      if (name === '@/lib/permissions') return { canManageRegisterProduct: (value: string | null | undefined) => value === 'owner' || value === 'inventory' };
      if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { role } }) };
      if (name === '@/services/samplingBilling') return {
        get: overrides.billingGet ?? (async (id: string) => { calls.push({ method: 'billingGet', input: id }); return { data: { candidates: [{ attemptId: '22222222-2222-4222-8222-222222222222', requestId: id, sampleCode: request.sampleCode, clientId: request.clientId, amountRupiah: 0, billed: false }], invoices: [] }, error: null }; }),
        issue: overrides.invoiceIssue ?? (async (input: unknown) => { calls.push({ method: 'invoiceIssue', input }); return { data: null, error: new Error('invoice response lost') }; }),
      };
      if (name === '@/services/sampling') return service;
      if (name === '@/components/StepTrail') return { StepTrail };
      if (name === '@/services/designRegister') return {
        listDesigns: overrides.listDesigns ?? (async () => []),
        createDesign: overrides.createDesign ?? (async (requestId: string, product: string, code: string, photos: unknown[]) => { calls.push({ method: 'createDesign', input: { requestId, product, code, photos } }); return 1; }),
      };
      if (name === '@/pages/RegisterProductPage') return { RegisterProductPage: 'RegisterProductPage' };
      if (name === '@/services/samplingRequestMedia') return {
        uploadSamplingRequestMedia: overrides.uploadDesignPhoto ?? (async (input: unknown) => { calls.push({ method: 'uploadDesignPhoto', input }); return { path: `${request.id}/design/33333333-3333-4333-8333-333333333333.jpg`, kind: 'design', fileName: 'design.jpg', contentType: 'image/jpeg', sizeBytes: 3, fileUrl: '' }; }),
        samplingRequestMediaUrl: (path: unknown) => typeof path === 'string' && path.startsWith(`${request.id}/design/`) ? `https://media.example/sampling-request-media/${path}` : null,
      };
      if (name === '@/lib/r2') return { MAX_SAMPLING_UPLOAD_BYTES: 20 * 1024 * 1024 };
      if (name === '@/services/registerClient') return { fetchAll: async () => ({ data: [{ id: clientId, namaClient: 'TEST client', kodeClient: 'TEST' }], error: null }) };
      if (name === '@/components/Sampling/SamplingRequestDetailsForm') return { SamplingRequestDetailsForm: 'SamplingRequestDetailsForm', EMPTY_REQUEST_DETAILS: { size: '', requestDate: '', materialSource: 'CLIENT', materials: [{ materialId: '', name: '', category: '', quantity: 0, unit: '' }], additionalItems: '' } };
      if (name.startsWith('@/components/')) return new Proxy({}, { get: (_, key) => String(key) });
      throw new Error(name);
    },
  });
  const render = () => { cursor = 0; const tree = exports.SamplingPage({}); effects.splice(0).forEach(effect => effect()); return tree; };
  const find = (type: string, label: string) => { const node = nodes(render()).find(node => node.type === type && (label === 'Simpan' ? text(node) === label : text(node).includes(label) || String(node.props['aria-label'] ?? '').includes(label))); assert.ok(node, `${type} ${label}`); return node; };
  const click = (label: string) => { if (label === 'Simpan') { (nodes(render()).find(node => node.type === 'form' && node.props.id === 'sampling-create')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); return; } const node = find('Button', label); (node.props.onClick as () => void)(); };
  const panel = () => { const node = nodes(render()).find(node => node.type === 'SamplingAttemptPanel'); assert.ok(node); return node!; };
  const flushSearch = () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(callback => callback()); };
  return { render, find, click, panel, calls, setRole, flushSearch };
}

test('Sampling search is live without an Enter hint and create blocks missing required fields', async () => {
  const h = harness(); h.render(); await tick();
  assert.equal(text(h.render()).includes('Tekan Enter untuk mencari'), false);
  h.click('Create New Sampling');
  const tree = h.render();
  assert.equal(nodes(tree).some(node => node.props.id === 'sampling-create-required'), false);
  assert.equal(h.find('Button', 'Simpan')!.props.disabled, true);
});

test('Register Product embeds as a tab with the supplied access level', async () => {
  const h = harness('owner'); h.render(); await tick();
  const tree = h.render();
  const tabs = nodes(tree).find(node => node.type === 'Tabs'); assert.ok(tabs);
  assert.deepEqual(nodes(tabs! as Element).filter(node => node.type === 'TabsTrigger').map(text), ['Sampling', 'Register Product']);
  const search = nodes(tree).find(node => node.props.role === 'search'); assert.ok(search);
  const row = nodes(tree).find(node => Array.isArray(node.props.children) && node.props.children.includes(search) && node.props.children.includes(tabs));
  assert.ok(row, 'Tabs dirender sebaris dengan form search Sampling');
  assert.match(String(search!.props.className), /\bw-full\b.*\bmd:w-80\b/);
  (tabs!.props.onValueChange as (value: string) => void)('register');
  const page = nodes(h.render()).find(node => node.type === 'RegisterProductPage'); assert.ok(page);
  assert.equal(page!.props.access, 'full');
  const passedTabs = page!.props.tabs as Element | undefined;
  assert.ok(passedTabs && passedTabs.type === 'Tabs', 'RegisterProductPage menerima tabs');
  assert.equal(nodes(h.render()).some(node => node.props['data-sampling-stage']), false);
  (passedTabs!.props.onValueChange as (value: string) => void)('sampling');
  assert.equal(nodes(h.render()).some(node => node.type === 'RegisterProductPage'), false);
  assert.equal(nodes(h.render()).filter(node => node.props['data-sampling-stage']).length, 4);
});

test('Sampling live search debounces typing and cancels the timer on submit', async () => {
  const inputs: Record<string, unknown>[] = [];
  const h = harness('staff', { list: async (input: Record<string, unknown>) => { inputs.push(input); return { data: { items: [request], nextRequestId: null }, error: null }; } });
  h.render(); await tick();
  assert.equal(inputs.length, 1);
  typeSearch(h, '  Client MIX  ');
  assert.equal(inputs.length, 1, 'typing waits for the debounce');
  h.flushSearch(); await tick();
  assert.equal(inputs.at(-1)?.search, 'Client MIX');
  typeSearch(h, 'new'); submitSearch(h); await tick();
  assert.equal(inputs.at(-1)?.search, 'new');
  assert.equal(inputs.filter(input => input.search === 'new').length, 1, 'submit cancels the pending debounce');
});

test('all current and historical Sampling stages omit billing and never load finance data', async () => {
  const stages = ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'];
  const labels = ['Request', 'Progress', 'Waiting Confirmation', 'Completed'];
  for (const role of ['owner', 'finance', 'inventory', 'staff']) {
    for (const [index, stage] of stages.entries()) {
      const h = harness(role, { get: async () => ({ data: { ...request, stage }, error: null }) });
      h.render(); await tick(); h.click('Buka SMP-91'); await tick();
      for (let viewed = index; viewed >= 0; viewed--) {
        h.click(labels[viewed]);
        assert.equal(h.panel().props.viewStage, stages[viewed]);
        const scroll = nodes(h.render()).find(node => 'data-sampling-detail-scroll' in node.props)!;
        assert.equal(scroll.props.className, 'min-h-0 flex-1 overflow-y-auto p-4 sm:p-8');
        assert.equal(nodes(h.render()).some(node => node.type === 'SamplingBillingPanel'), false);
        assert.doesNotMatch(text(h.render()), /Gabungkan kode sample client|Muat tagihan|Tambahkan tagihan|Invoice Sampling tersimpan|Terbit belum berarti lunas/);
        if (viewed === 0) h.find('SamplingRequestDetailsForm', '');
      }
      assert.equal(h.calls.some(call => ['billingGet', 'invoiceIssue', 'startAttempt'].includes(call.method)), false);
      if (stage === 'REQUEST') assert.equal(h.find('Button', 'Progress').props.disabled, true);
    }
  }
});

test('saved Request keeps modest inner padding with a compact divider directly after the stepper', async () => {
  const h = harness(); h.render(); await tick();
  h.click('Create New Sampling');
  h.click('Buka SMP-91'); await tick();
  for (const name of ['Konten Sampling']) {
    const section = nodes(h.render()).find(node => node.props['aria-label'] === name)!;
    const children = section.props.children as Element[];
    assert.equal(children[1].type, 'Separator');
    assert.equal(children[1].props.orientation, 'horizontal');
    assert.match(String(children[0].props.className), /py-2/);
    const scroll = nodes(section).find(node => 'data-sampling-create-scroll' in node.props || 'data-sampling-detail-scroll' in node.props)!;
    assert.match(String(scroll.props.className), /\bp-4\b/);
    assert.doesNotMatch(String(scroll.props.className), /max-w|mx-auto/);
  }
});

function searchInput(h: ReturnType<typeof harness>) { return h.find('Input', 'Cari Sampling'); }
function typeSearch(h: ReturnType<typeof harness>, value: string) { (searchInput(h).props.onChange as (event: unknown) => void)({ target: { value } }); }
function submitSearch(h: ReturnType<typeof harness>) {
  const form = nodes(h.render()).find(node => node.props.role === 'search'); assert.ok(form);
  (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {} });
}

test('Sampling search matches compact Production input and submits full server query across pages, refresh and clear', async () => {
  const inputs: Record<string, unknown>[] = [];
  const h = harness('staff', { list: async (input: Record<string, unknown>) => { inputs.push(input); return { data: { items: [request], nextRequestId: input.search === 'Client MIX' && !input.afterRequestId ? request.id : null }, error: null }; } });
  h.render(); await tick();
  assert.match(String(searchInput(h).props.className), /h-8 rounded-lg pl-8.*text-xs shadow-none/);
  assert.equal(searchInput(h).props.maxLength, 200);
  assert.ok(nodes(h.render()).some(node => node.type === 'Search' && String(node.props.className).includes('left-2.5')));
  typeSearch(h, '  Client MIX  '); assert.equal(inputs.length, 1);
  submitSearch(h); await tick();
  assert.equal(inputs.at(-2)?.search, 'Client MIX'); assert.equal(inputs.at(-2)?.afterRequestId, null);
  // Server is authoritative: even a card not matching the draft text remains visible.
  assert.ok(text(h.render()).includes('TEST shirt'));
  assert.equal(inputs.at(-1)?.afterRequestId, request.id); assert.equal(inputs.at(-1)?.search, 'Client MIX');
  typeSearch(h, 'new'); submitSearch(h); await tick(); assert.equal(inputs.at(-1)?.afterRequestId, null); assert.equal(inputs.at(-1)?.search, 'new');
  submitSearch(h); await tick(); assert.equal(inputs.at(-1)?.search, 'new');
  h.click('Hapus pencarian Sampling'); await tick();
  assert.equal(searchInput(h).props.value, ''); assert.equal('search' in inputs.at(-1)!, false); assert.equal(inputs.at(-1)?.afterRequestId, null);
});

test('board follows all cursors atomically, deduplicates by revision and reports continuation failure', async () => {
  const second = { ...request, id: 'second', sampleCode: 'SMP-92' };
  const third = { ...request, id: 'third', sampleCode: 'SMP-93' };
  const cursors: unknown[] = [];
  let fail = false;
  const h = harness('staff', { list: async ({ afterRequestId }: { afterRequestId: string | null }) => {
    cursors.push(afterRequestId);
    if (fail && afterRequestId) return { data: null, error: new Error('Continuation unavailable') };
    return { data: !afterRequestId ? { items: [{ ...request, revision: 2 }], nextRequestId: request.id }
      : afterRequestId === request.id ? { items: [{ ...request, product: 'Stale' }, second], nextRequestId: second.id }
      : { items: [third], nextRequestId: null }, error: null };
  } });
  h.render(); await tick();
  assert.deepEqual(cursors, [null, request.id, second.id]);
  assert.equal(nodes(h.render()).filter(node => node.props['aria-label'] === 'Buka SMP-91').length, 1);
  assert.doesNotMatch(text(h.render()), /Stale|Muat lebih banyak/);
  fail = true; submitSearch(h); await tick();
  const failed = nodes(h.render()).find(node => node.type === 'LoadError')!;
  assert.match(String(failed.props.error), /Continuation unavailable/);
  assert.equal(nodes(h.render()).some(node => node.props['aria-label'] === 'Board Sampling'), false, 'kolom kosong akan terbaca sebagai tidak ada request');
  fail = false; (failed.props.onRetry as () => void)(); await tick();
  assert.equal(nodes(h.render()).some(node => node.type === 'LoadError'), false);
  assert.equal(nodes(h.render()).filter(node => node.props['aria-label'] === 'Buka SMP-93').length, 1);
});

test('searching a production name also finds its linked sample and shows both names', async () => {
  const linked = { ...request, sampleCode: 'SMPL_TEST-01_AT-21', product: 'Pleats Pants' };
  const neighbour = { ...request, id: '99999999-9999-4999-8999-999999999999', sampleCode: 'SMPL_TEST-011_AT-1', product: 'Other Pants' };
  const link = { clientId: '12', client: 'TEST client', productId: 'TST-PNT-02', product: 'Gena Pants', orders: 2, sampleCode: 'SMPL_TEST-01', sampleProduct: 'Pleats Pants' };
  const inputs: Record<string, unknown>[] = [];
  const h = harness('staff', { list: async (input: Record<string, unknown>) => {
    inputs.push(input);
    return { data: { items: input.search === 'SMPL_TEST-01' ? [linked, neighbour] : [], nextRequestId: null }, error: null };
  } }, 12, [link]);
  h.render(); await tick();
  typeSearch(h, 'gena'); submitSearch(h); await tick(); await tick();
  assert.deepEqual(inputs.slice(-2).map(input => input.search), ['gena', 'SMPL_TEST-01']);
  const covers = nodes(h.render()).filter(node => node.type === 'OrderCardCover');
  assert.deepEqual(covers.map(node => [node.props.product, node.props.otherName]), [['Pleats Pants', 'Produksi: Gena Pants']]);
});

test('continuation is serialized and recovery-locked; search and delete replace accumulated results', async () => {
  const second = { ...request, id: 'second', sampleCode: 'SMP-92', product: 'Second shirt' };
  const inputs: Record<string, unknown>[] = [];
  let finish!: () => void;
  const h = harness('owner', {
    list: (input: Record<string, unknown>) => {
      inputs.push(input);
      if (input.afterRequestId) return new Promise(resolve => { finish = () => resolve({ data: { items: [second], nextRequestId: null }, error: null }); });
      return Promise.resolve({ data: { items: [request], nextRequestId: inputs.length === 2 ? request.id : null }, error: null });
    },
    deleteRequest: async () => ({ data: { deleted: true }, error: null }),
  });
  h.render(); await tick();
  submitSearch(h); await tick();
  assert.equal(searchInput(h).props.disabled, true);
  submitSearch(h); assert.equal(inputs.length, 3);
  finish(); await tick(); assert.ok(text(h.render()).includes('Second shirt'));
  typeSearch(h, 'server query'); submitSearch(h); await tick();
  assert.equal(inputs.at(-1)?.afterRequestId, null); assert.equal(text(h.render()).includes('Second shirt'), false);
  h.click('Buka SMP-91'); await tick();
  assert.equal(inputs.at(-1)?.afterRequestId, null); assert.equal(inputs.at(-1)?.search, 'server query');
  h.click('Hapus pencarian Sampling'); await tick();
  assert.equal(text(h.render()).includes('Second shirt'), false); assert.equal(inputs.at(-1)?.afterRequestId, null);
  h.click('Buka SMP-91'); await tick(); await (h.panel().props.onStartAttempt as () => Promise<void>)();
  const before = inputs.length;
  assert.equal(searchInput(h).props.disabled, true);
  submitSearch(h); await tick(); assert.equal(inputs.length, before);
});

test('Sampling lanes page independently by date then numeric SMP, reset on search and clamp after movement', async () => {
  const items = Array.from({ length: 32 }, (_, i) => ({ ...request, id: String(i), sampleCode: `SMP-${i + 91}`,
    stage: i < 21 ? 'REQUEST' : 'PROGRESS',
    requestDetails: i < 2 ? { requestDate: i === 1 ? '2026-09-01' : '2026-10-01' } : null }));
  const h = harness('owner', {
    list: async () => ({ data: { items, nextRequestId: null }, error: null }),
    get: async () => ({ data: items[2], error: null }),
    startAttempt: async () => ({ data: { latest: { ...items[2], stage: 'PROGRESS', revision: 1 } }, error: null }),
  });
  h.render(); await tick();
  function lane(stage: string) {
    const card = nodes(h.render()).find(node => node.props['data-sampling-stage'] === stage)!;
    const footer = nodes(card).find(node => node.type === 'KanbanPagination')!;
    const list = nodes(card).find(node => node.type === 'CardContent')!;
    assert.match(String(list.props.className), /overflow-y-auto/);
    assert.ok(!nodes(list).includes(footer));
    assert.equal(text(nodes(card).find(node => node.type === 'CardHeader')), `${footer.props.lane}${footer.props.total}`);
    return { page: footer.props.page, total: footer.props.total, key: (list as Element & { key: string }).key,
      change: footer.props.onPageChange as (page: number) => void,
      cards: nodes(list).map(node => node.props['aria-label']).filter(label => String(label).startsWith('Buka ')) };
  }
  const first = lane('REQUEST');
  assert.equal(first.total, 21); assert.equal(first.cards.length, 10);
  assert.deepEqual(first.cards.slice(0, 3), ['Buka SMP-91', 'Buka SMP-92', 'Buka SMP-111']);
  first.change(3);
  assert.notEqual(lane('REQUEST').key, first.key, 'new scroll container starts at the top');
  assert.deepEqual(lane('REQUEST').cards, ['Buka SMP-93']);
  assert.equal(lane('PROGRESS').page, 1);
  lane('PROGRESS').change(2); assert.equal(lane('REQUEST').page, 3);
  typeSearch(h, 'client'); submitSearch(h); await tick();
  assert.equal(lane('REQUEST').page, 1); assert.equal(lane('PROGRESS').page, 1);
  h.click('Hapus pencarian Sampling'); await tick();
  lane('REQUEST').change(3); lane('PROGRESS').change(2);
  h.click('Buka SMP-93'); await tick(); await (h.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(lane('REQUEST').page, 2); assert.equal(lane('REQUEST').cards.length, 10);
  assert.equal(lane('PROGRESS').page, 2); assert.equal(lane('PROGRESS').total, 12);
  assert.deepEqual(lane('PROGRESS').cards, ['Buka SMP-112', 'Buka SMP-93']);
});

test('empty server search preserves all lanes and create; pending reads and recovery reject search handlers', async () => {
  let finish!: () => void; let count = 0;
  const h = harness('owner', { list: () => { count++; return count === 1 ? Promise.resolve({ data: { items: [request], nextRequestId: null }, error: null }) : new Promise(resolve => { finish = () => resolve({ data: { items: [], nextRequestId: null }, error: null }); }); } });
  h.render(); await tick(); typeSearch(h, 'absent'); submitSearch(h);
  assert.equal(searchInput(h).props.disabled, true); submitSearch(h); assert.equal(count, 2);
  typeSearch(h, 'blocked'); assert.equal(searchInput(h).props.value, 'absent');
  finish(); await tick();
  assert.equal(nodes(h.render()).filter(node => node.props['data-sampling-stage']).length, 4);
  assert.equal(h.find('Button', 'Create New Sampling').props.disabled, false);
  const locked = harness(); locked.render(); await tick(); locked.click('Buka SMP-91'); await tick();
  await (locked.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(searchInput(locked).props.disabled, true); typeSearch(locked, 'forbidden'); submitSearch(locked);
  assert.equal(searchInput(locked).props.value, ''); assert.equal(locked.calls.filter(call => call.method === 'list').length, 1);
});

test('late initial list success or failure cannot replace newer searched results', async () => {
  for (const fail of [false, true]) {
    let settle!: () => void; let count = 0;
    const h = harness('owner', { list: () => { count++; if (count > 1) return Promise.resolve({ data: { items: [], nextRequestId: null }, error: null }); return new Promise((resolve, reject) => { settle = () => fail ? reject(new Error('stale initial failure')) : resolve({ data: { items: [request], nextRequestId: null }, error: null }); }); } });
    h.render(); typeSearch(h, 'new search'); submitSearch(h); await tick(); settle(); await tick();
    assert.equal(text(h.render()).includes('TEST shirt'), false);
    assert.equal(text(h.render()).includes('stale initial failure'), false);
    assert.equal(nodes(h.render()).filter(node => node.props['data-sampling-stage']).length, 4);
  }
});

test('reachable Sampling URL/nav preserves the existing shell and guards unresolved navigation', async () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const sidebar = readFileSync(new URL('../src/components/Layout/AppSidebar.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("location.pathname === '/sampling'"));
  assert.ok(app.includes("navigate('/sampling')"));
  assert.ok(app.includes('(diSampling || samplingUnresolved) ? <SamplingPage'));
  assert.ok(app.includes('if (samplingUnresolved)'));
  assert.ok(sidebar.includes("currentView={samplingActive ? 'sampling' : currentView}"));
  assert.ok(sidebar.includes('onSwitchView={onSwitchView}'));
});

test('failed manual start holds UUID attempt, exact revision and key across recovery without duplicate submissions', async () => {
  const h = harness(); h.render(); await tick();
  h.click('Buka SMP-91'); await tick();
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(h.panel().props.pending, true);
  assert.ok(text(h.render()).includes('RPC unavailable'));
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(h.calls.filter(call => call.method === 'startAttempt').length, 1);
  h.click('Periksa / ulangi'); await tick();
  const starts = h.calls.filter(call => call.method === 'startAttempt');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0].input, starts[1].input);
  const input = starts[0].input as { actionKey: string; attemptId: string; expectedRevision: number };
  assert.match(input.actionKey, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(input.actionKey, input.attemptId);
  assert.equal(input.expectedRevision, 0);
  assert.equal(h.calls.filter(call => call.method === 'actionGet').length, 1);
});

test('approval refreshes the promoted Register parent on the open detail and Completed card', async () => {
  const active = { ...request, sampleCode: 'SMPL_CSC-28_AT-1', stage: 'WAITING_CONFIRMATION', activeAttemptId: 'a', attempts: [{ id: 'a', sequence: 1, bomRevisions: [] }] };
  const latest = { ...active, revision: 1, stage: 'COMPLETED', attempts: [{ ...active.attempts[0], decision: { value: 'APPROVED' } }] };
  const intake = { id: -1, clientId: 12, sampleCode: 'AD_CSC-28' };
  const master = { ...intake, id: 23 };
  let promoted = false;
  const h = harness('owner', {
    list: async () => ({ data: { items: [active], nextRequestId: null } }), get: async () => ({ data: active }),
    listDesigns: async () => [promoted ? master : intake],
    recordDecision: async () => { promoted = true; return { data: { latest } }; },
  });
  const image = (tree: unknown) => nodes(tree).find(node => node.type === 'SamplingDesignImage')?.props.design;
  h.render(); await tick(); h.click(`Buka ${active.sampleCode}`); await tick();
  assert.equal(image(detailAside(h)), intake);
  await (h.panel().props.onDecision as (...args: unknown[]) => Promise<void>)('APPROVED', '', null, null); await tick();
  assert.equal(image(detailAside(h)), master);
  assert.equal(image(boardCard(h.render(), active.sampleCode)), master);
});

test('decision/BOM callbacks use exact saved target and exclude forged audit fields', async () => {
  const active = { ...request, revision: 6, activeAttemptId: '22222222-2222-4222-8222-222222222222', attempts: [{ id: '22222222-2222-4222-8222-222222222222', bomRevisions: [{ revision: 3 }] }] };
  for (const [callback, method, args] of [
    ['onDecision', 'recordDecision', ['APPROVED', '', null, null]],
    ['onSaveBom', 'saveBomDraft', [[{ id: 'line', category: 'Fabric', materialId: 'fabric', quantity: 1.5, unit: 'm' }], 'CLIENT']],
    ['onConfirmBom', 'confirmBom', [3, 'confirmed', '2026-11-07', null]],
  ] as const) {
    const h = harness('inventory', { get: async () => ({ data: active, error: null }) }); h.render(); await tick();
    h.click('Buka SMP-91'); await tick();
    await (h.panel().props[callback] as (...args: unknown[]) => Promise<void>)(...args);
    const input = h.calls.find(call => call.method === method)?.input as Record<string, unknown>;
    assert.equal(input.expectedRevision, 6); assert.equal(input.attemptId, active.activeAttemptId);
    assert.equal(input.requestId, active.id);
    if (method === 'saveBomDraft') assert.equal(input.expectedBomRevision, 3);
    else assert.deepEqual(Object.keys(input.audit as object).sort(), ['clientReportedDate', 'evidenceRef', 'note']);
    if (method === 'recordDecision') assert.equal((input.audit as { clientReportedDate: unknown }).clientReportedDate, null);
  }
});

test('unsafe numeric client IDs visibly block create, and non-writers cannot call mutation callbacks', async () => {
  const unsafe = harness('owner', {}, Number.MAX_SAFE_INTEGER + 1); unsafe.render(); await tick();
  assert.ok(text(unsafe.render()).includes('Client ID tidak aman'));
  const h = harness('staff'); h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(h.calls.filter(call => call.method === 'startAttempt').length, 0);
  assert.equal(h.find('Button', 'Create New Sampling').props.disabled, true);
  assert.equal(h.find('Button', 'Create New Sampling').props.title, 'Hanya Owner/Inventory/Finance yang dapat membuat request.');
});

test('creating a request inserts the verified request into the list without billing', async () => {
  const created = { ...request, id: '55555555-5555-4555-8555-555555555555', sampleCode: 'SMP-94', clientId: '13', product: 'New shirt' };
  const h = harness('owner', {
    createRequest: async () => ({ data: { latest: created, receipt: { appliedRevision: 0 } }, error: null }),
    startAttempt: async (input: { attemptId: string }) => ({ data: { latest: { ...created, revision: 1, stage: 'PROGRESS', activeAttemptId: input.attemptId, attempts: [{ id: input.attemptId, sequence: 1, stage: 'PROGRESS', bomRevisions: [] }] }, receipt: { appliedRevision: 1 } }, error: null }),
  });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  h.click('Create New Sampling');
  const client = nodes(h.render()).find(node => node.type === 'Select' && nodes(node).some(el => el.props.id === 'sampling-client')); assert.ok(client);
  (client.props.onValueChange as (value: string) => void)('13');
  const product = nodes(h.render()).find(node => node.type === 'Input' && node.props.id === 'sampling-product'); assert.ok(product);
  (product.props.onChange as (event: unknown) => void)({ target: { value: 'New shirt' } });
  (nodes(h.render()).find(node => node.type === 'SamplingRequestDetailsForm')!.props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  // Creating returns to the Kanban board with the verified request visible.
  h.find('Button', 'Buka SMP-94');
  assert.equal(nodes(h.render()).some(node => node.type === 'SamplingBillingPanel'), false);
  assert.equal(nodes(h.render()).some(node => node.type === 'SamplingAttemptPanel'), false);
  assert.ok(text(h.render()).includes('New shirt'));
});

test('creation lives under the Request lane header without refresh button or noisy guidance', async () => {
  const h = harness(); h.render(); await tick();
  const tree = h.render();
  const lane = nodes(tree).find(node => node.props['data-sampling-stage'] === 'REQUEST'); assert.ok(lane);
  const content = nodes(lane).find(node => node.type === 'CardContent'); assert.ok(content);
  const create = nodes(content).find(node => node.type === 'Button' && text(node).includes('Create New Sampling')); assert.ok(create);
  assert.equal(nodes(tree).filter(node => node.type === 'Button' && text(node).includes('Create New Sampling')).length, 1);
  assert.equal(create.props.variant, 'outline');
  assert.match(String(create.props.className), /w-full/);
  assert.match(String(create.props.className), /justify-start/);
  assert.ok(nodes(create).some(node => node.type === 'Plus'));
  assert.equal(nodes(tree).some(node => node.type === 'Button' && node.props['aria-label'] === 'Muat ulang'), false);
  assert.equal(nodes(tree).some(node => node.type === 'RefreshCw'), false);
  assert.ok(!text(tree).includes('Request baru'));
  assert.ok(!text(tree).includes('Request, attempt dan BOM per pcs.'));
  assert.ok(!text(tree).includes('Hanya Owner/Inventory'));
  const scope = nodes(tree).find(node => node.type === 'p' && text(node).includes('request dimuat')); assert.ok(scope);
  assert.match(String(scope.props.className), /sr-only/);
  assert.equal(h.calls.filter(call => call.method === 'list').length, 1);
});

test('empty Sampling board keeps all four lanes and honest loaded-page counts', async () => {
  const h = harness('finance', { list: async () => ({ data: { items: [], nextRequestId: null }, error: null }) });
  h.render(); await tick();
  const lanes = nodes(h.render()).filter(node => node.props['data-sampling-stage']);
  assert.deepEqual(lanes.map(node => node.props['data-sampling-stage']), ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']);
  for (const lane of lanes) assert.ok(text(lane).includes('Belum ada kartu'));
  assert.ok(text(h.render()).includes('0 request dimuat'));
  assert.equal(nodes(h.render()).filter(node => node.type === 'Table').length, 0);
});

test('cards follow authoritative stages, show active attempt/decision and registered client name', async () => {
  const items = ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'].map((stage, index) => ({
    ...request, id: `${index}`, sampleCode: `SMP-${index}`, stage,
    activeAttemptId: stage === 'REQUEST' ? null : 'active',
    attempts: stage === 'REQUEST' ? [] : [
      { id: 'old', sequence: 1, decision: { value: 'REJECTED' }, stage: 'PROGRESS', bomRevisions: [] },
      { id: 'active', sequence: 2, decision: { value: stage === 'PROGRESS' ? 'REJECTED' : 'APPROVED' }, stage, bomRevisions: [] },
    ],
  }));
  const cursors: unknown[] = [];
  const h = harness('owner', { list: async (input: unknown) => { cursors.push(input); return { data: { items, nextRequestId: cursors.length === 1 ? 'next' : null }, error: null }; } });
  h.render(); await tick();
  const lanes = nodes(h.render()).filter(node => node.props['data-sampling-stage']);
  lanes.forEach((lane, index) => {
    assert.ok(text(lane).includes(`SMP-${index}`));
    assert.ok(text(lane).includes('TEST client'));
    assert.equal(nodes(lane).filter(node => node.type === 'Button' && node.props['aria-label']).length, 1);
  });
  assert.ok(text(lanes[1]).includes('Rejected'));
  assert.ok(text(lanes[1]).includes('Att. 2'));
  assert.doesNotMatch(text(lanes[1]), /v\d+/);
  assert.ok(text(lanes[1]).includes('1 rejected dalam riwayat'));
  assert.equal(cursors.length, 2);
  assert.equal((cursors.at(-1) as { afterRequestId: string }).afterRequestId, 'next');
});

test('completed card relies on its stage instead of an Approved bubble', async () => {
  const approved = {
    ...request, stage: 'COMPLETED', activeAttemptId: 'active',
    attempts: [{ id: 'active', sequence: 1, stage: 'COMPLETED', decision: { value: 'APPROVED' }, bomRevisions: [] }],
  };
  const h = harness('owner', { list: async () => ({ data: { items: [approved], nextRequestId: null }, error: null }) });
  h.render(); await tick();
  const card = boardCard(h.render());
  assert.equal(text(card).includes('Approved'), false, 'completed stage already implies approval');
  assert.equal(nodes(card).some(node => node.type === 'Badge' && text(node) === 'Approved'), false);
});

test('board card mirrors the compact reference hierarchy with shared cover, version, attempt and request identity', async () => {
  const details = { picClient: '  Ana Wijaya  ', requestDate: '2026-10-29', size: 'M', materialSource: 'CLIENT', materials: [], additionalItems: '' };
  const cardRequest = {
    ...request, stage: 'PROGRESS', activeAttemptId: 'active', requestDetails: details,
    attempts: [{ id: 'active', sequence: 3, designVersion: 1, stage: 'PROGRESS', decision: { value: 'REJECTED' }, bomRevisions: [] }],
  };
  const h = harness('owner', { list: async () => ({ data: { items: [cardRequest], nextRequestId: null }, error: null }) });
  h.render(); await tick();
  const card = boardCard(h.render());
  assert.match(String(card.props.className), /rounded-xl.*bg-white.*p-3.*shadow-none/);
  const cover = nodes(card).find(node => node.type === 'OrderCardCover');
  if (!cover) throw new Error('Missing OrderCardCover');
  assert.equal(cover.props.product, 'TEST shirt');
  assert.equal(cover.props.brand, 'TEST client');
  assert.equal(cover.props.sizes, 'M');
  assert.equal(nodes(cover).find(node => node.type === 'SamplingDesignImage')?.props.className, 'absolute inset-0 size-full object-cover');
  assert.equal(nodes(cover).some(node => node.type === 'Button' || node.type === 'Badge'), false);
  assert.deepEqual(nodes(card).filter(node => node.type === 'Badge').map(text), ['v1', 'Att. 3', 'Rejected']);
  const footer = nodes(card).find(node => String(node.props.className).includes('border-t'));
  if (!footer) throw new Error('Missing card footer');
  assert.match(String(footer.props.className), /text-\[11px\]/);
  assert.equal(text(footer), 'PIC.Ana WijayaDate Request.29 Okt 2026');
  assert.ok(nodes(footer).some(node => String(node.props.className).includes('text-right') && text(node).includes('29 Okt 2026')));
});

test('card cover uses the request size, including combined sizes', async () => {
  for (const size of ['S', 'S/M', 'M', 'One Size', '', '   ', undefined]) {
    const item = { ...request, requestDetails: { ...richDetails, size: size && `  ${size}  ` } };
    const h = harness('finance', { list: async () => ({ data: { items: [item], nextRequestId: null }, error: null }) });
    h.render(); await tick();
    const cover = nodes(boardCard(h.render())).find(node => node.type === 'OrderCardCover');
    if (!cover) throw new Error('Missing OrderCardCover');
    assert.equal(cover.props.sizes, size?.trim());
  }
});

test('board card omits absent attempt badges, PIC and date instead of inventing values', async () => {
  const h = harness('owner');
  h.render(); await tick();
  let card = boardCard(h.render());
  assert.equal(nodes(card).filter(node => node.type === 'Badge').length, 0);
  assert.ok(!text(card).includes('Att.'));
  assert.ok(!text(card).includes('Belum ada attempt'));
  assert.ok(!text(card).includes('PIC'));
  assert.ok(!text(card).includes('Request'));
  assert.ok(text(card).includes('TEST client'));

  const blank = { ...request, requestDetails: { ...richDetails, picClient: '   ', requestDate: '' } };
  const blanked = harness('owner', { list: async () => ({ data: { items: [blank], nextRequestId: null }, error: null }) });
  blanked.render(); await tick();
  card = boardCard(blanked.render());
  assert.ok(!text(card).includes('PIC'));
  assert.ok(!text(card).includes('Request'));
  assert.ok(!text(card).includes('—'));

  const unknownClient = harness('owner', {}, 99);
  unknownClient.render(); await tick();
  card = boardCard(unknownClient.render());
  assert.ok(text(card).includes('Nama client tidak tersedia · ID 12'));
});

test('board card keeps one open button whose disabled state follows loading and recovery locks', async () => {
  let finishRead!: () => void;
  const h = harness('owner', { get: () => new Promise(resolve => { finishRead = () => resolve({ data: request, error: null }); }) });
  h.render(); await tick();
  const card = h.find('Button', 'Buka SMP-91');
  assert.equal(nodes(h.render()).filter(node => node.props['aria-label'] === 'Buka SMP-91').length, 1);
  (card.props.onClick as () => void)();
  assert.equal(h.find('Button', 'Buka SMP-91').props.disabled, true);
  finishRead(); await tick();
  assert.equal(h.find('Button', 'Buka SMP-91').props.disabled, false);

  let finishStart!: () => void;
  const locked = harness('owner', { startAttempt: () => new Promise(resolve => { finishStart = () => resolve({ data: null, error: new Error('ambiguous') }); }) });
  locked.render(); await tick(); locked.click('Buka SMP-91'); await tick();
  const starting = (locked.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(locked.find('Button', 'Buka SMP-91').props.disabled, true);
  finishStart(); await starting;
  assert.equal(locked.find('Button', 'Buka SMP-91').props.disabled, true);
});

test('creation stays visible but restricted, and Owner/Inventory/Finance can open the existing form', async () => {
  for (const role of ['owner', 'inventory', 'finance', 'staff', 'supervisor']) {
    const h = harness(role); h.render(); await tick();
    const allowed = role === 'owner' || role === 'inventory' || role === 'finance';
    assert.equal(h.find('Button', 'Create New Sampling').props.disabled, !allowed);
    h.click('Create New Sampling'); // Even a directly invoked handler must preserve authorization.
    const dialog = nodes(h.render()).find(node => node.type === 'Dialog' && nodes(node).some(child => child.type === 'DialogTitle' && text(child) === 'Request sample baru'));
    assert.equal(dialog?.props.open, allowed);
  }
  const unsafe = harness('finance', {}, Number.MAX_SAFE_INTEGER + 1); unsafe.render(); await tick();
  assert.ok(text(unsafe.render()).includes('Nama client tidak tersedia · ID 12'));
});

function createDialog(h: ReturnType<typeof harness>) {
  const dialog = nodes(h.render()).find(node => node.type === 'Dialog' && nodes(node).some(child => child.type === 'DialogTitle' && text(child) === 'Request sample baru'));
  assert.ok(dialog);
  return dialog;
}

function chooseClient(h: ReturnType<typeof harness>, id: string) {
  const select = nodes(createDialog(h)).find(node => node.type === 'Select' && nodes(node).some(el => el.props.id === 'sampling-client') && nodes(node).some(child => child.props.id === 'sampling-client'))!;
  (select.props.onValueChange as (value: string) => void)(id);
}

test('new request omits empty history and pins actions', async () => {
  const h = harness('finance'); h.render(); await tick(); h.click('Create New Sampling');
  const dialog = createDialog(h);
  assert.equal(dialog.props.open, true);
  const content = nodes(dialog).find(node => node.type === 'DialogContent')!;
  assert.match(String(content.props.className), /88dvh.*84vw/);
  assert.equal(content.props.showCloseButton, false);
  const layout = nodes(dialog).find(node => 'data-sampling-create-layout' in node.props)!;
  assert.match(String(layout.props.className), /gap-3.*1fr.*2fr/);
  const panels = layout.props.children as Element[];
  assert.equal(panels.length, 3);
  for (const panel of panels.filter(Boolean)) assert.match(String(panel.props.className), /border bg-background/);
  assert.ok(nodes(panels[0]).some(node => node.props.id === 'sampling-product'));
  assert.ok(!nodes(dialog).some(node => node.props.type === 'file'));
  assert.ok(nodes(panels[0]).some(node => node.type === 'SamplingDesignImage'));
  assert.ok(!panels[1]);
  assert.equal(createEditor(h).props.compactCreate, true);
  assert.equal(nodes(dialog).some(node => node.type === 'nav' || node.type === 'SamplingAttemptPanel'), false);
  assert.equal(nodes(h.render()).some(node => node.type === 'PillTabs' || node.props.role === 'tabpanel'), false);
  const scroll = nodes(panels[2]).find(node => 'data-sampling-create-scroll' in node.props)!;
  assert.match(String(scroll.props.className), /overflow-y-auto/);
  assert.equal(nodes(scroll).some(node => node.type === 'footer'), false);
  assert.ok(nodes(panels[2]).some(node => node.type === 'footer' && text(node).includes('Simpan')));
  h.click('Batal'); assert.equal(createDialog(h).props.open, false);
});

test('unsaved create keeps exact payload and visible recovery while pending or ambiguous, then opens verified detail', async () => {
  let finish!: () => void;
  const inputs: Record<string, unknown>[] = [];
  let replay = false;
  const h = harness('finance', { createRequest: (input: Record<string, unknown>) => {
    inputs.push(input);
    if (replay) return Promise.resolve({ data: { latest: { ...request, product: 'Draft shirt' } }, error: null });
    return new Promise(resolve => { finish = () => resolve({ data: null, error: new Error('create response lost') }); });
  } });
  h.render(); await tick(); h.click('Create New Sampling');
  const client = nodes(createDialog(h)).find(node => node.type === 'Select' && nodes(node).some(el => el.props.id === 'sampling-client')); assert.ok(client);
  (client.props.onValueChange as (value: string) => void)('12');
  const product = nodes(createDialog(h)).find(node => node.props.id === 'sampling-product'); assert.ok(product);
  (product.props.onChange as (event: unknown) => void)({ target: { value: '  Draft shirt  ' } });
  (nodes(createDialog(h)).find(node => node.type === 'SamplingRequestDetailsForm')!.props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); h.click('Simpan'); h.click('Batal');
  (createDialog(h).props.onOpenChange as (value: boolean) => void)(false);
  assert.equal(createDialog(h).props.open, true); assert.equal(inputs.length, 1);
  assert.equal(inputs[0].clientId, '12'); assert.equal(inputs[0].product, 'Draft shirt');
  assert.deepEqual(Object.keys(inputs[0]).sort(), ['actionKey', 'clientId', 'product', 'requestDetails']);
  assert.match(String(inputs[0].actionKey), /^[0-9a-f-]{36}$/);
  finish(); await tick();
  h.click('Batal'); (createDialog(h).props.onOpenChange as (value: boolean) => void)(false);
  assert.equal(createDialog(h).props.open, true);
  assert.ok(text(createDialog(h)).includes('create response lost'));
  assert.ok(text(createDialog(h)).includes('Operasi belum terselesaikan'));
  assert.ok(text(createDialog(h)).includes(String(inputs[0].actionKey)));
  (client.props.onValueChange as (value: string) => void)('13');
  (product.props.onChange as (event: unknown) => void)({ target: { value: 'Forged draft' } });
  const currentProduct = nodes(createDialog(h)).find(node => node.props.id === 'sampling-product'); assert.ok(currentProduct);
  assert.equal(currentProduct.props.value, '  Draft shirt  ');
  replay = true; h.click('Periksa / ulangi operasi yang sama'); await tick();
  assert.equal(inputs.length, 2); assert.deepEqual(inputs[1], inputs[0]);
  assert.equal(createDialog(h).props.open, false);
  assert.equal(nodes(h.render()).some(node => node.type === 'SamplingAttemptPanel'), false);
  assert.ok(text(h.render()).includes('Draft shirt'));
  // A verified receipt removes the unresolved-operation alert and its action key automatically.
  assert.equal(text(h.render()).includes('Operasi belum terselesaikan'), false);
  assert.equal(text(h.render()).includes('Action key:'), false);
});

function detailDialog(h: ReturnType<typeof harness>) {
  const dialog = nodes(h.render()).find(node => node.type === 'Dialog' && nodes(node).some(child => child.type === 'DialogDescription' && text(child).startsWith('Detail Sampling')));
  assert.ok(dialog);
  return dialog;
}
function dismissDetail(h: ReturnType<typeof harness>) {
  (detailDialog(h).props.onOpenChange as (open: boolean) => void)(false);
}

test('card opens one bounded overlay containing all detail, leaving the board mounted; close/reopen fetches current record without billing', async () => {
  let reads = 0;
  const h = harness('finance', { get: async () => ({ data: { ...request, revision: reads++, product: `Current shirt ${reads}` }, error: null }) });
  h.render(); await tick();
  assert.equal(detailDialog(h).props.open, false);
  h.click('Buka SMP-91'); await tick();
  let dialog = detailDialog(h);
  assert.equal(dialog.props.open, true);
  assert.ok(text(dialog).includes('SMP-91 · Current shirt 1'));
  assert.equal(nodes(dialog).filter(node => node.type === 'SamplingAttemptPanel').length, 1);
  assert.equal(nodes(dialog).filter(node => node.type === 'SamplingBillingPanel').length, 0);
  assert.equal(nodes(h.render()).filter(node => node.type === 'SamplingAttemptPanel').length, 1);
  assert.ok(nodes(h.render()).some(node => node.props['aria-label'] === 'Board Sampling'));
  const content = nodes(dialog).find(node => node.type === 'DialogContent'); assert.ok(content);
  assert.match(String(content.props.className), /max-h-\[calc\(100dvh-2rem\)\]/);
  assert.ok(nodes(content).some(node => String(node.props.className).includes('overflow-y-auto')));
  dismissDetail(h);
  assert.equal(detailDialog(h).props.open, false);
  assert.equal(nodes(h.render()).filter(node => node.type === 'SamplingAttemptPanel').length, 0);
  h.click('Buka SMP-91'); await tick();
  dialog = detailDialog(h);
  assert.equal(dialog.props.open, true);
  assert.ok(text(dialog).includes('Current shirt 2'));
  assert.equal(reads, 2);
  assert.equal(h.calls.filter(call => call.method === 'billingGet').length, 0);
});

test('detail shell matches production hierarchy with two white panels and a bounded inner workspace', async () => {
  const h = harness(); h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  const dialog = detailDialog(h);
  const content = nodes(dialog).find(node => node.type === 'DialogContent'); assert.ok(content);
  assert.match(String(content.props.className), /w-\[98vw\]/);
  assert.match(String(content.props.className), /sm:max-w-none/);
  assert.match(String(content.props.className), /bg-muted\/90/);
  const layout = nodes(dialog).find(node => 'data-sampling-detail-layout' in node.props); assert.ok(layout);
  const layoutClass = String(layout.props.className);
  assert.match(layoutClass, /grid-rows-\[minmax\(150px,30%\)_minmax\(0,1fr\)\]/);
  assert.match(layoutClass, /md:grid-cols-\[minmax\(190px,23fr\)_minmax\(0,77fr\)\]/);
  assert.match(layoutClass, /\bgap-3\b/);
  assert.match(layoutClass, /\bmd:gap-4\b/);
  const panels = (layout.props.children as Element[]).filter(node => node && typeof node === 'object');
  assert.deepEqual(Array.from(panels, node => node.type), ['aside', 'section']);
  for (const panel of panels) assert.match(String(panel.props.className), /bg-background/);
  assert.ok(text(panels[0]).includes('TEST shirt'));
  assert.ok(text(panels[0]).includes('SMP-91'));
  // Client lives on the board card and Request form; the detail identity panel is a 2x2 grid without it.
  assert.equal(text(panels[0]).includes('TEST client'), false);
  const portrait = nodes(panels[0]).find(node => 'data-sampling-detail-photo' in node.props); assert.ok(portrait);
  assert.match(String(portrait.props.className), /absolute inset-0/);
  assert.ok(text(portrait).includes('Foto sample belum tersedia'));
  assert.equal(nodes(portrait).filter(node => node.type === 'img' || node.type === 'Input').length, 0);
  assert.equal(nodes(panels[0]).some(node => String(node.props.className).includes('aspect-[9/16]')), false);
  const workspace = panels[1];
  assert.match(String(workspace.props.className), /min-h-0.*overflow-hidden/);
  const scroll = nodes(workspace).find(node => 'data-sampling-detail-scroll' in node.props); assert.ok(scroll);
  assert.match(String(scroll.props.className), /min-h-0 flex-1.*overflow-y-auto/);
  assert.ok(nodes(scroll).some(node => node.type === 'SamplingAttemptPanel'));
  assert.equal(nodes(scroll).some(node => node.type === 'SamplingBillingPanel'), false);
  assert.equal(nodes(scroll).filter(node => node.type === 'nav').length, 0);
  const children = workspace.props.children as Element[];
  assert.ok(nodes(children[0]).some(node => node.type === 'nav'));
  assert.equal(children[1].type, 'Separator');
  assert.equal(children[2], false);
  assert.equal(nodes(workspace).some(node => node.type === 'h2'), false);
  assert.equal(children[3], scroll);
  assert.match(String((scroll!.props.children as Element).props.className), /mx-auto.*max-w-\[650px\]/);
});

test('detail stage headings are screen-reader only while lane labels and stepper stay visible', async () => {
  for (const stage of ['PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']) {
    const h = harness('owner', { get: async () => ({ data: { ...request, stage }, error: null }) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    const headings = nodes(detailDialog(h)).filter(node => node.type === 'h2');
    assert.equal(headings.length, 1); assert.equal(headings[0].props.className, 'sr-only');
    const label = stage === 'WAITING_CONFIRMATION' ? 'Waiting Confirmation' : stage === 'PROGRESS' ? 'Progress' : 'Completed';
    assert.equal(text(headings[0]), label);
    assert.ok(nodes(h.render()).some(node => node.type === 'CardTitle' && text(node) === label));
    const nav = nodes(detailDialog(h)).find(node => node.props['aria-label'] === 'Tahap Sampling'); assert.ok(nav);
    assert.ok(nodes(nav).some(node => node.type === 'Button' && node.props['aria-label'] === label));
    assert.ok(nodes(nav).some(node => node.type === 'span' && text(node) === label));
  }
});

test('Sampling stepper opens only previous/current content without mutating authoritative stage', async () => {
  const stages = ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'];
  for (const [currentIndex, stage] of stages.entries()) {
    const h = harness('owner', { get: async () => ({ data: { ...request, stage }, error: null }) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    const nav = nodes(detailDialog(h)).find(node => node.type === 'nav' && node.props['aria-label'] === 'Tahap Sampling'); assert.ok(nav);
    assert.match(String(nav.props.className), /\bflex w-full\b/);
    const steps = nodes(nav).filter(node => node.props['data-step']);
    assert.deepEqual(steps.map(node => node.props['data-step']), stages);
    assert.deepEqual(steps.map(node => node.props['data-step-state']), stages.map((_, index) => index < currentIndex ? 'done' : index === currentIndex ? 'open' : 'locked'));
    const buttons = nodes(nav).filter(node => node.type === 'Button');
    assert.equal(buttons.length, 4);
    assert.deepEqual(buttons.map(node => node.props['aria-current']), stages.map((_, index) => index === currentIndex ? 'step' : undefined));
    for (const [index, button] of buttons.entries()) {
      assert.equal(button.props.disabled, index > currentIndex);
      (button.props.onClick as () => void)(); // Direct invocation cannot bypass future lock.
      assert.equal(h.panel().props.viewStage, index <= currentIndex ? stages[index] : stage);
      assert.equal((h.panel().props.request as { stage: string }).stage, stage);
    }
    h.click('Request');
    assert.equal(h.panel().props.viewStage, 'REQUEST');
    if (currentIndex > 0) {
      await (h.panel().props.onStartAttempt as () => Promise<void>)();
      assert.equal(h.calls.filter(call => call.method === 'startAttempt').length, 0);
    }
    dismissDetail(h); h.click('Buka SMP-91'); await tick();
    assert.equal(h.panel().props.viewStage, stage);
    assert.equal(h.calls.filter(call => ['recordDecision', 'confirmBom'].includes(call.method)).length, 0);
  }
});

test('verified advancement selects the new current stage and navigation preserves recovery locks', async () => {
  const latest = { ...request, revision: 1, stage: 'PROGRESS' };
  const h = harness('owner', { startAttempt: async () => ({ data: { latest }, error: null }) });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  assert.equal(h.panel().props.viewStage, 'PROGRESS');
  h.click('Request'); assert.equal(h.panel().props.viewStage, 'REQUEST');
  h.click('Progress'); assert.equal(h.panel().props.viewStage, 'PROGRESS');
  h.click('Completed'); assert.equal(h.panel().props.viewStage, 'PROGRESS');

  const locked = harness('finance', {
    get: async () => ({ data: { ...request, stage: 'WAITING_CONFIRMATION' }, error: null }),
  });
  locked.render(); await tick(); locked.click('Buka SMP-91'); await tick();
  await (locked.panel().props.onStartAttempt as () => Promise<void>)();
  const nav = nodes(detailDialog(locked)).find(node => node.props['aria-label'] === 'Tahap Sampling'); assert.ok(nav);
  assert.ok(nodes(nav).filter(node => node.type === 'Button').every(node => node.props.disabled === true));
  locked.click('Request');
  assert.equal(locked.panel().props.viewStage, 'WAITING_CONFIRMATION');
});

test('all controlled dismissals refuse while reading, pending or holding ambiguous mutation, preserving recovery', async () => {
  let finishRead!: () => void;
  let reads = 0;
  const reading = harness('owner', { get: () => ++reads === 1 ? Promise.resolve({ data: request, error: null }) : new Promise(resolve => { finishRead = () => resolve({ data: request, error: null }); }) });
  reading.render(); await tick(); reading.click('Buka SMP-91'); await tick();
  reading.click('Buka SMP-91'); await tick();
  dismissDetail(reading); assert.equal(detailDialog(reading).props.open, true);
  const nav = nodes(detailDialog(reading)).find(node => node.props['aria-label'] === 'Tahap Sampling'); assert.ok(nav);
  assert.ok(nodes(nav).filter(node => node.type === 'Button').every(node => node.props.disabled === true));
  finishRead(); await tick(); dismissDetail(reading); assert.equal(detailDialog(reading).props.open, false);

  let finishMutation!: () => void;
  const h = harness('owner', { startAttempt: () => new Promise(resolve => { finishMutation = () => resolve({ data: null, error: new Error('ambiguous') }); }) });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  const pending = (h.panel().props.onStartAttempt as () => Promise<void>)();
  dismissDetail(h); assert.equal(detailDialog(h).props.open, true);
  finishMutation(); await pending;
  dismissDetail(h); assert.equal(detailDialog(h).props.open, true);
  assert.ok(text(detailDialog(h)).includes('Operasi belum terselesaikan'));
  assert.equal(h.panel().props.pending, true);
});

// Exercise the production service validators too, with only the RPC transport substituted.
function recoveryHarness(mode = 'committed') {
  const rpcCalls: string[] = [];
  let saved: Record<string, unknown> = {};
  const service: Record<string, unknown> = {};
  const started = () => ({ ...request, revision: 1, stage: 'PROGRESS', activeAttemptId: saved.attemptId, attempts: [{ id: saved.attemptId, sequence: 1, stage: 'PROGRESS', decision: null, bomRevisions: [] }] });
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/sampling.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: service, Error, Date, require(name: string) {
      if (name === '@/lib/sampling') return samplingDomain;
      if (name === 'zod') return { z };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: { p_input: Record<string, unknown> }) => {
        rpcCalls.push(name);
        if (name === 'sampling_list') return { data: { items: [request], nextRequestId: null }, error: null };
        if (name === 'sampling_start_attempt') { saved = args.p_input; return { data: null, error: { message: 'response lost' } }; }
        if (name === 'sampling_action_get') {
          if (mode === 'lookup-throw') throw new Error('lookup unavailable');
          if (mode === 'missing-receipt') return { data: null, error: null };
          if (mode === 'lookup-error') return { data: null, error: { message: 'lookup unavailable' } };
          const committed = started();
          if (mode === 'wrong-attempt') { committed.activeAttemptId = request.id; committed.attempts[0].id = request.id; }
          const data = { actionKey: saved.actionKey, requestId: request.id, appliedRevision: committed.revision, request: committed };
          if (mode === 'older-receipt') { data.request = { ...request } as typeof committed; data.appliedRevision = 0; }
          if (mode === 'wrong-key') data.actionKey = request.id;
          return { data, error: null };
        }
        if (name === 'sampling_get') {
          if (!saved.actionKey) return { data: request, error: null };
          if (mode === 'read-error') return { data: null, error: { message: 'read unavailable' } };
          if (mode === 'stale-read') return { data: request, error: null };
          return { data: started(), error: null };
        }
        throw new Error(name);
      } } };
      throw new Error(name);
    },
  });
  return { h: harness('owner', service), rpcCalls };
}

test('committed receipt recovers after writer demotion with exact readback and no mutation replay', async () => {
  const { h, rpcCalls } = recoveryHarness();
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  h.setRole('staff'); h.render();
  h.click('Periksa / ulangi'); await tick();
  assert.equal(h.panel().props.pending, false);
  assert.equal((h.panel().props.request as { revision: number }).revision, 1);
  assert.equal(rpcCalls.filter(name => name === 'sampling_start_attempt').length, 1);
  assert.equal(rpcCalls.filter(name => name === 'sampling_get').length, 2);
});
for (const mode of ['lookup-error', 'lookup-throw', 'read-error', 'stale-read', 'wrong-key', 'wrong-attempt', 'older-receipt']) {
  test(`${mode}: recovery preserves lock and original operation without replay`, async () => {
    const { h, rpcCalls } = recoveryHarness(mode);
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    await (h.panel().props.onStartAttempt as () => Promise<void>)();
    const before = text(h.render()).match(/Action key: ([0-9a-f-]+)/)?.[1];
    h.click('Periksa / ulangi'); await tick();
    assert.equal(h.panel().props.pending, true);
    assert.equal(text(h.render()).match(/Action key: ([0-9a-f-]+)/)?.[1], before);
    assert.equal(rpcCalls.filter(name => name === 'sampling_start_attempt').length, 1);
    assert.equal((h.panel().props.request as { revision: number }).revision, 0);
    assert.ok(text(h.render()).includes(mode.startsWith('lookup-') ? 'lookup unavailable' : mode === 'read-error' || mode === 'stale-read' ? 'readback' : 'mismatch'));
  });
}
test('absent receipt after demotion retains lock without attempting unauthorized replay', async () => {
  const { h, rpcCalls } = recoveryHarness('missing-receipt');
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  await (h.panel().props.onStartAttempt as () => Promise<void>)();
  h.setRole('staff'); h.render(); h.click('Periksa / ulangi'); await tick();
  assert.equal(h.panel().props.pending, true);
  assert.equal(rpcCalls.filter(name => name === 'sampling_start_attempt').length, 1);
  assert.ok(text(h.render()).includes('Hak tulis diperlukan'));
});

const richDetails = { size: 'XL', requestDate: '2026-11-11', materialSource: 'CLIENT', materials: [{ materialId: 'client-fabric', name: 'Client cotton', category: 'Fabric', quantity: 10, unit: 'YARD' }], additionalItems: 'Buttons' };
test('compact saved Request action is separate from save, role-gated and absent in creation and historical views', async () => {
  for (const role of ['owner', 'inventory', 'finance', 'staff', 'supervisor']) {
    const h = harness(role); h.render(); await tick();
    if (role === 'owner') {
      h.click('Create New Sampling');
      assert.equal(text(createDialog(h)).includes('Lanjut ke Progress'), false);
    }
    h.click('Buka SMP-91'); await tick();
    const action = nodes(detailDialog(h)).find(node => node.type === 'Button' && text(node) === 'Lanjut ke Progress');
    const allowed = ['owner', 'inventory', 'finance'].includes(role);
    assert.equal(Boolean(action), allowed);
    assert.equal(h.calls.some(call => call.method === 'startAttempt'), false);
    if (action) {
      assert.equal(action.props.type, 'button'); assert.equal(action.props.variant, 'outline');
      assert.equal(action.props.disabled, false);
      const footer = nodes(detailDialog(h)).find(node => node.type === 'div' && text(node).includes('Lanjut ke Progress') && String(node.props.className).split(' ').includes('sticky'))!;
      assert.match(String(footer.props.className), /gap-2/);
      assert.equal(nodes(footer).filter(node => node.type === 'Button').length, 2);
      h.click('Lanjut ke Progress'); await tick();
      assert.equal(h.calls.filter(call => call.method === 'startAttempt').length, 1);
    }
  }
  for (const stage of ['PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']) {
    const h = harness('finance', { get: async () => ({ data: { ...request, stage }, error: null }) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick(); h.click('Request');
    assert.equal(text(detailDialog(h)).includes('Lanjut ke Progress'), false);
    assert.equal(h.find('SamplingRequestDetailsForm', '').props.disabled, true);
  }
  for (const invalid of [{ activeAttemptId: 'active' }, { attempts: [{ id: 'historical' }] }]) {
    const h = harness('owner', { get: async () => ({ data: { ...request, ...invalid }, error: null }) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    assert.equal(text(detailDialog(h)).includes('Lanjut ke Progress'), false);
    await (h.panel().props.onStartAttempt as () => Promise<void>)();
    assert.equal(h.calls.some(call => call.method === 'startAttempt'), false);
  }
});

test('Request edits block even a captured start handler until verified save, then use the saved revision', async () => {
  let finishSave!: () => void;
  const h = harness('inventory', { updateRequestDetails: (input: unknown) => {
    h.calls.push({ method: 'updateRequestDetails', input });
    return new Promise(resolve => { finishSave = () => resolve({ data: { latest: { ...request, revision: 7, requestDetails: richDetails } }, error: null }); });
  } });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  const capturedStart = h.find('Button', 'Lanjut ke Progress').props.onClick as () => void;
  (h.find('SamplingRequestDetailsForm', '').props.onChange as (value: unknown) => void)(richDetails);
  assert.equal(h.find('Button', 'Lanjut ke Progress').props.disabled, true);
  capturedStart(); h.click('Lanjut ke Progress');
  assert.equal(h.calls.some(call => call.method === 'startAttempt'), false);
  const form = nodes(detailDialog(h)).find(node => node.type === 'form')!;
  (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {} });
  assert.equal(h.find('Button', 'Lanjut ke Progress').props.disabled, true);
  capturedStart(); assert.equal(h.calls.some(call => call.method === 'startAttempt'), false);
  finishSave(); await tick();
  assert.equal(h.find('Button', 'Lanjut ke Progress').props.disabled, false);
  assert.equal(h.panel().props.viewStage, 'REQUEST');
  assert.equal(h.calls.some(call => call.method === 'startAttempt'), false);
  h.click('Lanjut ke Progress'); await tick();
  assert.equal((h.calls.find(call => call.method === 'startAttempt')!.input as { expectedRevision: number }).expectedRevision, 7);
});

test('compact start prevents duplicate clicks, keeps ambiguous recovery and selects only verified actual stage', async () => {
  let failStart!: () => void; const inputs: Record<string, unknown>[] = [];
  const h = harness('finance', { startAttempt: (input: Record<string, unknown>) => {
    inputs.push(input);
    return new Promise(resolve => { failStart = () => resolve({ data: null, error: new Error('response lost') }); });
  } });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  const start = h.find('Button', 'Lanjut ke Progress').props.onClick as () => Promise<void>;
  const pending = start(); start();
  assert.equal(inputs.length, 1); assert.equal(h.find('Button', 'Lanjut ke Progress').props.disabled, true);
  h.click('Progress'); dismissDetail(h);
  assert.equal(h.panel().props.viewStage, 'REQUEST'); assert.equal(detailDialog(h).props.open, true);
  failStart(); await pending; start();
  assert.equal(inputs.length, 1); assert.ok(text(detailDialog(h)).includes('response lost'));
  h.click('Periksa / ulangi operasi yang sama'); await tick();
  assert.equal(inputs.length, 2); assert.equal(inputs[0], inputs[1]);
  failStart(); await tick();
  const recovered = recoveryHarness(); recovered.h.render(); await tick(); recovered.h.click('Buka SMP-91'); await tick();
  recovered.h.click('Lanjut ke Progress'); await tick();
  assert.equal(recovered.h.panel().props.viewStage, 'REQUEST');
  recovered.h.click('Periksa / ulangi operasi yang sama'); await tick();
  assert.equal(recovered.h.panel().props.viewStage, 'PROGRESS');
  assert.equal(recovered.h.find('Button', 'Waiting Confirmation').props.disabled, true);
  assert.equal(recovered.rpcCalls.filter(name => name === 'sampling_start_attempt').length, 1);
});

test('rich create always supplies request details and keeps captured intent during ambiguous retry', async () => {
  const h = harness('owner'); h.render(); await tick(); h.click('Create New Sampling');
  const editor = nodes(h.render()).find(node => node.type === 'SamplingRequestDetailsForm' && node.props.value); assert.ok(editor);
  (editor.props.onChange as (value: unknown) => void)(richDetails);
  (nodes(createDialog(h)).find(node => node.type === 'Select' && nodes(node).some(el => el.props.id === 'sampling-client'))!.props.onValueChange as (value: string) => void)('12');
  (nodes(h.render()).find(node => node.props.id === 'sampling-product')!.props.onChange as (event: unknown) => void)({ target: { value: 'Rich shirt' } });
  h.click('Simpan'); await tick();
  const create = h.calls.find(call => call.method === 'createRequest'); assert.ok(create);
  assert.deepEqual(JSON.parse(JSON.stringify((create.input as Record<string, unknown>).requestDetails)), richDetails);
  h.click('Periksa / ulangi operasi yang sama'); await tick();
  const creates = h.calls.filter(call => call.method === 'createRequest');
  assert.equal(creates.length, 2); assert.equal(creates[0].input, creates[1].input);
});
test('REQUEST details editor saves through held-operation boundary and historical Request is read-only', async () => {
  const h = harness('owner', { updateRequestDetails: async (input: unknown) => { return { data: null, error: new Error(JSON.stringify(input)) }; } });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  assert.ok(text(h.render()).includes('Detail Request lama belum tercatat'));
  const editor = nodes(h.render()).find(node => node.type === 'SamplingRequestDetailsForm'); assert.ok(editor);
  assert.equal(editor.props.disabled, false);
  (editor.props.onChange as (value: unknown) => void)(richDetails);
  const form = nodes(h.render()).find(node => node.type === 'form' && nodes(node).some(child => child.type === 'SamplingRequestDetailsForm')); assert.ok(form);
  (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); await tick();
  assert.ok(text(h.render()).includes('Operasi belum terselesaikan'));
  // A JSON-shaped service message is replaced with a human fallback, never dumped raw.
  assert.ok(text(h.render()).includes('Operasi gagal tanpa detail'));
  assert.equal(text(h.render()).includes('"requestDetails"'), false);
  assert.equal(text(h.render()).includes('{"actionKey"'), false);
});


test('Completed combines read-only Request with attempt stages for approved and rejected outcomes', async () => {
  for (const decision of ['APPROVED', 'REJECTED']) {
    const current = { ...request, stage: 'COMPLETED', activeAttemptId: 'attempt', attempts: [{ id: 'attempt', sequence: 1, stage: 'COMPLETED', decision: { value: decision }, bomRevisions: [] }] };
    const h = harness('owner', { get: async () => ({ data: current, error: null }) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    const form = h.find('SamplingRequestDetailsForm', '');
    assert.equal(form.props.disabled, true);
    assert.equal(h.panel().props.viewStage, 'COMPLETED');
    assert.equal(nodes(h.render()).some(node => node.type === 'Button' && text(node).includes('Simpan Detail Request')), false);
  }
});

test('additive Progress and Waiting callbacks capture exact service inputs and preserve ambiguous recovery', async () => {
  for (const stage of ['PROGRESS', 'WAITING_CONFIRMATION']) {
    const current = { ...request, revision: 7, stage, activeAttemptId: 'attempt', attempts: [] };
    const sent: { method: string; input: unknown }[] = [];
    const methods = ['saveProgressDraft', 'submitProgress', 'saveWaitingDetails'];
    const h = harness('owner', { get: async () => ({ data: current, error: null }), ...Object.fromEntries(methods.map(method => [method, async (input: unknown) => { sent.push({ method, input }); return { data: null, error: new Error('ambiguous') }; }])) });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    const props = h.panel().props;
    if (stage === 'PROGRESS') (props.onSaveProgress as (...args: unknown[]) => void)('Work', [], '2026-11-13');
    else (props.onSaveWaitingDetails as (...args: unknown[]) => void)(null, 'Pattern text');
    await tick();
    assert.equal(sent.length, 1);
    const input = sent[0].input as Record<string, unknown>;
    assert.equal(input.requestId, request.id);
    assert.equal(input.attemptId, 'attempt');
    assert.equal(input.expectedRevision, 7);
    if (stage === 'PROGRESS') assert.equal(input.completionDate, '2026-11-13');
    else { assert.equal(input.proofPola, null); assert.equal(input.polaMaster, 'Pattern text'); }
    const before = nodes(h.render()).find(node => node.type === 'Dialog' && node.props.open)?.props.open;
    h.click('Request');
    assert.equal(h.panel().props.viewStage, stage);
    assert.equal(before, true);
  }
});

function detailAside(h: ReturnType<typeof harness>) {
  const layout = nodes(detailDialog(h)).find(node => 'data-sampling-detail-layout' in node.props); assert.ok(layout);
  const aside = (layout.props.children as Element[])[0];
  assert.equal(aside.type, 'aside');
  return aside;
}

const identityLabels = ['Product', 'Size', 'Attempt', 'Code'];
function detailIdentity(h: ReturnType<typeof harness>) {
  const identity = nodes(detailAside(h)).find(node => node.props['data-sampling-detail-identity']); assert.ok(identity);
  return identity;
}
function detailCells(identity: Element) {
  const grid = nodes(identity).find(node => String(node.props.className ?? '') === 'grid grid-cols-4 gap-x-3 gap-y-2 md:grid-cols-2'); assert.ok(grid, 'two-column grid');
  const cells = Array.from((grid.props.children as Element[]).filter(node => node && typeof node === 'object'));
  assert.equal(cells.length, 4);
  return cells;
}
function cellValues(identity: Element) {
  return Array.from(detailCells(identity), cell => nodes(cell).filter(node => node.type === 'span' && String(node.props.className ?? '').includes('mt-0.5 block')).map(text).join(''));
}

test('detail left panel keeps the full-height photo under a transparent 2x2 identity overlay with the delete action', async () => {
  const details = { ...richDetails, size: '  XL  ' };
  const current = {
    ...request, stage: 'PROGRESS', activeAttemptId: 'active', requestDetails: details,
    attempts: [{ id: 'active', sequence: 2, stage: 'PROGRESS', decision: null, bomRevisions: [] }],
  };
  const h = harness('owner', { get: async () => ({ data: current, error: null }) });
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();

  const aside = detailAside(h);
  const asideClass = String(aside.props.className);
  for (const token of ['relative', 'overflow-hidden', 'bg-background', 'rounded-xl', 'min-h-0', 'min-w-0']) {
    assert.match(asideClass, new RegExp(`\\b${token}\\b`));
  }
  assert.doesNotMatch(asideClass, /overflow-y-auto/);
  assert.equal(nodes(aside).filter(node => node.props['data-sampling-photo']).length, 0);
  assert.equal(nodes(aside).some(node => String(node.props.className ?? '').includes('aspect-[9/16]')), false);

  // The photo itself owns the full height of the aside and reaches its bottom edge.
  const photo = nodes(aside).find(node => 'data-sampling-detail-photo' in node.props); assert.ok(photo);
  assert.match(String(photo.props.className), /^absolute inset-0 h-full w-full /);
  assert.match(String(photo.props.className), /overflow-hidden rounded-xl/);
  assert.match(String((photo.props.style as { backgroundImage: string }).backgroundImage), /^repeating-linear-gradient\(135deg/);
  assert.ok(text(photo).includes('Foto sample belum tersedia'));
  assert.ok(nodes(photo).some(node => node.type === 'ImageOff'));
  assert.equal(nodes(photo).filter(node => node.type === 'img').length, 0);
  assert.equal(nodes(aside).filter(node => node.props['data-sampling-detail-identity']).length, 1);

  // Transparent scrim overlay on the photo: no white layer, no top border.
  const identity = nodes(aside).find(node => node.props['data-sampling-detail-identity']); assert.ok(identity);
  const identityClass = String(identity.props.className);
  assert.match(identityClass, /absolute inset-x-0 bottom-0/);
  assert.match(identityClass, /bg-gradient-to-t/);
  assert.match(identityClass, /from-black\/80/);
  assert.match(identityClass, /via-black\/50/);
  assert.match(identityClass, /to-transparent/);
  assert.match(identityClass, /rounded-b-xl/);
  assert.match(identityClass, /px-3 pb-3 pt-10/);
  assert.doesNotMatch(identityClass, /\bbg-background\b|bg-background\/95/);
  assert.doesNotMatch(identityClass, /\bborder(-t)?\b|shadow/);
  assert.equal(identityClass.includes('bg-muted'), false);
  assert.ok(nodes(aside).indexOf(identity) > nodes(aside).indexOf(photo));

  const cells = detailCells(identity);
  for (const cell of cells) assert.match(String(cell.props.className), /min-w-0/);
  const labels = nodes(identity).filter(node => node.type === 'span' && typeof node.props.children === 'string' && identityLabels.includes(node.props.children));
  assert.deepEqual(labels.map(text), ['Product', 'Size', 'Attempt', 'Code']);
  for (const label of labels) assert.match(String(label.props.className), /^(?:block )?text-\[11px\] uppercase tracking-wide text-white\/70$/);

  assert.deepEqual(cellValues(identity), ['TEST shirt', 'XL', '2', 'SMP-91']);
  const values = nodes(identity).filter(node => node.type === 'span' && String(node.props.className ?? '').includes('font-semibold'));
  for (const value of values) assert.match(String(value.props.className), /text-xs font-semibold.*text-white/);
  for (const value of values) assert.doesNotMatch(String(value.props.className), /text-foreground/);
  assert.match(String(nodes(cells[3]).find(node => node.type === 'span' && text(node) === 'SMP-91')!.props.className), /break-all/);

  assert.doesNotMatch(text(identity), /Otomatis/);

  // Client is no longer duplicated in this overlay.
  assert.equal(nodes(identity).some(node => text(node) === 'Client'), false);
  assert.equal(text(identity).includes('TEST client'), false);

  const grid = nodes(identity).find(node => String(node.props.className ?? '') === 'grid grid-cols-4 gap-x-3 gap-y-2 md:grid-cols-2'); assert.ok(grid);
  // Permanent deletion is removed from the Sampling detail overlay.
  assert.equal(nodes(identity).some(node => node.type === 'Button'), false);

  const title = nodes(detailDialog(h)).find(node => node.type === 'DialogTitle'); assert.ok(title);
  assert.equal(title.props.className, 'sr-only');
  assert.equal(text(title), 'SMP-91 · TEST shirt');
});

test('detail overlay keeps all four cells and uses an em dash for a blank size or missing attempt', async () => {
  const h = harness('staff');
  h.render(); await tick(); h.click('Buka SMP-91'); await tick();
  let identity = detailIdentity(h);
  const labels = nodes(identity).filter(node => node.type === 'span' && typeof node.props.children === 'string' && identityLabels.includes(node.props.children)).map(text);
  assert.deepEqual(labels, ['Product', 'Size', 'Attempt', 'Code']);
  assert.deepEqual(cellValues(identity), ['TEST shirt', '—', '—', 'SMP-91']);
  assert.doesNotMatch(text(identity), /Otomatis/);
  assert.equal(nodes(identity).some(node => node.type === 'Button'), false);
  assert.equal(text(identity).includes('Client'), false);

  const blank = { ...request, requestDetails: { ...richDetails, size: '   ' } };
  const blanked = harness('owner', { get: async () => ({ data: blank, error: null }) });
  blanked.render(); await tick(); blanked.click('Buka SMP-91'); await tick();
  identity = detailIdentity(blanked);
  assert.deepEqual(cellValues(identity), ['TEST shirt', '—', '—', 'SMP-91']);
  assert.equal(nodes(identity).some(node => node.type === 'Button'), false);

  // An unknown client name is no longer rendered here, so no fabricated fallback leaks into the panel.
  const unknownClient = harness('owner', {}, 99);
  unknownClient.render(); await tick(); unknownClient.click('Buka SMP-91'); await tick();
  identity = detailIdentity(unknownClient);
  assert.equal(text(identity).includes('Nama client tidak tersedia'), false);
  assert.equal(text(identity).includes('Client'), false);
  assert.ok(!text(identity).includes('Belum ada attempt'));

  const created = harness(); created.render(); await tick(); created.click('Create New Sampling');
  const createAside = nodes(createDialog(created)).find(node => node.type === 'aside'); assert.ok(createAside);
  assert.match(String(createAside.props.className), /overflow-y-auto/);
  assert.doesNotMatch(String(createAside.props.className), /overflow-hidden/);
  assert.ok(nodes(createAside).some(node => node.props['data-sampling-photo']));
  assert.equal(nodes(createAside).some(node => node.props['data-sampling-detail-identity']), false);
});


function fillCreateIdentity(h: ReturnType<typeof harness>, product = 'Draft shirt') {
  chooseClient(h, '12');
  const input = nodes(createDialog(h)).find(node => node.props.id === 'sampling-product'); assert.ok(input);
  (input.props.onChange as (event: unknown) => void)({ target: { value: product } });
}
function createEditor(h: ReturnType<typeof harness>) {
  const editor = nodes(createDialog(h)).find(node => node.type === 'SamplingRequestDetailsForm'); assert.ok(editor);
  return editor!;
}
function createForm(h: ReturnType<typeof harness>) {
  const form = nodes(createDialog(h)).find(node => node.type === 'form' && nodes(node).some(child => child.type === 'SamplingRequestDetailsForm')); assert.ok(form);
  return form;
}
function validationSummary(h: ReturnType<typeof harness>) {
  return nodes(createDialog(h)).find(node => node.props['data-sampling-validation']);
}

test('create opens with today ISO and a meter Client row, and stays blocked until pre-flight passes', async () => {
  const h = harness('owner'); h.render(); await tick();
  h.click('Create New Sampling');
  const draft = createEditor(h).props.value as { requestDate: string; materialSource: string; materials: { unit: string }[] };
  assert.equal(draft.requestDate, samplingFormErrors.todayIso());
  assert.equal(draft.materialSource, 'CLIENT');
  assert.equal(draft.materials[0].unit, 'meter');
  assert.equal(h.find('Button', 'Simpan').props.disabled, true);
  fillCreateIdentity(h);
  assert.equal(h.find('Button', 'Simpan').props.disabled, true);
  assert.ok(!validationSummary(h), 'no validation summary in new request');
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  assert.equal(h.find('Button', 'Simpan').props.disabled, false);
});

test('pre-flight blocks the service call without an error summary in new requests', async () => {
  let creates = 0;
  const h = harness('owner', { createRequest: async () => { creates++; return { data: null, error: new Error('should not run') }; } });
  h.render(); await tick(); h.click('Create New Sampling');
  fillCreateIdentity(h);
  (createForm(h).props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); await tick();
  assert.equal(creates, 0);
  assert.ok(!validationSummary(h), 'no validation summary in new request');
  // Completing the draft enables the action and sends the normalised payload.
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  assert.equal(creates, 1);
});

test('a service ZodError renders human sentences instead of the raw JSON payload', async () => {
  const issues = [
    { origin: 'string', code: 'invalid_format', path: ['requestDate'], message: 'Invalid ISO date' },
    { origin: 'value', code: 'custom', path: ['materials', 0, 'unit'], message: 'Invalid input' },
  ];
  const h = harness('owner', { createRequest: async () => ({ data: null, error: new Error(JSON.stringify(issues)) }) });
  h.render(); await tick(); h.click('Create New Sampling');
  fillCreateIdentity(h);
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  const rendered = text(h.render());
  assert.ok(rendered.includes('Tanggal request tidak valid (YYYY-MM-DD)'));
  assert.ok(rendered.includes('Satuan kain baris 1 belum diisi'));
  assert.equal(rendered.includes('invalid_format'), false);
  assert.equal(rendered.includes('"path"'), false);
  assert.ok(rendered.includes('Operasi belum terselesaikan'));
});

test('releasing an ambiguous operation clears the action key and reloads the board', async () => {
  let lists = 0;
  const h = harness('owner', {
    list: async () => { lists++; return { data: { items: [request], nextRequestId: null }, error: null }; },
    createRequest: async () => ({ data: null, error: new Error('create response lost') }),
  });
  h.render(); await tick(); h.click('Create New Sampling');
  fillCreateIdentity(h);
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  assert.ok(text(h.render()).includes('Operasi belum terselesaikan'));
  const before = lists;
  h.click('Lepaskan operasi');
  (nodes(h.render()).find(node => node.type === 'Button' && text(node).includes('Saya memahami'))!.props.onClick as () => void)();
  await tick();
  const rendered = text(h.render());
  assert.equal(rendered.includes('Operasi belum terselesaikan'), false);
  assert.equal(rendered.includes('Action key:'), false);
  const cancel = nodes(h.render()).find(node => node.type === 'Dialog' && text(node).includes('Lepaskan operasi belum terverifikasi?'));
  assert.ok(cancel); assert.equal(cancel.props.open, false);
  assert.ok(rendered.includes('Operasi dilepaskan tanpa kepastian hasil'));
  assert.equal(createDialog(h).props.open, false);
  assert.ok(lists > before, 'board reloaded after release');
  // A fresh create is possible again: no held key keeps the page locked.
  h.click('Create New Sampling');
  assert.equal(createDialog(h).props.open, true);
});

test('typed DD/MM/YYYY reaches the service as YYYY-MM-DD', async () => {
  const inputs: Record<string, unknown>[] = [];
  const h = harness('owner', { createRequest: async (input: Record<string, unknown>) => { inputs.push(input); return { data: null, error: new Error('stop after capture') }; } });
  h.render(); await tick(); h.click('Create New Sampling');
  fillCreateIdentity(h);
  (createEditor(h).props.onChange as (value: unknown) => void)({ ...richDetails, requestDate: '25/12/2026' });
  h.click('Simpan'); await tick();
  assert.equal(inputs.length, 1);
  assert.equal((inputs[0].requestDetails as { requestDate: string }).requestDate, '2026-12-25');
  // The remaining fields are copied exactly, and the failure is still human-readable.
  assert.equal((inputs[0].requestDetails as { materials: { unit: string }[] }).materials[0].unit, 'YARD');
  assert.ok(text(h.render()).includes('stop after capture'));
});
type DesignGroup = { code: string; product: string; registerId: string | null; attempts: { id: string; sampleCode: string }[] };
function designPicker(h: ReturnType<typeof harness>) {
  return nodes(createDialog(h)).find(node => node.type === 'SamplingDesignPicker')!;
}
function selectDesign(h: ReturnType<typeof harness>, id: string) {
  (designPicker(h).props.onSelect as (value: string) => void)(id);
}

const photo = { path: `${request.id}/design/33333333-3333-4333-8333-333333333333.jpg`, fileName: 'design.jpg', contentType: 'image/jpeg', sizeBytes: 3 };
function review(sequence: number, note: string) {
  return { id: String(sequence), sequence, decision: { value: 'REJECTED', audit: { note, clientReportedDate: '2026-11-11' } } };
}

test('new design photo previews on the left and persists through design registration', async () => {
  const created = { ...request, id: '55555555-5555-4555-8555-555555555555', sampleCode: 'SMPL_LVU-06', product: 'New shirt', requestDetails: richDetails };
  const h = harness('owner', {
    createRequest: async () => ({ data: { latest: created, receipt: { appliedRevision: 0 } }, error: null }),
    startAttempt: async (input: { attemptId: string }) => ({ data: { latest: { ...created, revision: 1, stage: 'PROGRESS', activeAttemptId: input.attemptId, attempts: [{ id: input.attemptId, sequence: 1, stage: 'PROGRESS', bomRevisions: [] }] }, receipt: { appliedRevision: 1 } }, error: null }),
  });
  h.render(); await tick(); h.click('Create New Sampling'); fillCreateIdentity(h, 'New shirt');
  const editor = createEditor(h);
  assert.equal(editor.props.designRevision, false);
  assert.equal(typeof editor.props.onDesignPhotoChange, 'function');
  const file = new File(['abc'], 'design.jpg', { type: 'image/jpeg' });
  (editor.props.onDesignPhotoChange as (selected: File | null) => void)(file);
  const aside = nodes(createDialog(h)).find(node => node.props['aria-label'] === 'Identitas Sampling baru')!;
  const preview = nodes(aside).find(node => node.type === 'img');
  assert.equal(preview?.props.src, 'data:image/jpeg;base64,AQID');
  assert.match(String(preview?.props.alt), /design\.jpg/);
  assert.equal(createEditor(h).props.designPhotoName, 'design.jpg');
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  const registration = h.calls.find(call => call.method === 'createDesign')?.input as {
    requestId: string; product: string; code: string; photos: { id: string; name: string; drawing: unknown[]; dataUrl: string }[];
  };
  assert.ok(registration);
  assert.equal(registration.requestId, created.id);
  assert.equal(registration.product, 'New shirt');
  assert.equal(registration.code, 'SMPL_LVU-06');
  assert.equal(registration.photos.length, 1);
  assert.equal(registration.photos[0].name, 'design.jpg');
  assert.equal(registration.photos[0].dataUrl, 'data:image/jpeg;base64,AQID');
  assert.equal(registration.photos[0].drawing.length, 0);
  assert.match(registration.photos[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(h.calls.some(call => call.method === 'uploadDesignPhoto'), false);
  h.find('Button', 'Buka SMPL_LVU-06');
});

test('choosing an existing design hides the uploader and drops the new photo preview', async () => {
  const h = harness('owner', {
    list: async ({ clientId, afterRequestId }: { clientId: string; afterRequestId: string | null }) => clientId === '12' && !afterRequestId
      ? { data: { items: [{ ...request, requestDetails: richDetails }], nextRequestId: null }, error: null }
      : { data: { items: [], nextRequestId: null }, error: null },
  });
  h.render(); await tick(); h.click('Create New Sampling'); chooseClient(h, '12'); await tick();
  const before = createEditor(h);
  (before.props.onDesignPhotoChange as (selected: File | null) => void)(new File(['abc'], 'design.jpg', { type: 'image/jpeg' }));
  assert.equal(createEditor(h).props.designPhotoName, 'design.jpg');
  selectDesign(h, request.id); await tick();
  const after = createEditor(h);
  assert.equal(after.props.designRevision, true);
  assert.equal(after.props.onDesignPhotoChange, undefined);
  assert.equal(after.props.designPhotoName, undefined);
  const aside = nodes(createDialog(h)).find(node => node.props['aria-label'] === 'Identitas Sampling baru')!;
  assert.equal(nodes(aside).some(node => node.type === 'img' && String(node.props.src).startsWith('data:image/')), false);
});

test('client-scoped designs page independently of board search and isolate reviews and original photo by request ID', async () => {
  const source = { ...request, sampleCode: 'SMPL_CSC-14_AT-8', requestDetails: { ...richDetails, designPhoto: photo },
    attempts: [{ ...review(1, 'older'), sampleCode: 'SMPL_CSC-14_AT-3' }, review(2, 'newest')] };
  const sibling = { ...source, id: 'sibling', sampleCode: 'SMP-92', attempts: [review(2, 'wrong design')] };
  const foreign = { ...source, id: 'foreign', clientId: '13', sampleCode: 'FOREIGN', attempts: [review(4, 'wrong client')] };
  const h = harness('owner', {
    list: async ({ clientId, afterRequestId }: { clientId: string; afterRequestId: string }) => ({ data: clientId === '12' && !afterRequestId
      ? { items: [foreign, sibling], nextRequestId: 'sibling' } : { items: [source], nextRequestId: null } }),
    fetch: async () => new Response('abc', { headers: { 'content-type': 'image/jpeg' } }),
    get: async () => ({ data: source }),
  });
  h.render(); await tick(); h.click('Create New Sampling'); chooseClient(h, '12'); await tick();
  assert.doesNotMatch(text(createDialog(h)), /FOREIGN/);
  selectDesign(h, source.id); await tick();
  const dialog = createDialog(h);
  assert.match(text(dialog), /Attempt 8.*newest.*Attempt 3.*older/); assert.doesNotMatch(text(dialog), /wrong design|wrong client/);
  assert.equal(nodes(dialog).find(node => node.props.id === 'sampling-product')!.props.value, source.product);
  assert.equal(nodes(dialog).find(node => node.type === 'img')?.props.src, `https://media.example/sampling-request-media/${photo.path}`);
  chooseClient(h, '13'); await tick();
  assert.doesNotMatch(text(createDialog(h)), /newest|older/);
  assert.ok(!nodes(createDialog(h)).some(node => node.props.type === 'file'));
  h.click('Batal'); h.click(`Buka ${source.sampleCode}`); await tick();
  assert.match(text(detailAside(h)), /SMPL_CSC-14(?!_AT-)/);
  assert.doesNotMatch(text(detailAside(h)), /SMPL_CSC-14_AT-8/);
  assert.equal(nodes(detailAside(h)).find(node => node.type === 'img')?.props.src, `https://media.example/sampling-request-media/${photo.path}`);
});

test('manual designs are selectable before approval without request history or photo transfer', async () => {
  const manual = { id: -9, clientId: 12, product: 'Blus', sampleCode: 'SMPL_TEST-09', kodeProduk: null, coverId: 'cover' };
  const h = harness('owner', {
    listDesigns: async () => [manual, { ...manual, id: -8, clientId: 13, product: 'Foreign' }, { ...manual, id: 5, product: 'Approved' }],
    list: async () => ({ data: { items: [], nextRequestId: null } }),
  });
  h.render(); await tick(); h.click('Create New Sampling'); chooseClient(h, '12'); await tick();
  const picker = designPicker(h);
  assert.equal(picker.props.disabled, false);
  const groups = picker.props.groups as DesignGroup[];
  assert.deepEqual(groups.map(({ code, product, registerId, attempts }) => ({ code, product, registerId, attempts: attempts.length })), [
    { code: 'SMPL_TEST-09', product: 'Blus', registerId: '-9', attempts: 0 },
  ]);
  selectDesign(h, groups[0].registerId!); await tick();
  assert.equal(nodes(createDialog(h)).find(node => node.props.id === 'sampling-product')!.props.value, 'Blus');
  assert.ok(!nodes(createDialog(h)).some(node => node.props.type === 'file'));
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); await tick();
  const input = h.calls.find(call => call.method === 'createRequest')!.input as Record<string, unknown>;
  assert.deepEqual(Object.keys(input).sort(), ['actionKey', 'clientId', 'product', 'requestDetails']);
  assert.equal(input.clientId, '12'); assert.equal(input.product, 'Blus');
  assert.equal('designPhoto' in (input.requestDetails as object), false);
});

test('a failed register read leaves real request reviews available and ignores obsolete client results', async () => {
  let resolve!: (rows: unknown[]) => void;
  let reads = 0;
  const h = harness('owner', {
    listDesigns: async () => {
      if (++reads === 1) return new Promise(done => { resolve = done; });
      throw new Error('unavailable');
    },
    list: async () => ({ data: { items: [{ ...request, attempts: [review(1, 'real review')] }], nextRequestId: null } }),
  });
  h.render(); await tick(); h.click('Create New Sampling'); chooseClient(h, '13'); chooseClient(h, '12'); await tick();
  resolve([{ id: -8, clientId: 13, product: 'Obsolete' }]); await tick();
  selectDesign(h, request.id); await tick();
  assert.doesNotMatch(text(createDialog(h)), /Obsolete/);
  assert.match(text(createDialog(h)), /Register Design tidak dapat dimuat/);
  assert.match(text(createDialog(h)), /real review/);
});

test('late design responses and identical typed product names cannot select a review', async () => {
  let resolve!: (value: unknown) => void;
  const h = harness('owner', { list: async ({clientId}: {clientId: string}) => clientId === '12' ? new Promise(done => { resolve = done; }) : {data:{items:[], nextRequestId:null}} });
  h.render(); await tick(); h.click('Create New Sampling'); fillCreateIdentity(h, request.product); chooseClient(h, '13');
  resolve({data:{items:[{...request, attempts:[review(1, 'private')]}],nextRequestId:null}}); await tick();
  assert.doesNotMatch(text(createDialog(h)), /SMP-91|private/);
});

function readback(latest: Record<string, unknown>) {
  return { data: { latest, receipt: { appliedRevision: latest.revision } }, error: null };
}

test('recovered create resumes only the same start intent without upload or attach', async () => {
  const created = { ...request, requestDetails: richDetails };
  const calls: string[] = [];
  const starts: Record<string, unknown>[] = [];
  const h = harness('owner', {
    recoverOperation: async ({kind}: {kind: string}) => {
      calls.push(kind);
      if (kind === 'createRequest') return readback(created);
      return {data:null,error:null};
    },
    startAttempt: async (input: Record<string, unknown>) => {
      starts.push(input);
      if (starts.length === 1) return {error:new Error('lost start')};
      return readback({...created,revision:1,stage:'PROGRESS',activeAttemptId:input.attemptId,attempts:[{id:input.attemptId,sequence:1}]});
    },
  });
  h.render(); await tick(); h.click('Create New Sampling'); fillCreateIdentity(h, request.product);
  (createEditor(h).props.onChange as (value: unknown) => void)(richDetails);
  h.click('Simpan'); h.click('Simpan'); await tick();
  assert.equal(h.calls.filter(call => call.method === 'createRequest').length, 1);
  assert.equal(h.calls.some(call => call.method === 'uploadDesignPhoto'), false);
  h.click('Periksa / ulangi operasi yang sama'); await tick();
  assert.match(text(createDialog(h)), /lost start/); assert.equal(starts[0].expectedRevision, 0);
  h.click('Periksa / ulangi operasi yang sama'); await tick();
  assert.equal(starts.length, 2); assert.equal(starts[0], starts[1]);
  assert.deepEqual(calls, ['createRequest', 'startAttempt']);
  assert.equal(h.calls.filter(call => call.method === 'uploadDesignPhoto').length, 0);
  // Auto-start returns to the Kanban board after the verified start receipt.
  assert.equal(nodes(h.render()).some(node => node.type === 'SamplingAttemptPanel'), false);
  assert.equal(createDialog(h).props.open, false);
  const progressLane = nodes(h.render()).find(node => node.props['data-sampling-stage'] === 'PROGRESS')!;
  assert.ok(text(progressLane).includes('SMP-91'));
});

test('create with valid details can start without a photo; changed readback or demotion never authorizes another write', async () => {
  for (const mode of ['valid', 'changed', 'demoted']) {
    const created = { ...request, requestDetails: richDetails, revision: mode === 'changed' ? 1 : 0 };
    const result = {data:{latest:created, receipt:{appliedRevision:0}},error:null};
    const h = harness('owner', {createRequest: async () => mode === 'demoted' ? {error:new Error('lost')} : result, recoverOperation:async()=>result});
    h.render(); await tick(); h.click('Create New Sampling'); fillCreateIdentity(h, request.product);
    (createEditor(h).props.onChange as (value: unknown) => void)(richDetails); h.click('Simpan'); await tick();
    if (mode === 'demoted') { h.setRole('staff'); h.click('Periksa / ulangi operasi yang sama'); await tick(); }
    assert.equal(h.calls.filter(call => call.method === 'startAttempt').length, mode === 'valid' ? 1 : 0);
  }
});
test('imported cards separate workcode attempts from design versions', async () => {
  const items = [
    { sampleCode: 'SMPL_LVU-06_AT-14', designVersion: 3 },
    { sampleCode: 'SMPL_CSC-14_AT-2', designVersion: 1 },
    { sampleCode: 'SMPL_CSC-14_AT-8', designVersion: null },
  ].map(({ sampleCode, designVersion }) => ({ ...request, id: sampleCode, sampleCode, stage: 'PROGRESS', activeAttemptId: 'active',
    attempts: [{ id: 'active', sequence: 1, designVersion, workNote: 'v9', stage: 'PROGRESS', decision: null, bomRevisions: [] }] }));
  const h = harness('owner', { list: async () => ({ data: { items, nextRequestId: null }, error: null }) });
  h.render(); await tick();
  assert.match(text(boardCard(h.render(), 'SMPL_LVU-06_AT-14')), /SMPL_LVU-06v3Att\. 14/);
  assert.match(text(boardCard(h.render(), 'SMPL_CSC-14_AT-2')), /SMPL_CSC-14v1Att\. 2/);
  const unknown = text(boardCard(h.render(), 'SMPL_CSC-14_AT-8'));
  assert.match(unknown, /Att\. 8/);
  assert.doesNotMatch(unknown, /v\d+/);
});

test('Mii Pants resolves AD alias by client on board, detail, selected and typed create; latest code version wins', async () => {
  const product = 'Mii Pants';
  const source = { ...request, product, sampleCode: 'SMPL_CSC-28_AT-9', attempts: [{ sequence: 1, designVersion: 3 }] };
  const older = { ...source, id: 'older', sampleCode: 'SMPL_CSC-28_AT-2', attempts: [{ sequence: 1, designVersion: 4 }] };
  const target = { id: -4, product, sampleCode: 'AD_CSC-28', clientId: 12 };
  const h = harness('owner', {
    list: async () => ({ data: { items: [source, older], nextRequestId: null } }), get: async () => ({ data: source }),
    listDesigns: async () => [{ ...target, clientId: 13 }, { ...target, product: 'Other', id: -7, sampleCode: 'AD_CSC-29' }, target],
  });
  const design = (tree: unknown) => nodes(tree).find(node => node.type === 'SamplingDesignImage')?.props.design;
  h.render(); await tick();
  assert.equal(design(boardCard(h.render(), source.sampleCode)), target);
  h.click('Create New Sampling'); fillCreateIdentity(h, '  MII   pants '); await tick();
  assert.equal(design(createDialog(h)), target);
  assert.equal(createEditor(h).props.previewVersion, 3);
  selectDesign(h, older.id); await tick();
  assert.equal(design(createDialog(h)), target);
  assert.equal(createEditor(h).props.previewVersion, 3);
  chooseClient(h, '13'); await tick();
  assert.equal(design(createDialog(h)), undefined);
  assert.equal(createEditor(h).props.previewVersion, 1);
  h.click('Batal'); h.click(`Buka ${source.sampleCode}`); await tick();
  assert.equal(design(detailAside(h)), target);
});

test('single Progress submit saves, verifies and chains; an unchanged retry only submits with the persisted revision', async () => {
  const ref = { path: 'photo', mediaType: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 10 };
  const attempt = { id: 'a', sequence: 1, stage: 'PROGRESS', completionDate: '2026-12-18', workNote: '', mediaRefs: [ref], progressRecordedAt: 'now', progressRecordedBy: 'owner' };
  const saved = { ...request, revision: 8, stage: 'PROGRESS', activeAttemptId: 'a', attempts: [attempt] };
  for (const mode of ['normal', 'unchanged', 'stale', 'recovered', 'wrong media']) {
    let saves = 0;
    const submits: Record<string, unknown>[] = [];
    const h = harness('owner', {
      get: async () => ({ data: mode === 'unchanged' ? saved : { ...saved, revision: 7, attempts: [{ ...attempt, workNote: 'changed' }] } }),
      saveProgressDraft: async () => {
        saves++;
        if (mode === 'recovered') return { error: new Error('lost draft') };
        if (mode === 'stale') return { data: { latest: saved, receipt: { appliedRevision: 7 } } };
        if (mode === 'wrong media') return readback({ ...saved, attempts: [{ ...attempt, mediaRefs: [] }] });
        return readback(saved);
      },
      recoverOperation: async ({ kind }: { kind: string }) => kind === 'saveProgressDraft' ? readback(saved) : { data: null },
      submitProgress: async (input: Record<string, unknown>) => {
        submits.push(input);
        return submits.length === 1 ? { error: new Error('lost submit') } : readback({ ...saved, revision: 9, stage: 'WAITING_CONFIRMATION' });
      },
    });
    h.render(); await tick(); h.click('Buka SMP-91'); await tick();
    const click = () => (h.panel().props.onSaveProgress as (...args: unknown[]) => void)('', [ref], attempt.completionDate);
    click(); click(); await tick();
    if (mode === 'recovered') { h.click('Periksa / ulangi operasi yang sama'); await tick(); }
    if (mode === 'stale' || mode === 'wrong media') { assert.equal(submits.length, 0); continue; }
    assert.equal(submits.length, 1); assert.equal(submits[0].expectedRevision, 8);
    h.click('Periksa / ulangi operasi yang sama'); await tick();
    assert.equal(saves, mode === 'unchanged' ? 0 : 1);
    assert.equal(submits.length, 2); assert.equal(submits[1], submits[0]);
    assert.equal(h.panel().props.viewStage, 'WAITING_CONFIRMATION');
  }
});