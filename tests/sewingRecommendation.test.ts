import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import * as lib from '../src/lib/sewingRecommendation.ts';

const { heldReason, longDay, packageDays, recommendationSchema, searchVariants, sewingLogIsBehind, stockTag } = lib;
type Element = { type: unknown; props: Record<string, unknown> };

const variant = { batch: 'Restock-02', product: 'Row Pants', color: 'Beauty Black', size: 'S', stock: 0, firstStock: false };
const pack = { id: 11, day: '2026-12-25', no: 1, ...variant, qty: 10, last: false, given: false, sewn: 0 };
const queued = { id: 'v1', code: 'LVU-PNT-08-BYB-S', brand: 'LIVOU', ...variant, available: 14, qty: 10, last: false };
const held = { id: 'v2', code: 'CSC-TOP-19-BPK-M', brand: 'CASSCA', batch: 'Produksi Awal', product: 'Celine Top', color: 'Blush Pink', size: 'M',
  stock: 0, firstStock: true, cut: 33, sewn: 1, finished: 0, stocked: 0, reason: 'FINISHING' as const, pcs: 1 };
const snapshot = { today: '2026-12-25', stockAt: '2026-12-25T07:46:00+00:00', sewnUntil: '2026-12-24', packages: [pack], queue: [queued], held: [held] };

function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (typeof element.type === 'function') return [element, ...nodes(element.type(element.props))];
  return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const element = node as Element;
    return typeof element.type === 'function' ? text(element.type(element.props)) : text(element.props.children);
  }
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
/** Jalankan satu berkas sumber dengan modul pengganti yang disebut saja. */
function load(path: string, modules: Record<string, unknown>) {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Error, require: (name: string) => {
    if (name === 'react/jsx-runtime') return jsx;
    if (name === '@/lib/sewingRecommendation') return lib;
    if (name === '@/lib/tableStyles') return { softBadgeClass: (tone: string) => tone, TABLE_TEMPLATE_WRAPPER: '' };
    if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
    if (name in modules) return modules[name];
    throw new Error(`Unexpected import ${name}`);
  } });
  return exports;
}
const cells = load('components/SewingRecommendation/VariantCells.tsx', {});
const { PackageDay } = load('components/SewingRecommendation/PackageDay.tsx', { '@/components/SewingRecommendation/VariantCells': cells }) as {
  PackageDay: (props: Record<string, unknown>) => Element;
};
const renderDay = (props: Record<string, unknown>) => PackageDay({
  day: '2026-12-25', items: [pack], isToday: true, isMobile: false, canGive: true, pending: new Map(), onGive() {}, ...props,
});

test('paket dikelompokkan per hari, terbaru di atas, dan hari ini selalu ada', () => {
  const kemarin = { ...pack, id: 1, day: '2026-12-24' };
  assert.deepEqual(packageDays({ today: '2026-12-25', packages: [kemarin] }).map(({ day, items }) => [day, items.length]), [['2026-12-25', 0], ['2026-12-24', 1]]);
  assert.deepEqual(packageDays({ today: '2026-12-25', packages: [pack, { ...pack, id: 12, no: 2 }] })[0].items.map(item => item.no), [1, 2]);
  assert.equal(longDay('2026-12-24'), 'Kamis, 24 Des 2026');
});

test('Baru untuk desain yang belum pernah masuk stok, Habis untuk yang pernah dijual', () => {
  assert.equal(stockTag({ stock: 0, firstStock: true })?.label, 'Baru');
  assert.equal(stockTag({ stock: 0, firstStock: false })?.label, 'Habis');
  assert.equal(stockTag({ stock: -2, firstStock: false })?.label, 'Habis', 'stok minus dari pesanan berlebih');
  assert.equal(stockTag({ stock: 3, firstStock: false }), null);
});

test('alasan ditahan menyebut tahap dan jumlahnya', () => {
  assert.equal(heldReason({ reason: 'SEWING', pcs: 6 }).label, 'Sedang dijahit · 6 pcs');
  assert.equal(heldReason({ reason: 'FINISHING', pcs: 22 }).label, 'Antre finishing · 22 pcs');
  assert.equal(heldReason({ reason: 'STOCK', pcs: 15 }).label, 'Belum masuk stok · 15 pcs');
  assert.equal(heldReason({ reason: 'DONE', pcs: 0 }).label, 'Sudah masuk stok semua');
});

test('pencarian mencocokkan semua kata di kolom mana pun', () => {
  const rows = [queued, { ...queued, id: 'v3', product: 'Gena Pants', color: 'Black', size: 'XL', code: 'LVU-PNT-02-BLK-XL' }];
  assert.deepEqual(searchVariants(rows, ' xl  gena ').map(row => row.id), ['v3']);
  assert.deepEqual(searchVariants(rows, 'pnt-08').map(row => row.id), ['v1']);
  assert.equal(searchVariants(rows, '  ').length, 2);
  assert.equal(searchVariants(rows, 'gena ivory').length, 0);
});

test('peringatan catatan jahit muncul bila tertinggal lebih dari tiga hari', () => {
  assert.equal(sewingLogIsBehind({ today: '2026-12-25', sewnUntil: '2026-11-30' }), true);
  assert.equal(sewingLogIsBehind({ today: '2026-12-25', sewnUntil: '2026-12-22' }), false);
  assert.equal(sewingLogIsBehind({ today: '2026-12-25', sewnUntil: null }), false);
});

test('layanan meneruskan argumen, menerjemahkan penolakan, dan menolak jawaban yang tidak lengkap', async () => {
  const calls: unknown[] = [];
  let answer: { data: unknown; error: { message: string } | null } = { data: snapshot, error: null };
  const service = load('services/sewingRecommendation.ts', { '@/lib/supabase': { supabase: { rpc: async (...args: unknown[]) => { calls.push(args); return answer; } } } }) as {
    read: () => Promise<typeof snapshot>; give: (id: number, given: boolean) => Promise<typeof snapshot>;
  };
  assert.deepEqual(await service.read(), recommendationSchema.parse(snapshot));
  await service.give(11, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['sewing_recommendation', null], ['sewing_package_give', { p_id: 11, p_given: true }]]);
  answer = { data: null, error: { message: 'PACKAGE_REPLACED' } };
  await assert.rejects(service.give(11, true), /sudah diganti/);
  answer = { data: null, error: { message: 'DASHBOARD_ACCESS_DENIED' } };
  await assert.rejects(service.give(11, true), /Tidak ada akses/);
  answer = { data: { ...snapshot, queue: [{ id: 'v1' }] }, error: null };
  await assert.rejects(service.read(), /tidak terbaca/);
});

test('centang mengirim paketnya; yang sudah dijahit atau tanpa izin tidak bisa diubah', () => {
  const sent: unknown[] = [];
  const box = (props: Record<string, unknown>) => nodes(renderDay({ onGive: (...args: unknown[]) => sent.push(args), ...props })).find(node => node.type === 'Checkbox')!;
  const free = box({});
  assert.equal(free.props['aria-label'], 'Dibagikan: paket 1, Row Pants Beauty Black S');
  assert.equal(free.props.disabled, false);
  (free.props.onCheckedChange as (value: boolean) => void)(true);
  assert.deepEqual(sent, [[11, true]]);

  const saving = box({ pending: new Map([[11, true]]) });
  assert.equal(saving.props.checked, true, 'langsung terlihat tercentang');
  (saving.props.onCheckedChange as (value: boolean) => void)(false);
  assert.equal(sent.length, 1, 'klik kedua diabaikan selama menyimpan');

  assert.equal(box({ items: [{ ...pack, given: true, sewn: 4 }] }).props.disabled, true);
  assert.equal(box({ canGive: false }).props.disabled, true);
});

test('ringkasan hari, tanda paket terakhir, dan hasil jahit tampil di laptop maupun HP', () => {
  const items = [{ ...pack, given: true, sewn: 10 }, { ...pack, id: 12, no: 2, given: true, sewn: 4 }, { ...pack, id: 13, no: 3, qty: 7, last: true }];
  for (const isMobile of [false, true]) {
    const tree = renderDay({ items, isMobile });
    const body = text(tree);
    assert.match(body, /Jumat, 25 Des 2026Hari ini2\/3 dibagikan · 1\/3 selesai/);
    for (const part of ['10/10', '4/10', '0/7', 'Restock-02', 'Habis']) assert.ok(body.includes(part), `${isMobile ? 'HP' : 'laptop'}: ${part}`);
    assert.match(body, isMobile ? /7 pcs \(last\)/ : /7 \(last\)/);
    const rows = nodes(tree).filter(node => node.props['data-package']);
    assert.deepEqual(rows.map(node => /bg-\[#fce8e8\]/.test(String(node.props.className))), [false, false, true]);
  }
  assert.match(text(renderDay({ items: [] })), /Tidak ada yang perlu dijahit/);
  assert.doesNotMatch(text(renderDay({ isToday: false })), /Hari ini/);
});

test('menu, hak akses, dan Activity Log mengenal halaman ini', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  assert.match(read('data/navigation.ts'), /id: 'planning-produksi'[^\n]+\n\s+\{ id: 'rekomendasi-jahit', label: 'Rekomendasi Jahit'/);
  assert.match(read('App.tsx'), /<RekomendasiJahitPage access=\{moduleLimit\(access, 'rekomendasi-jahit'\)\} \/>/);
  assert.match(read('lib/pageActivity.ts'), /'rekomendasi-jahit':\['sewing_packages'\]/);
});
