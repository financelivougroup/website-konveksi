import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { formatCurrency } from '../src/lib/utils.ts';
import * as approval from '../src/lib/expenseApproval.ts';
import * as totals from '../src/lib/expenseTotals.ts';
import * as expenseList from '../src/lib/expenseList.ts';

interface Element { type: unknown; props: Record<string, unknown> }
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const hasReceiveSection = (tree: unknown) => nodes(tree).some(node => node.props.title === 'Penerimaan Barang');
const labels = (tree: unknown) => nodes(tree).filter(node => node.type === 'dt').map(node => text(node));
const values = (tree: unknown) => nodes(tree).filter(node => node.type === 'dd').map(node => text(node));
const stepper = (tree: unknown) => {
  const bar = nodes(tree).find(node => node.props['aria-label'] === 'Tahap approval');
  assert.ok(bar, 'stepper ada');
  return text(bar);
};

interface HookSlot { value?: unknown; cleanup?: (() => void) | undefined; deps?: unknown[] }

function detailHarness() {
  const hooks: Array<HookSlot | undefined> = [];
  let cursor = 0;
  const calls: unknown[][] = [];
  const components: Record<string, (props: Record<string, unknown>) => Element> = {};
  const stub = new Proxy({}, { get: (_target, key) => String(key) });
  const previews: Array<{ url: string; file: File }> = [];
  const revoked: string[] = [];
  const code = ts.transpileModule(
    readFileSync(new URL('../src/components/Expense/ApprovalDetail.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  vm.runInNewContext(code, {
    exports: components,
    URL: {
      createObjectURL(file: File) {
        const url = `blob:preview-${previews.length + 1}`;
        previews.push({ url, file });
        return url;
      },
      revokeObjectURL(url: string) { revoked.push(url); },
    },
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return {
        useState(initial: unknown) {
          const slot = hooks[cursor++] ??= {};
          if (!('value' in slot)) slot.value = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          return [slot.value, (next: unknown) => {
            slot.value = typeof next === 'function' ? (next as (v: unknown) => unknown)(slot.value) : next;
          }];
        },
        useRef(initial: unknown) {
          const slot = hooks[cursor++] ??= {};
          if (!('value' in slot)) slot.value = { current: initial };
          return slot.value;
        },
        useEffect(effect: () => void | (() => void), deps?: unknown[]) {
          const slot = hooks[cursor++] ??= {};
          const changed = !slot.deps || !deps || slot.deps.length !== deps.length
            || deps.some((value, index) => !Object.is(value, slot.deps![index]));
          if (!changed) return;
          slot.cleanup?.();
          const cleanup = effect();
          slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
          slot.deps = deps;
        },
      };
      if (name === '@/lib/expenseApproval') return approval;
      if (name === '@/lib/expenseTotals') return totals;
      if (name === '@/lib/utils') return { formatCurrency, cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
      if (name === '@/lib/expenseList') return expenseList;
      if (name === '@/services/expenseApprovals') return {
        downloadEvidence: (...args: unknown[]) => calls.push(['download', ...args]),
        sendBackApproval: (...args: unknown[]) => calls.push(['sendBack', ...args]),
        stepApproval: (...args: unknown[]) => calls.push(['step', ...args]),
      };
      if (name === '@/components/AppDatePicker') return { AppDatePicker: 'AppDatePicker' };
      if (name === './ExpenseRequestDialog') return { ExpenseRequestDialog: 'ExpenseRequestDialog' };
      if (name === 'lucide-react') return stub;
      if (name.startsWith('@/')) return stub;
      throw new Error(name);
    },
  });
  const render = (props: Record<string, unknown>) => { cursor = 0; return components.ApprovalDetail(props); };
  const unmount = () => { for (const slot of hooks) { slot?.cleanup?.(); if (slot) slot.cleanup = undefined; } };
  return { render, calls, previews, revoked, unmount };
}

const row = {
  id: 'r', stage: 'RECEIVE', creatorId: 'other', receiptOnly: true,
  invoiceName: 'invoice.pdf', paymentName: 'proof.pdf', transactionType: 'Procurement', paymentType: 'TRANSFER',
  requestNo: 'PO-2026-0001', createdBy: 'Owner', createdAt: '2026-12-01T00:00:00Z',
  expenseId: null, reason: null, revision: 2, receiveName: null, receiveDate: null,
  payload: {
    entry_date: '2026-12-01', type_name: 'PURCHASE', main_category_name: 'PRODUCTION',
    sub_category_name: 'SEWING', item_name: 'Kain', category_path: 'PURCHASE › PRODUCTION › SEWING › Kain',
    vendor_name: 'Toko Kain', nama_barang: 'Kain', note: '', pic: 'Ana', quantity: 2, unit_price: 50,
    shipping_admin: 0, discount_cashback: 0, flow_transaction: 'TRANSFER', material_type: 'MATERIAL',
  },
};

test('inventory dan owner dapat mengisi penerimaan: foto-only, pratinjau, konfirmasi mengirim file + tanggal', async () => {
  for (const role of ['inventory', 'owner']) {
    const h = detailHarness();
    const saved: boolean[] = [];
    const props = { row, form: {}, profile: { id: role, role }, canEdit: true, onClose() {}, onSaved: (posted: boolean) => saved.push(posted) };
    let tree = h.render(props);
    const action = () => nodes(tree).find(node => node.type === 'Button' && text(node).trim() === 'Konfirmasi penerimaan');
    assert.ok(action(), `${role}: tombol konfirmasi ada`);
    assert.equal(action()!.props.disabled, true, `${role}: awal tombol nonaktif`);
    assert.equal(hasReceiveSection(tree), true, `${role}: section 04 dirender`);
    assert.match(text(tree), /Tanggal Diterima/);
    assert.match(text(tree), /Bukti Barang/);

    const proof = nodes(tree).find(node => node.props.id === 'receive-proof')!;
    assert.ok(proof, `${role}: input bukti barang ada`);
    assert.equal(proof.props.accept, 'image/jpeg,image/png,image/webp', `${role}: hanya foto`);
    assert.equal(proof.props.type, 'file');

    (proof.props.onChange as (e: unknown) => void)({ target: { files: [new File(['x'], 'bukti.pdf', { type: 'application/pdf' })] } });
    tree = h.render(props);
    assert.match(text(tree), /Bukti Barang harus foto JPG, PNG, atau WebP maks\. 3 MB\./);
    assert.equal(action()!.props.disabled, true, `${role}: PDF tidak membuka tombol`);
    assert.equal(nodes(tree).some(node => node.type === 'img'), false, `${role}: tidak ada pratinjau untuk PDF`);

    const huge = new File(['x'], 'besar.png', { type: 'image/png' });
    Object.defineProperty(huge, 'size', { value: 3 * 1024 * 1024 + 1 });
    (nodes(tree).find(node => node.props.id === 'receive-proof')!.props.onChange as (e: unknown) => void)({ target: { files: [huge] } });
    tree = h.render(props);
    assert.match(text(tree), /Bukti Barang harus foto JPG, PNG, atau WebP maks\. 3 MB\./);

    const datepicker = nodes(tree).find(node => node.type === 'AppDatePicker')!;
    assert.ok(datepicker, `${role}: AppDatePicker dipakai`);
    (datepicker.props.onChange as (value: string) => void)('2026-12-15');
    tree = h.render(props);
    assert.equal(action()!.props.disabled, true, `${role}: tanggal saja belum cukup`);

    const first = new File(['x'], 'terima.png', { type: 'image/png' });
    (nodes(tree).find(node => node.props.id === 'receive-proof')!.props.onChange as (e: unknown) => void)({ target: { files: [first] } });
    tree = h.render(props);
    let image = nodes(tree).find(node => node.type === 'img');
    assert.ok(image, `${role}: thumbnail tampil`);
    assert.equal(image!.props.src, 'blob:preview-1');
    assert.match(text(tree), /terima\.png/, `${role}: nama file tampil`);
    assert.equal(action()!.props.disabled, false, `${role}: tanggal + foto membuka tombol`);

    const second = new File(['y'], 'terima2.jpg', { type: 'image/jpeg' });
    (nodes(tree).find(node => node.props.id === 'receive-proof')!.props.onChange as (e: unknown) => void)({ target: { files: [second] } });
    tree = h.render(props);
    image = nodes(tree).find(node => node.type === 'img');
    assert.equal(image!.props.src, 'blob:preview-2', `${role}: pratinjau mengikuti file baru`);
    assert.deepEqual(h.revoked, ['blob:preview-1'], `${role}: URL lama dilepas saat ganti`);

    (action()!.props.onClick as () => void)();
    await tick();
    await tick();
    const step = h.calls.find(call => call[0] === 'step');
    assert.ok(step, `${role}: stepApproval dipanggil`);
    assert.equal(step![1], row);
    assert.equal(step![2], null);
    assert.equal(step![3], second);
    assert.equal(step![4], '2026-12-15');
    assert.deepEqual(saved, [true], `${role}: RECEIVE sukses memanggil onSaved(posted=true)`);
    h.unmount();
    assert.deepEqual(h.revoked, ['blob:preview-1', 'blob:preview-2'], `${role}: URL dilepas saat unmount`);
  }
});

test('onSaved menandai posted untuk RECEIVE dan FINANCE, bukan untuk tahap lain', async () => {
  for (const [stage, role, label, expected] of [
    ['REVIEW', 'owner', 'Approve', false],
    ['FINANCE', 'finance', 'Validasi & catat Expense', true],
  ] as const) {
    const h = detailHarness();
    const saved: boolean[] = [];
    const tree = h.render({ row: { ...row, stage }, form: {}, profile: { id: role, role }, canEdit: true, onClose() {}, onSaved: (posted: boolean) => saved.push(posted) });
    const action = nodes(tree).find(node => node.type === 'Button' && text(node).trim() === label);
    assert.ok(action, `${stage}: tombol ${label} ada`);
    (action!.props.onClick as () => void)();
    await tick();
    await tick();
    assert.ok(h.calls.some(call => call[0] === 'step'), `${stage}: stepApproval dipanggil`);
    assert.deepEqual(saved, [expected], `${stage}: onSaved(${expected})`);
    h.unmount();
  }
});

test('finance tidak dapat mengisi penerimaan (read-only); tanggal tersimpan tampil dd/mm/yyyy dan bukti dapat diunduh', async () => {
  const h = detailHarness();
  const saved = { ...row, stage: 'FINANCE', receiveName: 'terima.png', receiveDate: '2026-12-15' };
  const tree = h.render({ row: saved, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.equal(hasReceiveSection(tree), true, 'section 04 read-only dirender');
  assert.match(text(tree), /Tanggal Diterima.*15\/12\/2026/);
  assert.doesNotMatch(text(tree), /2026-12-15/);
  assert.equal(nodes(tree).some(node => node.props.id === 'receive-proof'), false, 'tidak ada input berkas read-only');
  const button = nodes(tree).find(node => node.type === 'Button' && text(node).includes('Bukti barang · terima.png'));
  assert.ok(button, 'tombol unduh bukti barang ada');
  (button!.props.onClick as () => void)();
  await tick();
  const download = h.calls.find(call => call[0] === 'download');
  assert.deepEqual(download, ['download', saved, 'receive']);

  const h2 = detailHarness();
  const legacy = h2.render({ row: { ...row, stage: 'POSTED', expenseId: 9 }, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.equal(hasReceiveSection(legacy), false, 'tanpa data tersimpan section 04 tidak muncul');
});

test('inventory melihat semua informasi tetapi tidak dapat mengedit pengajuan', () => {
  const h = detailHarness();
  const own = { ...row, stage: 'REVISION', creatorId: 'inv', receiptOnly: false };
  const tree = h.render({ row: own, form: {}, profile: { id: 'inv', role: 'inventory' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.equal(nodes(tree).some(node => node.type === 'Button' && text(node).trim() === 'Edit'), false, 'tidak ada tombol Edit');
});

test('SALDO SHOPEE menyembunyikan langkah PAYMENT di stepper; data lama di PAYMENT tetap menampilkannya', () => {
  const shopeeRow = { ...row, payload: { ...row.payload, flow_transaction: ' saldo shopee ' } };
  const h = detailHarness();
  const reviewed = h.render({ row: { ...shopeeRow, stage: 'REVIEW' }, form: {}, profile: { id: 'own', role: 'owner' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.match(stepper(reviewed), /Review Approval/);
  assert.doesNotMatch(stepper(reviewed), /Awaiting Payment/, 'PAYMENT disembunyikan untuk SALDO SHOPEE');
  assert.match(stepper(reviewed), /Receive Confirmation/);
  assert.match(stepper(reviewed), /Finance Validate/);

  const h2 = detailHarness();
  const received = h2.render({ row: { ...shopeeRow, stage: 'RECEIVE' }, form: {}, profile: { id: 'own', role: 'owner' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.doesNotMatch(stepper(received), /Awaiting Payment/);
  const posted = h2.render({ row: { ...shopeeRow, stage: 'POSTED', expenseId: 1 }, form: {}, profile: { id: 'own', role: 'owner' }, canEdit: false, onClose() {}, onSaved() {} });
  assert.doesNotMatch(stepper(posted), /Awaiting Payment/);

  const h3 = detailHarness();
  const legacy = h3.render({ row: { ...shopeeRow, stage: 'PAYMENT' }, form: {}, profile: { id: 'own', role: 'owner' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.match(stepper(legacy), /Awaiting Payment/, 'data lama di PAYMENT tidak macet');

  const normal = h3.render({ row: { ...row, stage: 'REVIEW' }, form: {}, profile: { id: 'own', role: 'owner' }, canEdit: true, onClose() {}, onSaved() {} });
  assert.match(stepper(normal), /Awaiting Payment/, 'non-Shopee tetap melalui PAYMENT');
});

test('section 02 menampilkan Jenis material read-only saat payload.material_type ada', () => {
  const h = detailHarness();
  const tree = h.render({ row, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: false, onClose() {}, onSaved() {} });
  const fieldLabels = labels(tree);
  const fieldValues = values(tree);
  const index = fieldLabels.findIndex(label => label.startsWith('Jenis'));
  assert.ok(index >= 0, 'label Jenis ada');
  assert.match(fieldLabels[index], /Material atau non-material/);
  assert.equal(fieldValues[index], 'Material');

  const h2 = detailHarness();
  const without = { ...row, payload: { ...row.payload, material_type: undefined } };
  const plain = h2.render({ row: without, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: false, onClose() {}, onSaved() {} });
  assert.equal(nodes(plain).some(node => node.type === 'dt' && text(node).startsWith('Jenis')), false, 'Jenis tidak tampil tanpa material_type');
});

test('section 02 menampilkan informasi konversi hanya bila payload punya unit/konversi', () => {
  const h = detailHarness();
  const plain = h.render({ row, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: false, onClose() {}, onSaved() {} });
  assert.equal(labels(plain).some(label => label.startsWith('Satuan')), false, 'tanpa unit tidak ada baris Satuan');
  assert.equal(labels(plain).some(label => label.startsWith('Konversi')), false, 'tanpa factor tidak ada baris Konversi');

  const converted = { ...row, payload: { ...row.payload, unit: 'pcs', conversion_factor: 2, conversion_unit: 'm', quantity: 2 } };
  const h2 = detailHarness();
  const tree = h2.render({ row: converted, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: false, onClose() {}, onSaved() {} });
  const fieldLabels = labels(tree);
  const fieldValues = values(tree);
  const valueOf = (label: string) => fieldValues[fieldLabels.findIndex(entry => entry.startsWith(label))];
  assert.equal(valueOf('Satuan'), 'pcs');
  assert.equal(valueOf('Konversi'), '1 pcs = 2 m');
  assert.equal(valueOf('Qty Hasil Konversi'), '4 m');

  const h3 = detailHarness();
  const override = { ...row, payload: { ...row.payload, unit: 'pcs', conversion_factor: 2, conversion_unit: 'm', quantity: 2, converted_qty: 5 } };
  const withOverride = h3.render({ row: override, form: {}, profile: { id: 'fin', role: 'finance' }, canEdit: false, onClose() {}, onSaved() {} });
  const overrideLabels = labels(withOverride);
  const overrideValues = values(withOverride);
  assert.equal(overrideValues[overrideLabels.findIndex(entry => entry.startsWith('Qty Hasil Konversi'))], '5 m');
});
