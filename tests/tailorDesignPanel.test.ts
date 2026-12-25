import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import * as model from '../src/components/TailorDesign/model.ts';
import type {
  TailorDesignBundle,
  TailorDesignDesign,
  TailorDesignRecord,
} from '../src/components/TailorDesign/model.ts';

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const photoPath = `${uuid(1)}/${uuid(2)}/${uuid(3)}.jpg`;
const newId = uuid(50);

const designs: TailorDesignDesign[] = [
  { key: 'd1', product: 'Mii Pants', brand: 'Cassca', photo: photoPath, version: 2, orders: ['PO/CSC/2612/B01'] },
  { key: 'd2', product: 'Lily Dress', brand: 'Jojocara', photo: null, version: 1, orders: ['PO/JCR/2612/B02'] },
  { key: 'd3', product: 'Sora Skirt', brand: 'Livou', photo: photoPath, orders: ['PO/LVO/2612/B03'] },
  { key: 'd4', product: 'Elodie Coat', brand: 'Livou', photo: null, orders: ['PO/LVO/2612/B04'] },
];

const tailors = [
  { id: 1, name: 'Asni' },
  { id: 2, name: 'Rina' },
];

function record(overrides: Partial<TailorDesignRecord> = {}): TailorDesignRecord {
  return {
    id: uuid(10),
    tailorId: 1,
    tailor: 'Asni',
    designKey: 'd1',
    product: 'Mii Pants',
    brand: 'Cassca',
    version: 2,
    testDate: '2026-12-23',
    qty: 3,
    note: 'Periksa lipatan bawah dan sambungan pinggang.',
    status: 'pending',
    feedback: '',
    reviewer: null,
    reviewedAt: null,
    photoCount: 2,
    ...overrides,
  };
}

function bundle(records: TailorDesignRecord[], overrides: Partial<TailorDesignBundle> = {}): TailorDesignBundle {
  return { canReview: true, tailors, designs, records, ...overrides };
}

interface Element {
  type: unknown;
  props: Record<string, unknown>;
}

function isElement(node: unknown): node is Element {
  return Boolean(node) && typeof node === 'object' && 'type' in node && 'props' in node;
}

function elements(node: unknown, output: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, output);
    return output;
  }
  if (!isElement(node)) return output;
  if (typeof node.type === 'function') {
    elements(node.type(node.props), output);
    return output;
  }
  if (node.type === 'Dialog' && node.props.open !== true) return output;
  output.push(node);
  elements(node.props.children, output);
  return output;
}

function textOf(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (!isElement(node)) return '';
  if (typeof node.type === 'function') return textOf(node.type(node.props));
  if (node.type === 'Dialog' && node.props.open !== true) return '';
  return textOf(node.props.children);
}

interface Overrides {
  bundleQueue?: TailorDesignBundle[];
  canManage?: boolean;
  photos?: Record<string, string[]>;
  submittedId?: string;
  appendPhotos?: (current: readonly string[], files: readonly File[]) => Promise<string[]>;
}

function harness(overrides: Overrides = {}) {
  const states: unknown[] = [];
  const effects: { deps?: unknown[]; cleanup?: () => void }[] = [];
  let cursor = 0;
  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) {
        states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      }
      const set = (next: unknown) => {
        states[index] =
          typeof next === 'function' ? (next as (previous: unknown) => unknown)(states[index]) : next;
      };
      return [states[index], set];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = { current: initial };
      return states[index];
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const index = cursor++;
      const previous = effects[index];
      const changed =
        !previous ||
        !deps ||
        !previous.deps ||
        deps.some((value, position) => !Object.is(value, previous.deps?.[position]));
      if (!changed) return;
      previous?.cleanup?.();
      const cleanup = effect();
      effects[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
    },
    useCallback(fn: (...args: unknown[]) => unknown, deps?: unknown[]) {
      const index = cursor++;
      const previous = states[index] as { fn: (...args: unknown[]) => unknown; deps?: unknown[] } | undefined;
      const changed =
        !previous ||
        !deps ||
        !previous.deps ||
        deps.some((value, position) => !Object.is(value, previous.deps?.[position]));
      if (changed) states[index] = { fn, deps };
      return (states[index] as { fn: (...args: unknown[]) => unknown }).fn;
    },
  };

  const calls = {
    list: 0,
    photos: [] as string[],
    submit: [] as unknown[],
    review: [] as unknown[],
    onChange: 0,
    notices: [] as string[],
    plan: [] as [string, string][],
  };
  const queue = [...(overrides.bundleQueue ?? [])];

  const stubs = {
    '@/lib/supabase': {},
    '@/components/AppDatePicker': { AppDatePicker: 'AppDatePicker' },
    '@/components/ListSkeleton': { ListSkeleton: 'ListSkeleton' },
    '@/components/Upload/FileField': { FileButton: 'FileButton' },
    '@/lib/utils': {
      cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
      randomUuid: () => uuid(99),
    },
    '@/services/samplingMedia': {
      samplingMediaUrl: (path: string | null | undefined) => (path ? `https://media.example/${path}` : null),
    },
    '@/services/productPhotos': {
      productPhotoUrl: (path: string | null | undefined) => (path ? `https://product.example/${path}` : null),
    },
    '@/services/tailorDesign': {
      listTailorDesigns: async () => {
        calls.list += 1;
        const next = queue.shift();
        if (!next) throw new Error('no bundle queued');
        return next;
      },
      listTailorDesignPhotos: async (id: string) => {
        calls.photos.push(id);
        return overrides.photos?.[id] ?? [`data:image/jpeg;base64,${'A'.repeat(16)}`, `data:image/jpeg;base64,${'B'.repeat(16)}`];
      },
      submitTailorDesign: async (input: unknown) => {
        calls.submit.push(input);
        return overrides.submittedId ?? newId;
      },
      reviewTailorDesign: async (input: unknown) => {
        calls.review.push(input);
        return (input as { id: string }).id;
      },
    },
    '@/lib/notify': { notify: { success: (message: string) => { calls.notices.push(message); } } },
    './model': model,
    './photos': {
      appendPhotos:
        overrides.appendPhotos ??
        (async (current: readonly string[], files: readonly File[]) => [
          ...current,
          ...files.map((_, index) => `data:image/jpeg;base64,${'C'.repeat(16)}${index}`),
        ]),
    },
  };

  const exports: Record<string, (props: unknown) => unknown> = {};
  const source = readFileSync(new URL('../src/components/TailorDesign/TailorDesignPanel.tsx', import.meta.url), 'utf8');
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    {
      exports,
      Error,
      Date,
      Number,
      Array,
      Set,
      Map,
      String,
      Boolean,
      require: (name: string) => {
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === 'react') return react;
        if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
        if (name === './model') return stubs['./model'];
        if (name === './photos') return stubs['./photos'];
        if (name in stubs) return stubs[name as keyof typeof stubs];
        if (name.startsWith('@/components/ui/')) {
          return new Proxy({}, { get: (_, key) => String(key) });
        }
        throw new Error(`Unexpected import ${name}`);
      },
    },
  );

  const props = {
    canManage: overrides.canManage ?? true,
    onChange: () => {
      calls.onChange += 1;
    },
    onPlan: (tailor: string, designKey: string) => {
      calls.plan.push([tailor, designKey]);
    },
  };

  let root: unknown = null;
  const render = () => {
    cursor = 0;
    root = exports.TailorDesignPanel(props);
    return root;
  };
  const flush = async () => {
    for (let index = 0; index < 30; index += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let index = 0; index < 30; index += 1) await Promise.resolve();
  };
  const rerender = () => render();
  const text = () => textOf(root);
  const nodes = () => elements(root);
  const find = (predicate: (element: Element) => boolean) => nodes().find(predicate);

  return { render, rerender, flush, text, nodes, find, calls };
}

const click = (element: Element | undefined) => {
  assert.ok(element, 'expected element');
  const handler = element.props.onClick as ((event: { stopPropagation: () => void }) => void) | undefined;
  assert.ok(handler, 'expected onClick');
  handler({ stopPropagation() {} });
};

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

async function settle(h: ReturnType<typeof harness>) {
  await h.flush();
  h.rerender();
}

const change = (element: Element | undefined, value: string) => {
  assert.ok(element, 'expected input');
  const handler = element.props.onChange as ((event: { target: { value: string } }) => void) | undefined;
  assert.ok(handler, 'expected onChange');
  handler({ target: { value } });
};

function baseRecords(): TailorDesignRecord[] {
  return [
    record(),
    record({
      id: uuid(11),
      tailorId: 2,
      tailor: 'Rina',
      designKey: 'd2',
      product: 'Lily Dress',
      brand: 'Jojocara',
      version: 1,
      testDate: '2026-12-21',
      status: 'approved',
      feedback: 'Lipatan konsisten.',
      reviewer: 'Nadia',
      reviewedAt: '2026-12-21T10:00:00Z',
    }),
    record({
      id: uuid(12),
      tailorId: 1,
      designKey: 'd3',
      product: 'Sora Skirt',
      brand: 'Livou',
      version: undefined,
      testDate: '2026-12-19',
      status: 'rejected',
      feedback: 'Jarak jahitan kerah belum rata.',
      reviewer: 'Nadia',
      reviewedAt: '2026-12-19T09:00:00Z',
    }),
    record({
      id: uuid(13),
      tailorId: 1,
      designKey: 'd4',
      product: 'Elodie Coat',
      brand: 'Livou',
      version: undefined,
      testDate: '2026-12-15',
      status: 'rejected',
      feedback: '',
      reviewer: null,
      reviewedAt: null,
    }),
  ];
}

test('list shows latest first, status counts, versions and photo fallback', async () => {
  const h = harness({ bundleQueue: [bundle(baseRecords())] });
  h.render();
  await h.flush();
  h.rerender();
  await settle(h);
  const text = h.text();

  assert.match(text, /Semua\s+4/);
  assert.match(text, /Menunggu ACC\s+1/);
  assert.match(text, /Lolos\s+1/);
  assert.match(text, /Tidak lolos\s+2/);
  assert.ok(text.indexOf('Mii Pants') < text.indexOf('Lily Dress'));
  assert.ok(text.indexOf('Lily Dress') < text.indexOf('Sora Skirt'));
  assert.ok(text.indexOf('Sora Skirt') < text.indexOf('Elodie Coat'));
  assert.match(text, /Mii Pants\s+Cassca\s+· V2/);
  assert.match(text, /Lily Dress\s+Jojocara\s+· V1/);
  assert.match(text, /Detail tes jahit/);
  assert.match(text, /23 Des 2026/);
  assert.match(text, /3\s+pcs/);
  assert.match(text, /Periksa lipatan bawah/);
  assert.match(text, /Evaluasi supervisor/);
  assert.match(text, /✓ Lolos/);

  const image = h.find(
    (element) => element.type === 'img' && element.props.alt === 'Mii Pants',
  );
  assert.equal(image?.props.src, `https://media.example/${photoPath}`);
  const fallback = h.find(
    (element) => element.type === 'span' && element.props.role === 'img' && element.props['aria-label'] === 'Elodie Coat',
  );
  assert.ok(fallback);
  assert.match(textOf(fallback), /EC/);
  assert.deepEqual(h.calls.photos, [uuid(10)]);
  const photoButtons = h.nodes().filter(
    (element) => element.type === 'button' && String(element.props['aria-label'] ?? '').startsWith('Foto '),
  );
  assert.equal(photoButtons.length, 2);
});

test('status tabs, search and tailor filter narrow the list without losing counts', async () => {
  const h = harness({ bundleQueue: [bundle(baseRecords())] });
  h.render();
  await h.flush();
  h.rerender();

  const tabs = h.find((element) => element.type === 'Tabs');
  (tabs?.props.onValueChange as (value: string) => void)('approved');
  h.rerender();
  let text = h.text();
  assert.ok(!text.includes('Mii Pants'));
  assert.ok(!text.includes('Elodie Coat'));
  assert.match(text, /Lily Dress/);
  assert.match(text, /Semua\s+4/);

  const search = h.find((element) => element.type === 'Input' && element.props.type === 'search');
  change(search, 'rina');
  h.rerender();
  text = h.text();
  assert.match(text, /Semua\s+1/);
  assert.match(text, /Lily Dress/);

  change(search, 'zzz');
  h.rerender();
  text = h.text();
  assert.match(text, /Tidak ada hasil/);
  assert.match(text, /Semua\s+0/);
  assert.ok(!text.includes('Detail tes jahit'));
});

test('review approves a pending test, reloads, calls onChange and plans the design', async () => {
  const approved = record({
    status: 'approved',
    feedback: 'Rapi',
    reviewer: 'Nadia',
    reviewedAt: '2026-12-23T11:00:00Z',
  });
  const h = harness({ bundleQueue: [bundle(baseRecords()), bundle([approved, ...baseRecords().slice(1)])] });
  h.render();
  await h.flush();
  h.rerender();

  const textarea = h.find((element) => element.type === 'Textarea' && element.props.id === 'td-feedback');
  change(textarea, '  Rapi  ');
  h.rerender();
  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === '✓ Lolos'));
  await h.flush();
  h.rerender();

  assert.deepEqual(plain(h.calls.review), [{ id: uuid(10), status: 'approved', feedback: 'Rapi' }]);
  assert.equal(h.calls.onChange, 1);
  assert.equal(h.calls.list, 2);
  assert.match(h.text(), /Rapi/);
  assert.match(h.text(), /Nadia/);
  const plan = h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Buat planning');
  click(plan);
  assert.deepEqual(h.calls.plan, [['Asni', 'd1']]);
});

test('review rejects a pending test and offers retest only for the latest test', async () => {
  const rejected = record({
    status: 'rejected',
    feedback: 'Belum rapi',
    reviewer: 'Nadia',
    reviewedAt: '2026-12-23T11:00:00Z',
  });
  const newer = record({
    id: uuid(14),
    designKey: 'd3',
    product: 'Sora Skirt',
    brand: 'Livou',
    version: undefined,
    testDate: '2026-12-22',
    status: 'pending',
  });
  const records = [...baseRecords(), newer];
  const h = harness({ bundleQueue: [bundle(records), bundle([rejected, ...records.slice(1)])] });
  h.render();
  await h.flush();
  h.rerender();

  const textarea = h.find((element) => element.type === 'Textarea' && element.props.id === 'td-feedback');
  change(textarea, 'Belum rapi');
  h.rerender();
  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Tidak lolos'));
  await h.flush();
  h.rerender();

  assert.deepEqual(plain(h.calls.review), [{ id: uuid(10), status: 'rejected', feedback: 'Belum rapi' }]);
  assert.match(h.text(), /Daftarkan tes ulang/);
  const retest = h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Daftarkan tes ulang');
  click(retest);
  h.rerender();
  assert.match(h.text(), /Tes ulang · Mii Pants/);

  // Select the older rejected Sora Skirt test: a newer pending test exists for the same pair.
  const older = h.find(
    (element) =>
      element.props.role === 'button' &&
      textOf(element).includes('Sora Skirt') &&
      textOf(element).includes('19 Des 2026'),
  );
  click(older);
  h.rerender();
  assert.match(h.text(), /Sudah ada tes lebih baru/);
  assert.ok(
    !h.nodes().some((element) => element.type === 'Button' && textOf(element).trim() === 'Daftarkan tes ulang'),
  );
});

test('register validates, uploads local photos, submits the draft and resets the list', async () => {
  const records = baseRecords();
  const created = record({
    id: newId,
    designKey: 'd3',
    product: 'Sora Skirt',
    brand: 'Livou',
    version: undefined,
    testDate: model.todayIso(),
    note: 'Catatan',
  });
  const h = harness({ bundleQueue: [bundle(records), bundle([created, ...records])] });
  h.render();
  await h.flush();
  h.rerender();

  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Register Design'));
  h.rerender();
  assert.match(h.text(), /Register Design/);
  assert.match(h.text(), /Pilih desain/);

  const form = () => h.find((element) => element.type === 'form');
  const submit = (event: unknown) => {
    const handler = form()?.props.onSubmit as ((value: unknown) => void) | undefined;
    assert.ok(handler);
    handler(event);
  };

  submit({ preventDefault() {} });
  await h.flush();
  h.rerender();
  assert.match(h.text(), /Pilih desain yang belum lolos/);
  assert.equal(h.calls.submit.length, 0);

  const choices = h.nodes().filter(
    (element) => element.type === 'button' && element.props['aria-pressed'] !== undefined,
  );
  const mii = choices.find((element) => textOf(element).includes('Mii Pants'));
  const sora = choices.find((element) => textOf(element).includes('Sora Skirt'));
  assert.equal(mii?.props.disabled, true);
  assert.equal(sora?.props.disabled, false);
  click(sora);
  h.rerender();

  submit({ preventDefault() {} });
  await h.flush();
  h.rerender();
  assert.match(h.text(), /Pilih minimal satu foto hasil tes/);
  assert.match(h.text(), /Min\. 1 · Maks\. 6/);

  const files = [
    { name: 'one.jpg', type: 'image/jpeg', size: 1000, lastModified: 1 } as File,
    { name: 'two.jpg', type: 'image/jpeg', size: 2000, lastModified: 2 } as File,
  ];
  const upload = h.find((element) => element.type === 'FileButton');
  assert.ok(upload);
  assert.equal(upload.props.multiple, true);
  (upload.props.onPick as (picked: File[]) => void)(files);
  await h.flush();
  h.rerender();
  assert.equal(
    h.nodes().filter((element) => element.type === 'button' && String(element.props['aria-label'] ?? '').startsWith('Hapus foto')).length,
    2,
  );
  const removeButtons = h.nodes().filter((element) => element.type === 'button' && String(element.props['aria-label'] ?? '').startsWith('Hapus foto'));
  click(removeButtons[1]);
  h.rerender();

  const note = h.find((element) => element.type === 'Textarea' && element.props.id === 'td-note');
  change(note, ' Catatan ');
  h.rerender();
  submit({ preventDefault() {} });
  await h.flush();
  h.rerender();

  assert.deepEqual(plain(h.calls.submit), [
    {
      id: uuid(99),
      tailorId: 1,
      designKey: 'd3',
      testDate: model.todayIso(),
      qty: 3,
      note: 'Catatan',
      photos: [
        `data:image/jpeg;base64,${'C'.repeat(16)}0`,
      ],
    },
  ]);
  assert.equal(h.calls.onChange, 1);
  assert.deepEqual(h.calls.notices, ['Tes terdaftar, menunggu ACC.']);
  assert.match(h.text(), /Sora Skirt/);
});

test('register tailor change clears the chosen design and disables approved pairs', async () => {
  const records = baseRecords();
  const h = harness({ bundleQueue: [bundle(records)] });
  h.render();
  await h.flush();
  h.rerender();
  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Register Design'));
  h.rerender();

  const sora = h.nodes().find(
    (element) => element.type === 'button' && element.props['aria-pressed'] !== undefined && textOf(element).includes('Sora Skirt'),
  );
  click(sora);
  h.rerender();
  assert.equal(
    h.nodes().find(
      (element) => element.type === 'button' && element.props['aria-pressed'] !== undefined && textOf(element).includes('Sora Skirt'),
    )?.props['aria-pressed'],
    true,
  );

  const selects = h.nodes().filter((element) => element.type === 'Select');
  const registerSelect = selects.find((element) => element.props.value === '1');
  (registerSelect?.props.onValueChange as (value: string) => void)('2');
  h.rerender();
  assert.equal(
    h.nodes().find(
      (element) => element.type === 'button' && element.props['aria-pressed'] !== undefined && textOf(element).includes('Sora Skirt'),
    )?.props['aria-pressed'],
    false,
  );
  const lily = h.nodes().find(
    (element) => element.type === 'button' && element.props['aria-pressed'] !== undefined && textOf(element).includes('Lily Dress'),
  );
  assert.equal(lily?.props.disabled, true);
});

test('read-only access hides register, review, retest and planning actions', async () => {
  const records = baseRecords();
  const pending = harness({ bundleQueue: [bundle(records)], canManage: false });
  pending.render();
  await pending.flush();
  pending.rerender();
  assert.ok(!pending.text().includes('Register Design'));
  assert.ok(!pending.text().includes('Evaluasi supervisor'));
  assert.match(pending.text(), /Menunggu evaluasi supervisor/);

  const approved = harness({
    bundleQueue: [bundle([records[1]])],
    canManage: false,
  });
  approved.render();
  await approved.flush();
  approved.rerender();
  assert.ok(!approved.text().includes('Buat planning'));
  assert.ok(!approved.text().includes('Daftarkan tes ulang'));

  const reviewerOnly = harness({ bundleQueue: [bundle(records, { canReview: false })] });
  reviewerOnly.render();
  await reviewerOnly.flush();
  reviewerOnly.rerender();
  assert.ok(!reviewerOnly.text().includes('Evaluasi supervisor'));
  assert.match(reviewerOnly.text(), /Register Design/);
});

test('profile dialog shows history counts, selects a test and opens register for that tailor', async () => {
  const h = harness({ bundleQueue: [bundle(baseRecords())] });
  h.render();
  await h.flush();
  h.rerender();
  await settle(h);

  click(h.find((element) => element.type === 'button' && textOf(element).trim() === 'Asni'));
  h.rerender();
  assert.match(h.text(), /Asni · Riwayat tes/);
  assert.match(h.text(), /1 Lolos/);
  assert.match(h.text(), /1 Menunggu ACC/);
  assert.match(h.text(), /2 Tidak lolos/);

  const registerButtons = h.nodes().filter(
    (element) => element.type === 'Button' && textOf(element).trim() === 'Register Design',
  );
  click(registerButtons.at(-1));
  h.rerender();
  assert.match(h.text(), /Register Design/);
  const registerSelect = h
    .nodes()
    .filter((element) => element.type === 'Select')
    .find((element) => element.props.value === '1');
  assert.ok(registerSelect);
});

test('profile gallery selection closes the dialog and selects the test', async () => {
  const h = harness({ bundleQueue: [bundle(baseRecords())] });
  h.render();
  await h.flush();
  h.rerender();
  await settle(h);
  click(h.find((element) => element.type === 'button' && textOf(element).trim() === 'Asni'));
  h.rerender();

  const gallery = h.nodes().find(
    (element) => element.type === 'button' && textOf(element).includes('Elodie Coat'),
  );
  click(gallery);
  h.rerender();
  assert.ok(!h.text().includes('Riwayat tes'));
  assert.match(h.text(), /Elodie Coat/);
  assert.match(h.text(), /15 Des 2026/);
});

test('photo zoom dialog cycles through the loaded proofs', async () => {
  const h = harness({ bundleQueue: [bundle(baseRecords())] });
  h.render();
  await h.flush();
  h.rerender();
  await settle(h);

  click(h.find((element) => element.type === 'button' && element.props['aria-label'] === 'Foto 1'));
  h.rerender();
  assert.match(h.text(), /Bukti 1 \/ 2/);
  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === 'Berikutnya ›'));
  h.rerender();
  assert.match(h.text(), /Bukti 2 \/ 2/);
  click(h.find((element) => element.type === 'Button' && textOf(element).trim() === '‹ Sebelumnya'));
  h.rerender();
  assert.match(h.text(), /Bukti 1 \/ 2/);
});

test('tombol Register Design memakai ikon Plus dan form register konsisten ber-gap', () => {
  const source = readFileSync(new URL('../src/components/TailorDesign/TailorDesignPanel.tsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ Plus \} from 'lucide-react';/);
  assert.doesNotMatch(source, /＋ Register Design/);
  assert.equal((source.match(/<Plus \/> Register Design/g) ?? []).length, 2);
  assert.match(source, /grid min-h-0 flex-1 grid-cols-1 gap-3/);
  assert.match(source, /<div className="space-y-1\.5">\s*<Label htmlFor="td-tailor">Penjahit<\/Label>/);
  assert.match(source, /<div className="space-y-1\.5">\s*<Label htmlFor="td-note">Catatan tes<\/Label>/);
});
