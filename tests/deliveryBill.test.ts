import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import { formatDisplayDate } from '../src/lib/typedDate.ts';
import { formatCurrency } from '../src/lib/utils.ts';

const source = readFileSync(new URL('../src/components/Delivery/LogisticsBill.tsx', import.meta.url), 'utf8');
const FRAGMENT = Symbol.for('react.fragment');

type Element = { type: string | symbol | ((props: Record<string, unknown>) => unknown); props: Record<string, unknown> };
type AttachmentInvoice = { reference: string; amount: number; file: File };

function nodes(value: unknown, out: Element[] = []): Element[] {
  if (Array.isArray(value)) { for (const item of value) nodes(item, out); return out; }
  if (!value || typeof value !== 'object' || !('props' in value)) return out;
  const element = value as Element;
  if (typeof element.type === 'function') { nodes(element.type(element.props), out); return out; }
  if (element.type === FRAGMENT) { nodes(element.props.children, out); return out; }
  out.push(element);
  nodes(element.props.children, out);
  return out;
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join('');
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value !== 'object' || !('props' in value)) return '';
  const element = value as Element;
  if (element.type === 'style') return '';
  if (typeof element.type === 'function') return text(element.type(element.props));
  if (element.type === FRAGMENT) return text(element.props.children);
  return text(element.props.children);
}

function harness(options: {
  evidence?: (id: string) => Promise<string>;
  attach?: (id: string, invoice: AttachmentInvoice) => Promise<void>;
} = {}) {
  const states: unknown[] = [];
  const effects: (() => void)[] = [];
  let cursor = 0;
  const attachCalls: { id: string; invoice: AttachmentInvoice }[] = [];
  const evidenceCalls: string[] = [];
  const savedCalls: string[] = [];
  let dismissCalls = 0;
  let printCalls = 0;

  const exports: Record<string, (props: Record<string, unknown>) => Element> = {};
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const window = { print: () => { printCalls += 1; } };
  vm.runInNewContext(outputText, {
    exports, document: { body: {} }, window, Error, console,
    require(name: string) {
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'react') return {
        useState(initial: unknown) {
          const index = cursor++;
          if (!(index in states)) states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? (next as (value: unknown) => unknown)(states[index]) : next; }];
        },
        useRef(initial: unknown) {
          const index = cursor++;
          if (!(index in states)) states[index] = { current: initial };
          return states[index];
        },
        useEffect(effect: () => void) {
          const index = cursor++;
          if (!(index in states)) { states[index] = true; effects.push(effect); }
        },
      };
      if (name === 'react-dom') return { createPortal: (node: unknown) => node };
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
      if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
      if (name === '@/components/RupiahInput') return { RupiahInput: 'RupiahInput' };
      if (name === '@/components/Upload/FileField') return { FileField: 'FileField' };
      if (name === '@/lib/typedDate') return { formatDisplayDate };
      if (name === '@/lib/utils') return { formatCurrency };
      if (name === '@/services/delivery') return {
        attachLogistics: async (id: string, invoice: AttachmentInvoice) => {
          attachCalls.push({ id, invoice });
          if (options.attach) await options.attach(id, invoice);
        },
        logisticsEvidence: async (id: string) => {
          evidenceCalls.push(id);
          return options.evidence ? options.evidence(id) : 'data:application/pdf;base64,ZmFrZQ==';
        },
      };
      throw new Error(`Unexpected import ${name}`);
    },
  });

  return {
    attachCalls, evidenceCalls, savedCalls,
    get dismissCalls() { return dismissCalls; },
    get printCalls() { return printCalls; },
    render(props: Record<string, unknown>) {
      cursor = 0;
      const tree = exports.LogisticsBill({
        dismiss: () => { dismissCalls += 1; },
        saved: (message: string) => { savedCalls.push(message); },
        write: true,
        ...props,
      });
      effects.splice(0).forEach(effect => effect());
      return tree;
    },
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const line = { woId: 'wo-a', orderId: 'order-1', code: 'KPK-001', product: 'Kemeja Batik', color: 'Navy', size: 'M', qty: 12, note: '' };
const shipment = {
  id: '2f8a2e6a-1f0c-4a5b-9c7e-0d5f1e3b4a6c', number: 'SJ-202612-00001', client: 'PT Contoh Sejahtera',
  date: '2026-12-20', sender: 'Konveksi Livou', address: 'Jl. Merdeka No. 10\nKec. Tangerang, Banten',
  receiver: null, receivedDate: null, lines: [line],
  bookedBy: 'KONVEKSI' as const, dispatchedDate: '2026-12-21', carrier: 'JNE', tracking: 'JNE-123456',
  logistics: null as null | { number: string; reference: string; amount: number; date: string },
};
const bill = { number: 'LOG-202612-0001', reference: 'REF-JNE-88', amount: 125000, date: '2026-12-21' };

function button(tree: unknown, label: string) {
  const result = nodes(tree).find(node => node.type === 'Button' && text(node).includes(label));
  if (!result) throw new Error(`Missing button: ${label}`);
  return result;
}
function control(tree: unknown, id: string) {
  const result = nodes(tree).find(node => ['Input', 'RupiahInput', 'FileField'].includes(String(node.type)) && node.props.id === id);
  if (!result) throw new Error(`Missing input: ${id}`);
  return result;
}
function change(tree: unknown, id: string, value: string) {
  const field = control(tree, id);
  if (field.type === 'RupiahInput') (field.props.onValueChange as (digits: string) => void)(value);
  else (field.props.onChange as (event: unknown) => void)({ target: { value } });
}
function chooseFile(tree: unknown, file: File | null) {
  (control(tree, 'logistics-file').props.onChange as (file: File | null) => void)(file);
}
function click(element: Element) {
  (element.props.onClick as () => void)();
}
function fileOf(type: string, size = 1024, name = 'tagihan') {
  return { name, type, size } as File;
}
function fillValid(tree: unknown, file: File = fileOf('application/pdf', 1024, 'tagihan.pdf')) {
  change(tree, 'logistics-reference', '  REF-JNE-88  ');
  change(tree, 'logistics-amount', '125000');
  chooseFile(tree, file);
}

test('client-booked shipments never issue or expose a Konveksi logistics bill', async () => {
  for (const logistics of [null, bill]) {
    const h = harness();
    const tree = h.render({ shipment: { ...shipment, bookedBy: 'CLIENT', logistics }, write: true });
    const content = text(tree);
    assert.match(content, /dipesan oleh client/i);
    assert.doesNotMatch(content, /Referensi Kurir|Lampiran tagihan|Unduh lampiran|Cetak \/ PDF/);
    assert.equal(nodes(tree).some(node => node.type === 'FileField'), false);
    assert.equal(nodes(tree).some(node => node.type === 'Button' && text(node) === 'Lampirkan Tagihan'), false);
    assert.equal(nodes(tree).some(node => node.props['data-logistics-print'] === ''), false);
    await flush();
    assert.deepEqual(h.evidenceCalls, []);
    assert.deepEqual(h.attachCalls, []);
  }
});

test('attach-after-dispatch is limited to eligible dispatched shipments with write access', async () => {
  const locked = harness();
  const lockedTree = locked.render({ shipment, write: false });
  assert.match(text(lockedTree), /belum dilampirkan/i);
  assert.equal(nodes(lockedTree).some(node => node.type === 'FileField'), false);

  const beforeDispatch = harness();
  const beforeTree = beforeDispatch.render({ shipment: { ...shipment, dispatchedDate: null }, write: true });
  assert.match(text(beforeTree), /setelah pengiriman dikirim/i);
  assert.equal(nodes(beforeTree).some(node => node.type === 'FileField'), false);

  const ready = harness();
  const tree = ready.render({ shipment, write: true });
  assert.ok(control(tree, 'logistics-reference'));
  assert.ok(control(tree, 'logistics-amount'));
  const fileInput = control(tree, 'logistics-file');
  assert.equal(fileInput.type, 'FileField');
  assert.equal(fileInput.props.maxMb, 3);
  assert.equal(control(tree, 'logistics-amount').type, 'RupiahInput', 'nominal memakai titik ribuan');
  assert.ok(String(fileInput.props.accept).includes('application/pdf'));
  assert.equal(button(tree, 'Lampirkan Tagihan').props.disabled, true);

  const file = fileOf('application/pdf', 1024, 'tagihan.pdf');
  fillValid(tree, file);
  const filled = ready.render({ shipment, write: true });
  const submit = button(filled, 'Lampirkan Tagihan');
  assert.equal(submit.props.disabled, false);
  click(submit);
  click(submit);
  await flush();
  assert.equal(ready.attachCalls.length, 1);
  assert.equal(ready.attachCalls[0].id, shipment.id);
  assert.equal(ready.attachCalls[0].invoice.reference, 'REF-JNE-88');
  assert.equal(ready.attachCalls[0].invoice.amount, 125000);
  assert.equal(ready.attachCalls[0].invoice.file, file);
  assert.match(ready.savedCalls[0], /SJ-202612-00001/);
  assert.deepEqual(ready.evidenceCalls, []);
});

test('attachment validation allows exactly JPEG PNG WebP PDF up to 3 MiB and rejects other files', async () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) {
    const h = harness();
    const tree = h.render({ shipment });
    fillValid(tree, fileOf(type, 1024));
    const next = h.render({ shipment });
    assert.equal(button(next, 'Lampirkan Tagihan').props.disabled, false, type);
  }
  for (const [type, size] of [['application/pdf', 3 * 1024 * 1024], ['image/png', 3 * 1024 * 1024]] as const) {
    const h = harness();
    const tree = h.render({ shipment });
    fillValid(tree, fileOf(type, size));
    const next = h.render({ shipment });
    assert.equal(button(next, 'Lampirkan Tagihan').props.disabled, false, `${type} at limit`);
  }
  for (const [type, size] of [
    ['application/pdf', 3 * 1024 * 1024 + 1], ['image/png', 0], ['text/plain', 1024], ['image/gif', 1024],
  ] as const) {
    const h = harness();
    const tree = h.render({ shipment });
    fillValid(tree, fileOf(type, size));
    const next = h.render({ shipment });
    assert.equal(button(next, 'Lampirkan Tagihan').props.disabled, true, `${type} ${size}`);
    assert.match(text(next), /JPEG, PNG, WebP, atau PDF maksimal 3 MB/);
  }
});

test('amount and courier reference validation keep the attach action disabled until complete', () => {
  const h = harness();
  const tree = h.render({ shipment });
  chooseFile(tree, fileOf('application/pdf', 1024));
  change(tree, 'logistics-reference', 'REF');
  for (const value of ['', '0', '-1', '12.5', '1e5', 'abc', '001', '1000000000000000']) {
    change(tree, 'logistics-amount', value);
    const next = h.render({ shipment });
    assert.equal(button(next, 'Lampirkan Tagihan').props.disabled, true, value);
  }
  change(tree, 'logistics-amount', '999999999999999');
  const maximum = h.render({ shipment });
  assert.equal(button(maximum, 'Lampirkan Tagihan').props.disabled, false);
  change(tree, 'logistics-amount', '125000');
  change(tree, 'logistics-reference', '   ');
  const next = h.render({ shipment });
  assert.equal(button(next, 'Lampirkan Tagihan').props.disabled, true);
});

test('failed attachment stays visible and re-enables a retry without reporting success', async () => {
  let attempts = 0;
  const h = harness({ attach: async () => { attempts += 1; throw new Error('Tagihan ditolak server.'); } });
  const tree = h.render({ shipment });
  fillValid(tree);
  const filled = h.render({ shipment });
  click(button(filled, 'Lampirkan Tagihan'));
  await flush();
  const next = h.render({ shipment });
  assert.match(text(next), /Tagihan ditolak server\./);
  assert.deepEqual(h.savedCalls, []);
  const retry = button(next, 'Lampirkan Tagihan');
  assert.equal(retry.props.disabled, false);
  click(retry);
  await flush();
  assert.equal(attempts, 2);
});

test('attached logistics bill renders a separate A4 document with every billing fact and attachment download', async () => {
  const h = harness({ evidence: async () => 'data:application/pdf;base64,ZmFrZQ==' });
  const first = h.render({ shipment: { ...shipment, logistics: bill }, write: false });
  assert.match(text(first), /Memuat…/);
  await flush();
  const tree = h.render({ shipment: { ...shipment, logistics: bill }, write: false });
  const content = text(tree);
  assert.deepEqual(h.evidenceCalls, [shipment.id]);

  assert.match(content, /TAGIHAN LOGISTIK/);
  assert.match(content, /No\. Tagihan/);
  assert.ok(content.includes(bill.number));
  assert.ok(content.includes(shipment.number));
  assert.ok(content.includes('21/12/2026'));
  assert.ok(content.includes('PT Contoh Sejahtera'));
  assert.ok(content.includes('Jl. Merdeka No. 10\nKec. Tangerang, Banten'));
  assert.ok(content.includes('JNE'));
  assert.ok(content.includes('JNE-123456'));
  assert.ok(content.includes('REF-JNE-88'));
  assert.ok(content.includes('Rp 125.000'));
  assert.match(content, /Ditagihkan Kepada/);

  const download = nodes(tree).find(node => node.type === 'a' && node.props.download !== undefined);
  assert.ok(download);
  assert.equal(download.props.href, 'data:application/pdf;base64,ZmFrZQ==');
  assert.match(String(download.props.download), /LOG-202612-0001\.pdf$/);
  assert.match(text(download), /Unduh lampiran/);

  const print = nodes(tree).find(node => typeof node.type === 'string' && text(node) === 'Cetak / PDF');
  assert.ok(print);
  click(print);
  assert.equal(h.printCalls, 1);

  const printPortal = nodes(tree).find(node => node.props['data-logistics-print'] === '');
  assert.ok(printPortal);
  assert.match(String(printPortal.props.className), /\bhidden\b/);
  assert.match(text(printPortal), /TAGIHAN LOGISTIK/);
  assert.ok(text(printPortal).includes(bill.number));

  const css = String(nodes(tree).find(node => node.type === 'style')?.props.children ?? '');
  assert.match(css, /@page\{size:A4 portrait;margin:12mm 10mm\}/);
  assert.match(css, /body:has\(> \[data-logistics-print\]\) > :not\(\[data-logistics-print\]\)\{display:none !important\}/);
  assert.match(css, /\[data-logistics-print\] \.lb-paper\{[^}]*min-height:0 !important[^}]*padding:0 !important/);
  assert.match(css, /\[data-logistics-print\] \.lb-paper\{[^}]*box-shadow:none !important/);
  assert.match(css, /\.lb-paper\{[^}]*min-height:calc\(100cqw \* 1\.4142857\)/);
  assert.match(css, /@container \(max-width:520px\)/);
  assert.match(css, /\[data-logistics-print\] \.lb-head,[^}]*break-inside:avoid/);
});

test('attachment download filename follows the evidence MIME type and evidence errors are surfaced', async () => {
  const png = harness({ evidence: async () => 'data:image/png;base64,ZmFrZQ==' });
  png.render({ shipment: { ...shipment, logistics: bill }, write: true });
  await flush();
  const pngTree = png.render({ shipment: { ...shipment, logistics: bill }, write: true });
  const download = nodes(pngTree).find(node => node.type === 'a' && node.props.download !== undefined);
  assert.match(String(download?.props.download), /LOG-202612-0001\.png$/);

  const failed = harness({ evidence: async () => { throw new Error('Akses lampiran ditolak.'); } });
  failed.render({ shipment: { ...shipment, logistics: bill }, write: true });
  await flush();
  const failedTree = failed.render({ shipment: { ...shipment, logistics: bill }, write: true });
  assert.match(text(failedTree), /Akses lampiran ditolak\./);
  assert.equal(nodes(failedTree).some(node => node.type === 'a' && node.props.download !== undefined), false);
});

test('the dialog mutates only logistics service and has no production invoice dependency', () => {
  const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(imports.filter(path => path.startsWith('@/services/')), ['@/services/delivery']);
  assert.doesNotMatch(source, /@\/services\/invoice|supabase|invoicePayments|invoices\./i);
  assert.match(source, /attachLogistics\(s\.id, \{ reference: cleanReference, amount: Number\(amount\), file \}\)/);
});
