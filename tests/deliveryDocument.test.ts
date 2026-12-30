import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/components/Delivery/ShipmentDetail.tsx', import.meta.url), 'utf8');
const FRAGMENT = Symbol.for('react.fragment');

type VNode = {
  type: string | symbol | ((props: Record<string, unknown>) => VNode);
  props: Record<string, unknown>;
};

function load() {
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const jsx = (type: VNode['type'], props: Record<string, unknown>) => ({ type, props: props ?? {} });
  const portals: VNode[] = [];
  const imports: Record<string, unknown> = {
    react: { useEffect() {}, useState: (value: unknown) => [value, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: FRAGMENT },
    'react-dom': { createPortal: (node: VNode) => { portals.push(node); return node; } },
    '@/services/delivery': { deliveryEvidence: async () => '' },
  };
  const exports = {} as Record<string, (props: Record<string, unknown>) => VNode>;
  new Function('exports', 'require', 'document', outputText)(exports, (id: string) => imports[id] ?? {}, { body: null });
  return { exports, portals };
}

function nodes(value: unknown, out: VNode[] = []): VNode[] {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const item of value) nodes(item, out); return out; }
  const node = value as VNode;
  if (typeof node.type === 'function') { nodes(node.type(node.props), out); return out; }
  if (node.type === FRAGMENT) { nodes(node.props.children, out); return out; }
  out.push(node);
  nodes(node.props.children, out);
  return out;
}

function text(value: unknown): string {
  if (value == null || value === false) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(text).join('');
  const node = value as VNode;
  if (typeof node.type === 'function') return text(node.type(node.props));
  if (node.type === FRAGMENT) return text(node.props.children);
  if (node.type === 'style') return '';
  return text(node.props.children);
}

const lines = [
  { woId: 'a', orderId: '1', code: 'KPK-001', product: 'Kemeja Batik', color: 'Navy', size: 'M', qty: 12, note: '' },
  { woId: 'b', orderId: '2', code: 'KPK-002', product: 'Dress Casual', color: 'Hitam', size: 'L', qty: 8, note: 'Packing rapi' },
  { woId: 'c', orderId: '3', code: 'KPK-001', product: 'Kaos Polos', color: 'Putih', size: 'XL', qty: 24, note: '' },
];
const shipment = {
  id: '2f8a2e6a-1f0c-4a5b-9c7e-0d5f1e3b4a6c', number: 'SJ-2026-0012', client: 'PT Contoh Sejahtera',
  date: '2026-12-21', sender: 'Konveksi Livou', address: 'Jl. Merdeka No. 10\nKec. Tangerang, Banten', receiver: null,
  receivedDate: null, partialView: false, lines,
};

const documentNode = () => load().exports.DeliveryDocument({ shipment });
const cssOf = (tree: VNode) => String(nodes(tree).find(node => node.type === 'style')?.props.children ?? '');

test('Delivery note keeps metadata per order ID and one combined table in shipment order', () => {
  const tree = load().exports.DeliveryDocument({ shipment: { ...shipment, lines: [...lines, { ...lines[0], woId: 'd', qty: 2 }] },
    details: { phone: 'TEST-HP', references: new Map([['1', 'REF-TEST']]) } });
  const all = text(tree);
  assert.equal(text(nodes(tree).find(n => n.type === 'h1')), 'DELIVERY NOTE');
  assert.equal(nodes(tree).find(n => n.type === 'img')?.props.alt, 'LIVOU group');
  assert.ok(all.includes(`SHIP TO${shipment.client}TEST-HP${shipment.address}`));
  assert.ok(all.includes(`DELIVERY NO${shipment.number}21 December 2026`));
  const tables = nodes(tree).filter(n => n.type === 'table');
  assert.equal(tables.length, 1);
  const metadata = nodes(tree).filter(n => n.props.className === 'sj-meta');
  assert.equal(metadata.length, 3);
  for (const [index, row] of metadata.entries()) {
    assert.equal(text(row), `PRODUCT NAME${lines[index].product}CLIENT REF. NO (if any)${index ? '—' : 'REF-TEST'}PRODUCTION NO${lines[index].code}`);
  }
  const table = nodes(tables[0]);
  assert.deepEqual(table.filter(n => n.type === 'th').map(text), ['No', 'Nama Barang', 'Qty', 'Satuan']);
  assert.deepEqual(nodes(table.find(n => n.type === 'tbody')).filter(n => n.type === 'tr').map(text), [
    '1Kemeja Batik (Navy / M)12Pcs', '2Dress Casual (Hitam / L)8Pcs', '3Kaos Polos (Putih / XL)24Pcs', '4Kemeja Batik (Navy / M)2Pcs',
  ]);
  assert.deepEqual(table.filter(n => n.type === 'tfoot').map(text), ['Total46Pcs']);
  assert.match(all, /Yang Menerima,.*Yang Menyerahkan,/);
  assert.equal(nodes(tree).filter(n => n.props.className === 'sj-dotted').length, 2);
  assert.doesNotMatch(all, /Unit Price|Rp|Konveksi Livou|Keterangan|Packing rapi|Paket|packages|Invoice/i);
});

test('DeliveryDocument keeps a single empty address and long lists without a fixed page height', () => {
  const empty = load().exports.DeliveryDocument({ shipment: { ...shipment, address: '' } });
  assert.equal(text(nodes(empty).find(node => node.props.className === 'sj-address')), '');

  const many = load().exports.DeliveryDocument({
    shipment: { ...shipment, lines: Array.from({ length: 30 }, (_, index) => ({ ...lines[0], woId: `w${index}`, qty: index + 1 })) },
  });
  assert.equal(nodes(many).filter(node => node.type === 'tr').length, 32);
  assert.equal(text(many).match(/Pcs/g)?.length, 31);
  assert.deepEqual(nodes(many).filter(n => n.type === 'tfoot').map(text), ['Total465Pcs']);
});

test('the print stylesheet is A4, hides app chrome, and repeats table headers safely across pages', () => {
  const css = cssOf(documentNode());


  assert.match(css, /@page\{size:A4 portrait;margin:0\}/);
  assert.match(css, /border-block:1px solid #888/);
  assert.match(css, /tfoot\{display:table-row-group/);
  assert.doesNotMatch(css, /2px solid|1\.5px solid/);
  assert.match(css, /body:has\(> \[data-delivery-print\]\) > :not\(\[data-delivery-print\]\)\{display:none !important\}/);
  assert.match(css, /\[data-delivery-print\]\{display:block !important/);
  assert.match(css, /\[data-delivery-print\] \.sj-paper\{[^}]*min-height:0 !important[^}]*padding:9mm 13mm !important/);
  assert.match(css, /\[data-delivery-print\] \.sj-paper\{[^}]*box-shadow:none !important/);
  assert.match(css, /\[data-delivery-print\] \.sj-head\{break-inside:avoid;break-after:avoid/);
  assert.match(css, /\[data-delivery-print\] \.sj-items thead\{display:table-header-group\}/);
  assert.match(css, /\[data-delivery-print\] \.sj-items tr\{break-inside:avoid/);
  assert.match(css, /\[data-delivery-print\] \.sj-sign\{break-inside:avoid/);
  assert.doesNotMatch(css, /\[data-delivery-print\] \.sj-paper\{[^}]*height:297mm/);
});

test('the preview is responsive and monochrome while remaining an A4 sheet', () => {
  const css = cssOf(documentNode());
  assert.match(css, /\.sj-frame\{width:100%;max-width:210mm;margin-inline:auto;container-type:inline-size\}/);
  assert.match(css, /\.sj-paper\{[^}]*min-height:calc\(100cqw \* 1\.4142857\)/);
  assert.match(css, /font-size:clamp\(12px,1\.76cqw,14px\)/);
  assert.match(css, /\.sj-items td\{padding:\.21em \.45em/);
  assert.match(css, /@container \(max-width:580px\)/);
  assert.match(css, /\.sj-paper\{[^}]*background:#fff;color:#000/);
});

test('ShipmentDetail keeps the screen preview, print portal and receipt evidence separate', () => {
  const complete = load();
  const tree = complete.exports.ShipmentDetail({ shipment });
  const print = nodes(tree).find(node => node.props['data-delivery-print'] === '');
  assert.ok(print, 'complete shipments print through the body portal');
  assert.match(String(print!.props.className), /\bhidden\b/);
  assert.equal(complete.portals.length, 1);
  assert.equal(text(print), text(documentNode()));
  assert.match(text(print), /DELIVERY NOTE/);
  assert.match(text(print), /KPK-001.*KPK-002/);
  assert.doesNotMatch(text(print), /Foto penerimaan|Tanda tangan penerima|APP CHROME/);
  assert.equal(nodes(tree).filter(node => node.type === 'table').length, 2, 'one combined table per preview and print');

  const received = load();
  const receivedTree = received.exports.ShipmentDetail({ shipment: { ...shipment, receiver: 'Ina', receivedDate: '2026-12-22' } });
  const captions = nodes(receivedTree).filter(node => node.type === 'figcaption').map(node => text(node));
  assert.deepEqual(captions, ['Foto penerimaan', 'Tanda tangan penerima']);
  assert.ok(nodes(receivedTree).filter(node => node.type === 'figure').length === 2);

  const partial = load();
  const partialTree = partial.exports.ShipmentDetail({ shipment: { ...shipment, partialView: true } });
  assert.equal(nodes(partialTree).some(node => node.props['data-delivery-print'] === ''), false);
  assert.equal(nodes(partialTree).some(node => node.type === 'figure'), false);
  assert.equal(partial.portals.length, 0);
  assert.match(text(partialTree), /Surat jalan gabungan/);
});