import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import { formatMonthYearFromYm } from '../src/lib/monthYear.ts';

interface Element { type: unknown; props: Record<string, unknown> }
interface AuditRowFixture {
  id: string; at: string; actor: string; role: string; action: string; entity: string; ref: string;
  before: Record<string, unknown>; after: Record<string, unknown>;
}
interface PeriodFixture { month: string; closed: boolean; reason: string; actor: string; at: string }

const rows: AuditRowFixture[] = [
  {
    id: 'a2', at: '2026-12-21T09:30:00.000Z', actor: 'Sari', role: 'owner', action: 'UPDATE',
    entity: 'production_order', ref: 'PO-002',
    before: { status: 'DRAFT', qty: 10, note: 'lama' },
    after: { status: 'CLOSED', qty: 10, note: 'baru' },
  },
  {
    id: 'a1', at: '2026-12-20T08:00:00.000Z', actor: 'Budi', role: 'finance', action: 'CREATE',
    entity: 'invoice', ref: 'INV-001',
    before: {},
    after: { amount: 50000, status: 'OPEN' },
  },
];

const periods: PeriodFixture[] = [
  { month: '2026-11', closed: false, reason: '', actor: '', at: '' },
  { month: '2026-10', closed: true, reason: 'Audit tutup buku', actor: 'Sari', at: '2026-10-31T10:00:00.000Z' },
];

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join('');
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  const element = value as Element;
  if (typeof element.type === 'function') return text(element.type(element.props));
  return element.props ? text(element.props.children) : '';
}

function nodes(value: unknown, out: Element[] = []): Element[] {
  if (Array.isArray(value)) {
    for (const item of value) nodes(item, out);
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  const element = value as Element;
  if (typeof element.type === 'function') return nodes(element.type(element.props), out);
  out.push(element);
  if (element.props?.children !== undefined) nodes(element.props.children, out);
  return out;
}

function byType(tree: unknown, type: string): Element[] {
  return nodes(tree).filter(node => node.type === type);
}

function byId(tree: unknown, type: string, id: string): Element {
  const node = byType(tree, type).find(item => item.props.id === id);
  assert.ok(node, `missing ${type}#${id}`);
  return node;
}

function button(tree: unknown, label: string): Element {
  const node = byType(tree, 'Button').find(item => text(item).includes(label));
  assert.ok(node, `missing button ${label}`);
  return node;
}

function click(node: Element) {
  assert.equal(typeof node.props.onClick, 'function', 'clickable node has onClick');
  (node.props.onClick as (event?: unknown) => void)({ preventDefault() {} });
}

function select(tree: unknown, label: string): Element {
  const node = byType(tree, 'AppSelect').find(item => item.props.placeholder === label);
  assert.ok(node, `missing select ${label}`);
  return node;
}

function typeInto(node: Element, value: string) {
  (node.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
}

function auditPayload(input: unknown) {
  return JSON.parse(JSON.stringify(input));
}

function tableRows(tree: unknown): string[] {
  const table = byType(tree, 'DataTable')[0];
  assert.ok(table, 'DataTable rendered');
  const columns = table.props.columns as { label: string; render: (row: Record<string, unknown>) => unknown }[];
  return (table.props.data as Record<string, unknown>[]).map(row => columns.map(column => text(column.render(row))).join(' | '));
}

function cellButton(tree: unknown, label: string, rowId: string): Element {
  const table = byType(tree, 'DataTable')[0];
  const columns = table.props.columns as { label: string; render: (row: Record<string, unknown>) => unknown }[];
  const column = columns.find(item => item.label === label);
  if (!column) throw new Error(`missing column ${label}`);
  const row = (table.props.data as Record<string, unknown>[]).find(item => item.id === rowId);
  if (!row) throw new Error(`missing row ${rowId}`);
  const cell = column.render(row);
  const buttonNode = nodes(cell).find(node => node.type === 'Button' && String(node.props['aria-label']).startsWith('Lihat detail'));
  if (!buttonNode) throw new Error(`missing detail button in ${rowId}`);
  return buttonNode;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function createHarness(options: {
  owner?: boolean;
  auditResult?: { total: number; rows: AuditRowFixture[] };
  auditHandler?: (input: Record<string, unknown>) => Promise<{ total: number; rows: AuditRowFixture[] }>;
  auditError?: string;
  periodError?: string;
  changeError?: string;
} = {}) {
  const owner = options.owner ?? true;
  const auditCalls: Record<string, unknown>[] = [];
  const periodCalls: unknown[] = [];
  const changeCalls: { month: string; closed: boolean; reason: string }[] = [];
  let periodRows = periods.map(period => ({ ...period }));

  const service = {
    readAudit: async (input: Record<string, unknown>) => {
      auditCalls.push(auditPayload(input));
      if (options.auditHandler) return options.auditHandler(input);
      if (options.auditError) throw new Error(options.auditError);
      return options.auditResult ?? { total: rows.length, rows: rows.map(row => ({ ...row })) };
    },
    readPeriods: async () => {
      periodCalls.push(true);
      if (options.periodError) throw new Error(options.periodError);
      return periodRows.map(period => ({ ...period }));
    },
    changePeriod: async (month: string, closed: boolean, reason: string) => {
      changeCalls.push({ month, closed, reason });
      if (options.changeError) throw new Error(options.changeError);
      periodRows = periodRows.map(period => period.month === month
        ? { ...period, closed, reason, actor: 'owner', at: '2026-12-21T10:00:00.000Z' }
        : period);
    },
  };

  const slots: { value?: unknown; deps?: unknown[]; cleanup?: (() => void) | null }[] = [];
  let cursor = 0;
  let dirty = false;
  let pending: { index: number; effect: () => void | (() => void); deps?: unknown[] }[] = [];
  let tree: Element = { type: 'div', props: {} };

  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { value: initial };
      const slot = slots[index];
      return [slot.value, (next: unknown) => {
        slot.value = typeof next === 'function' ? (next as (previous: unknown) => unknown)(slot.value) : next;
        dirty = true;
      }];
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      pending.push({ index: cursor++, effect, deps });
    },
  };

  const passthrough = (name: string) => ({ [name]: name });
  const notices: string[] = [];
  const imports: Record<string, unknown> = {
    react,
    'react/jsx-runtime': jsxRuntime,
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    '@/services/control': service,
    '@/lib/monthYear': { formatMonthYearFromYm },
    '@/lib/notify': { notify: { success: (message: string) => { notices.push(message); } } },
    '@/components/MonthField': passthrough('MonthField'),
    '@/lib/pagination': { LOG_PAGE_SIZES: [10, 25, 50, 100] },
    '@/components/AppDatePicker': passthrough('AppDatePicker'),
    '@/components/AppSelect': passthrough('AppSelect'),
    '@/components/Production/PillTabs': passthrough('PillTabs'),
    '@/components/Table/DataTable': passthrough('DataTable'),
    '@/components/Table/PageFooter': passthrough('PageFooter'),
    '@/components/ui/button': passthrough('Button'),
    '@/components/ui/input': passthrough('Input'),
    '@/components/ui/alert-dialog': {
      AlertDialog: ({ open, children }: { open?: boolean; children?: unknown }) =>
        open ? { type: 'AlertDialog', props: { open, children } } : null,
      AlertDialogContent: 'AlertDialogContent',
      AlertDialogHeader: 'AlertDialogHeader',
      AlertDialogFooter: 'AlertDialogFooter',
      AlertDialogTitle: 'AlertDialogTitle',
      AlertDialogDescription: 'AlertDialogDescription',
      AlertDialogCancel: 'AlertDialogCancel',
      AlertDialogAction: 'AlertDialogAction',
    },
  };

  const exports: Record<string, (props: { owner: boolean }) => Element> = {};
  const source = readFileSync(new URL('../src/components/Control/AuditPanel.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  new Function('exports', 'require', code)(exports, (name: string) => {
    if (name in imports) return imports[name];
    throw new Error(`unexpected import ${name}`);
  });

  const render = () => {
    let guard = 0;
    do {
      dirty = false;
      cursor = 0;
      pending = [];
      tree = exports.AuditPanel({ owner });
      for (const item of pending) {
        const slot = slots[item.index] ?? (slots[item.index] = {});
        const same = slot.deps && item.deps && slot.deps.length === item.deps.length
          && slot.deps.every((dep, index) => Object.is(dep, item.deps![index]));
        if (same) continue;
        if (slot.cleanup) slot.cleanup();
        slot.deps = item.deps;
        slot.cleanup = item.effect() ?? null;
      }
      if (++guard > 20) throw new Error('render loop');
    } while (dirty);
    return tree;
  };

  return { render, auditCalls, periodCalls, changeCalls, notices };
}

test('activity log loads newest page one and sends date, user, action, search and pagination to the server', async () => {
  const h = createHarness({ auditResult: { total: 42, rows } });
  let tree = h.render();
  await tick();
  tree = h.render();

  assert.deepEqual(h.auditCalls[0], { from: '', to: '', query: '', action: '', page: 1, size: 10 });
  assert.deepEqual(tableRows(tree).map(row => row.split(' | ')[1]), ['Sari', 'Budi'], 'server newest-first order is kept');
  const footer = byType(tree, 'PageFooter')[0];
  assert.equal(footer.props.total, 42);
  assert.equal(footer.props.page, 1);

  (byId(tree, 'AppDatePicker', 'audit-from').props.onChange as (value: string) => void)('2026-12-01');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.from, '2026-12-01');
  await tick();
  (byId(tree, 'AppDatePicker', 'audit-to').props.onChange as (value: string) => void)('2026-12-21');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.to, '2026-12-21');
  await tick();
  typeInto(byId(tree, 'Input', 'audit-query'), '  Sari  ');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.query, 'Sari');
  assert.equal(h.auditCalls.at(-1)?.page, 1);
  await tick();
  (select(tree, 'Semua aksi').props.onValueChange as (value: string) => void)('UPDATE');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.action, 'UPDATE');
  assert.equal(h.auditCalls.at(-1)?.page, 1);
  await tick();
  tree = h.render();

  (byType(tree, 'PageFooter')[0].props.onPageChange as (page: number) => void)(3);
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.page, 3);
  assert.equal(h.auditCalls.at(-1)?.size, 10);
  await tick();
  tree = h.render();
  (byType(tree, 'PageFooter')[0].props.onPageSizeChange as (size: number) => void)(25);
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.size, 25);
  assert.equal(h.auditCalls.at(-1)?.page, 1);
  await tick();

  click(button(tree, 'Muat ulang'));
  h.render();
  assert.equal(h.auditCalls.at(-1)?.page, 1);
  assert.equal(h.auditCalls.at(-1)?.size, 25);
});

test('activity log search stays visible, keeps rows/pagination, ignores stale responses and restores on clear', async () => {
  type Pending = { resolve: (value: { total: number; rows: AuditRowFixture[] }) => void };
  const pending: Pending[] = [];
  const h = createHarness({
    auditHandler: () => new Promise(resolve => { pending.push({ resolve }); }),
  });
  let tree = h.render();
  assert.equal(pending.length, 1, 'initial read is issued');
  pending.shift()!.resolve({ total: 2, rows });
  await tick();
  tree = h.render();
  assert.equal(tableRows(tree).length, 2);
  assert.equal(text(tree).includes('Memuat'), false);

  const search = byId(tree, 'Input', 'audit-query');
  typeInto(search, 'Sari');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.query, 'Sari');
  assert.equal(byId(tree, 'Input', 'audit-query').props.id, 'audit-query', 'search input stays mounted (focus kept)');
  assert.equal(tableRows(tree).length, 2, 'previous rows remain while search request is pending');
  assert.equal(text(tree).includes('Memuat'), false, 'no loading text while searching');
  assert.ok(byType(tree, 'Loader2').length >= 1, 'subtle pending icon is shown');
  assert.equal(byType(tree, 'PageFooter')[0].props.total, 2, 'pagination total is preserved while pending');

  typeInto(search, 'Budi');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.query, 'Budi');
  const stale = pending.shift()!;
  const latest = pending.shift()!;
  stale.resolve({ total: 1, rows: [rows[0]] });
  await tick();
  tree = h.render();
  assert.equal(tableRows(tree).length, 2, 'stale response is ignored');
  latest.resolve({ total: 1, rows: [rows[1]] });
  await tick();
  tree = h.render();
  assert.deepEqual(tableRows(tree).map(row => row.split(' | ')[1]), ['Budi']);

  typeInto(byId(tree, 'Input', 'audit-query'), '');
  tree = h.render();
  assert.equal(h.auditCalls.at(-1)?.query, '');
  assert.equal(tableRows(tree).length, 1, 'clearing keeps previous result visible while pending');
  assert.equal(text(tree).includes('Memuat'), false, 'no loading text while clearing');
  pending.shift()!.resolve({ total: 2, rows });
  await tick();
  tree = h.render();
  assert.deepEqual(tableRows(tree).map(row => row.split(' | ')[1]), ['Sari', 'Budi'], 'clearing restores all rows');
});

test('audit detail shows only changed before/after fields and treats create as all-after', async () => {
  const h = createHarness({ auditResult: { total: 2, rows } });
  let tree = h.render();
  await tick();
  tree = h.render();

  click(cellButton(tree, 'Detail', 'a2'));
  tree = h.render();
  let changeRows = nodes(tree).filter(node => node.type === 'tr').slice(1);
  assert.equal(changeRows.length, 2, 'unchanged qty is omitted');
  const updateText = changeRows.map(text).join(' | ');
  assert.match(updateText, /status/);
  assert.match(updateText, /DRAFT/);
  assert.match(updateText, /CLOSED/);
  assert.match(updateText, /note/);
  assert.match(updateText, /lama/);
  assert.match(updateText, /baru/);
  assert.doesNotMatch(updateText, /qty/);

  click(button(tree, 'Tutup detail'));
  tree = h.render();
  assert.equal(nodes(tree).some(node => node.type === 'tr'), false, 'detail closes');

  click(cellButton(tree, 'Detail', 'a1'));
  tree = h.render();
  changeRows = nodes(tree).filter(node => node.type === 'tr').slice(1);
  assert.equal(changeRows.length, 2);
  const createText = changeRows.map(text).join(' | ');
  assert.match(createText, /amount/);
  assert.match(createText, /50000/);
  assert.match(createText, /—/, 'empty before value is shown as a dash');
});

test('non-owner only gets the activity log tab and never reads periods', async () => {
  const h = createHarness({ owner: false });
  const tree = h.render();
  const tabs = byType(tree, 'PillTabs')[0];
  assert.deepEqual((tabs.props.items as { id: string }[]).map(item => item.id), ['log']);
  assert.equal(text(tree).includes('Kunci Transaksi'), false);
  await tick();
  h.render();
  assert.equal(h.periodCalls.length, 0);
});

test('owner closes and reopens a month only after reason and explicit confirmation, then reloads periods', async () => {
  const h = createHarness();
  let tree = h.render();
  await tick();
  tree = h.render();

  const tabs = byType(tree, 'PillTabs')[0];
  assert.deepEqual((tabs.props.items as { id: string }[]).map(item => item.id), ['log', 'lock']);
  (tabs.props.onChange as (id: string) => void)('lock');
  tree = h.render();
  assert.equal(h.periodCalls.length, 1);
  await tick();
  tree = h.render();

  assert.deepEqual(tableRows(tree).map(row => row.split(' | ')[0]), ['November 2026', 'Oktober 2026']);
  assert.match(tableRows(tree)[1], /Tertutup/);
  assert.match(tableRows(tree)[1], /Audit tutup buku/);

  click(button(tree, 'Tutup Periode'));
  tree = h.render();
  assert.match(text(tree), /Pilih bulan periode/);
  assert.equal(h.changeCalls.length, 0);

  (byId(tree, 'MonthField', 'control-lock-month').props.onChange as (value: string) => void)('2026-11');
  tree = h.render();
  assert.match(text(tree), /November 2026 sedang terbuka\./);
  assert.match(button(tree, 'Tutup Periode') ? text(button(tree, 'Tutup Periode')) : '', /Tutup Periode/);

  click(button(tree, 'Tutup Periode'));
  tree = h.render();
  assert.match(text(tree), /Alasan wajib diisi\./);
  assert.equal(byType(tree, 'AlertDialogAction').length, 0);
  assert.equal(h.changeCalls.length, 0);

  typeInto(byId(tree, 'Input', 'control-lock-reason'), '  Tutup buku  ');
  tree = h.render();
  click(button(tree, 'Tutup Periode'));
  tree = h.render();
  assert.equal(h.changeCalls.length, 0, 'confirmation is required before writing');
  assert.match(text(tree), /Tutup periode November 2026\?/);
  const confirm = byType(tree, 'AlertDialogAction')[0];
  assert.ok(confirm);
  click(confirm);
  await tick();
  tree = h.render();
  assert.deepEqual(h.changeCalls[0], { month: '2026-11', closed: true, reason: 'Tutup buku' });
  assert.equal(h.periodCalls.length, 2, 'period list reloads after change');
  await tick();
  tree = h.render();

  assert.deepEqual(h.notices, ['Periode November 2026 ditutup.']);
  assert.equal(byId(tree, 'Input', 'control-lock-reason').props.value, '');
  assert.equal(byType(tree, 'AlertDialogAction').length, 0);
  assert.match(tableRows(tree)[0], /Tertutup/);
  assert.match(tableRows(tree)[0], /Tutup buku/);
  assert.ok(byType(tree, 'Button').some(node => text(node).includes('Buka Periode')), 'closed month switches to reopen');

  typeInto(byId(tree, 'Input', 'control-lock-reason'), 'Koreksi bulan');
  tree = h.render();
  click(button(tree, 'Buka Periode'));
  tree = h.render();
  assert.match(text(tree), /Buka kembali periode November 2026\?/);
  click(byType(tree, 'AlertDialogAction')[0]);
  await tick();
  tree = h.render();
  assert.deepEqual(h.changeCalls[1], { month: '2026-11', closed: false, reason: 'Koreksi bulan' });
  assert.equal(h.periodCalls.length, 3);
  await tick();
  tree = h.render();
  assert.match(tableRows(tree)[0], /Terbuka/);
  assert.equal(h.notices.at(-1), 'Periode November 2026 dibuka kembali.');
});

test('failed reads are visible and can be retried; failed period change reports the error', async () => {
  const readFail = createHarness({ auditError: 'Akses ditolak' });
  let tree = readFail.render();
  await tick();
  tree = readFail.render();
  assert.match(text(tree), /Akses ditolak/);
  click(button(tree, 'Muat ulang'));
  readFail.render();
  assert.equal(readFail.auditCalls.length, 2);

  const lockFail = createHarness({ periodError: 'Periode tidak tersedia' });
  tree = lockFail.render();
  await tick();
  tree = lockFail.render();
  (byType(tree, 'PillTabs')[0].props.onChange as (id: string) => void)('lock');
  tree = lockFail.render();
  await tick();
  tree = lockFail.render();
  assert.match(text(tree), /Periode tidak tersedia/);

  const changeFail = createHarness({ changeError: 'Periode terkunci sistem' });
  tree = changeFail.render();
  await tick();
  tree = changeFail.render();
  (byType(tree, 'PillTabs')[0].props.onChange as (id: string) => void)('lock');
  tree = changeFail.render();
  await tick();
  tree = changeFail.render();
  (byId(tree, 'MonthField', 'control-lock-month').props.onChange as (value: string) => void)('2026-11');
  typeInto(byId(tree, 'Input', 'control-lock-reason'), 'Tutup');
  tree = changeFail.render();
  click(button(tree, 'Tutup Periode'));
  tree = changeFail.render();
  click(byType(tree, 'AlertDialogAction')[0]);
  await tick();
  tree = changeFail.render();
  assert.match(text(tree), /Periode terkunci sistem/);
  assert.equal(changeFail.changeCalls.length, 1);
  assert.equal(byType(tree, 'AlertDialogAction').length, 0, 'dialog closes so the error can be read');
  assert.ok(byType(tree, 'Button').some(node => text(node).includes('Tutup Periode')), 'can retry after failure');
});

test('AuditPanel uses the Production List grid template and scoped control service', () => {
  const source = readFileSync(new URL('../src/components/Control/AuditPanel.tsx', import.meta.url), 'utf8');
  assert.match(source, /from '@\/services\/control'/);
  assert.doesNotMatch(source, /@supabase/);
  assert.match(source, /GRID_BODY = 'text-\[12px\] font-normal text-neutral-950 dark:text-foreground'/);
  assert.match(source, /GRID_SURFACE = 'rounded-lg border-0 bg-white dark:bg-card shadow-none'/);
  assert.match(source, /GRID_HEADER = '\[&>th\]:font-medium \[&>th\]:text-neutral-950 dark:\[&>th\]:text-foreground'/);
  assert.match(source, /variant="plain"\s+fillTemplate\s+fillHeight\s+rowHeight="relaxed"/);
  assert.match(source, /<PageFooter/);
});
