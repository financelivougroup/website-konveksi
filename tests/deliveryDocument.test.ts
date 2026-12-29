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
    '@/lib/typedDate': { formatDisplayDate: (iso: string) => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
      return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
    } },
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

test('DeliveryDocument renders the reference surat jalan structure with unique production codes', () => {
  const tree = documentNode();
  const all = text(tree);

  assert.equal(nodes(tree).filter(node => node.type === 'h1').length, 1);
  assert.match(all, /SURAT JALAN/);
  assert.match(all, /No\.SJ-2026-0012/);
  assert.match(all, /Kode Produksi Konveksi :KPK-001, KPK-002/);
  assert.match(all, /Kepada Yth :PT Contoh Sejahtera/);
  assert.match(all, /Jl\. Merdeka No\. 10\nKec\. Tangerang, Banten/);
  assert.equal(text(nodes(tree).find(node => node.props.className === 'sj-date')), '21/12/2026');
  assert.match(all, /Dengan hormat,/);
  assert.match(all, /Mohon diterima barang tersebut di bawah ini\./);

  const headers = nodes(tree).filter(node => node.type === 'th').map(node => text(node));
  assert.deepEqual(headers, ['No.', 'Nama Barang', 'Qty', 'Satuan']);

  const rows = nodes(tree).filter(node => node.type === 'tr' && node.props.className === undefined);
  assert.equal(rows.length, 4, 'header plus three data rows');
  assert.equal(nodes(tree).filter(node => node.props.className === 'sj-empty').length, 5);
  assert.match(text(rows[1]), /1Kemeja Batik \(Navy \/ M\)12/);
  assert.match(text(rows[2]), /2Dress Casual \(Hitam \/ L\)8Pcs$/);
  assert.match(text(rows[3]), /3Kaos Polos \(Putih \/ XL\)24/);
  for (const row of rows.slice(1)) {
    assert.equal(text(nodes(row).filter(node => node.type === 'td')[3]), 'Pcs');
  }
  for (const row of nodes(tree).filter(node => node.props.className === 'sj-empty')) {
    assert.equal(text(row), '');
  }

  assert.match(all, /Yang Menerima,/);
  assert.match(all, /Yang Menyerahkan,/);
  assert.doesNotMatch(all, /Konveksi Livou|Keterangan|Packing rapi/);
  assert.equal(nodes(tree).filter(node => node.props.className === 'sj-dotted').length, 2);
  assert.doesNotMatch(all, /Paket|packages|Order No\.|Total pcs|Surat Jalan ·/i);
});

test('DeliveryDocument keeps a single empty address and long lists without a fixed page height', () => {
  const empty = load().exports.DeliveryDocument({ shipment: { ...shipment, address: '' } });
  assert.equal(text(nodes(empty).find(node => node.props.className === 'sj-address')), '');

  const many = load().exports.DeliveryDocument({
    shipment: { ...shipment, lines: Array.from({ length: 30 }, (_, index) => ({ ...lines[0], woId: `w${index}`, qty: index + 1 })) },
  });
  assert.equal(nodes(many).filter(node => node.type === 'tr' && node.props.className === undefined).length, 31);
  assert.equal(nodes(many).filter(node => node.props.className === 'sj-empty').length, 0);
});

test('the print stylesheet is A4, hides app chrome, and repeats table headers safely across pages', () => {
  const css = cssOf(documentNode());

  assert.match(css, /@page\{size:A4 portrait;margin:10mm 6mm 8mm\}/);
  assert.match(css, /body:has\(> \[data-delivery-print\]\) > :not\(\[data-delivery-print\]\)\{display:none !important\}/);
  assert.match(css, /\[data-delivery-print\]\{display:block !important/);
  assert.match(css, /\[data-delivery-print\] \.sj-paper\{[^}]*min-height:0 !important[^}]*padding:0 !important/);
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
  assert.match(css, /font-size:clamp\(9\.5px,1\.85cqw,11pt\)/);
  assert.match(css, /\.sj-items th\{height:2\.07em;padding:\.25em/);
  assert.match(css, /\.sj-items td\{height:2\.17em;padding:\.25em[^}]*overflow-wrap:anywhere/);
  assert.match(css, /@container \(max-width:520px\)/);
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
  assert.match(text(print), /SURAT JALAN/);
  assert.match(text(print), /KPK-001, KPK-002/);
  assert.doesNotMatch(text(print), /Foto penerimaan|Tanda tangan penerima|APP CHROME/);
  assert.equal(nodes(tree).filter(node => node.type === 'table').length, 2, 'one preview table and one print table');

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