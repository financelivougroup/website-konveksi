import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

type Row = {
  id: string;
  kind: string;
  ref: string;
  stage: string;
  at: string;
  actor: string;
  reason: string;
  proposal: string;
  canDecide: boolean;
};

const SOURCE = readFileSync(new URL('../src/components/Control/ApprovalPanel.tsx', import.meta.url), 'utf8');
const CODE = ts.transpileModule(SOURCE, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

interface ElementProps {
  children?: ReactNode;
  id?: string;
  disabled?: boolean;
  value?: string;
  'data-row'?: string;
  'data-expanded'?: string;
  'data-column'?: string;
  'data-cell'?: string;
  onChange?: (event: { target: { value: string } }) => void;
  onClick?: () => void;
  onValueChange?: (value: string) => void;
  [key: string]: unknown;
}
type Element = ReactElement<ElementProps>;

interface DataTableProps {
  columns: Array<{ key: string; label: string; render: (record: Record<string, unknown>) => ReactNode }>;
  data: Array<Record<string, unknown>>;
  isRowExpanded?: (record: Record<string, unknown>) => boolean;
  expandedRow?: (record: Record<string, unknown>) => ReactNode;
}

function collect(value: ReactNode, out: Element[] = []): Element[] {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out);
    return out;
  }
  if (!isValidElement(value)) return out;
  const node = value as Element;
  if (typeof node.type === 'function') {
    collect((node.type as (props: Record<string, unknown>) => ReactNode)(node.props), out);
    return out;
  }
  out.push(node);
  collect(node.props.children, out);
  return out;
}

function text(value: unknown): string {
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(text).join('');
  if (isValidElement(value)) {
    const node = value as Element;
    if (typeof node.type === 'function') return text((node.type as (props: Record<string, unknown>) => ReactNode)(node.props));
    return text(node.props.children);
  }
  return '';
}

function byId(tree: ReactNode, id: string) {
  return collect(tree).find(node => node.props.id === id);
}

function button(tree: ReactNode, label: string) {
  return collect(tree).find(node => node.type === 'Button' && text(node).trim() === label);
}

function rowIds(tree: ReactNode): string[] {
  return collect(tree).filter(node => node.props['data-row'] !== undefined).map(node => String(node.props['data-row']));
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const ROWS: Row[] = [
  {
    id: 'a1', kind: 'CORRECTION', ref: 'EXP-001', stage: 'MENUNGGU', at: '2026-12-20T09:00:00+07:00',
    actor: 'Sari', reason: 'Salah input nominal', proposal: 'Koreksi Rp 150.000 menjadi Rp 125.000', canDecide: true,
  },
  {
    id: 'b1', kind: 'EXPENSE', ref: 'EXP-002', stage: 'REVIEW', at: '2026-12-21T08:00:00+07:00',
    actor: 'Budi', reason: 'Pembelian kain', proposal: 'Setujui biaya', canDecide: true,
  },
  {
    id: 'c1', kind: 'VARIANCE', ref: 'VAR-001', stage: 'TERBUKA', at: '2026-12-19T10:00:00+07:00',
    actor: 'Rina', reason: 'Selisih stok gudang', proposal: 'Sesuaikan stok 2 pcs', canDecide: false,
  },
  {
    id: 'd1', kind: 'CANCELLATION', ref: 'INV-009', stage: 'MENUNGGU', at: '2026-12-18T10:00:00+07:00',
    actor: 'Dewi', reason: 'Invoice ganda', proposal: 'Batalkan invoice', canDecide: true,
  },
];

function loadPanel(initialRows: Row[], failReads = 0) {
  let rows = initialRows.map(row => ({ ...row }));
  const readCalls = { count: 0 };
  const requests: Array<Record<string, string>> = [];
  const decisions: Array<Record<string, unknown>> = [];
  const opened: Row[] = [];
  const notices: string[] = [];
  const state: unknown[] = [];
  let cursor = 0;
  const refs: unknown[] = [];
  let refCursor = 0;
  const deps: unknown[][] = [];
  let effectCursor = 0;
  const pendingEffects: Array<() => void> = [];

  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [state[index], (next: unknown) => {
        state[index] = typeof next === 'function' ? (next as (previous: unknown) => unknown)(state[index]) : next;
      }];
    },
    useRef(initial: unknown) {
      const index = refCursor++;
      if (!(index in refs)) refs[index] = { current: initial };
      return refs[index];
    },
    useMemo(factory: () => unknown) { return factory(); },
    useCallback(fn: unknown) { return fn; },
    useEffect(effect: () => void | (() => void), nextDeps?: unknown[]) {
      const index = effectCursor++;
      const previous = deps[index];
      const changed = !previous || !nextDeps || nextDeps.length !== previous.length
        || nextDeps.some((value, position) => !Object.is(value, previous[position]));
      if (changed) {
        deps[index] = nextDeps ?? [];
        pendingEffects.push(effect as () => void);
      }
    },
  };

  function useClientPagination(items: object[]) {
    const [page, setPage] = hooks.useState(1) as [number, (next: unknown) => void];
    const [pageSize, setPageSize] = hooks.useState(10) as [number, (next: unknown) => void];
    const safePage = Math.max(1, page);
    return {
      page: safePage,
      setPage,
      pageSize,
      pageRows: items.slice((safePage - 1) * pageSize, safePage * pageSize),
      onPageSizeChange: (next: number) => { setPageSize(next); setPage(1); },
    };
  }

  // The PO List template's DataTable only needs to expose rows, cells and the
  // expanded detail row for these behavioral tests.
  function DataTable(props: DataTableProps) {
    const { columns, data, isRowExpanded, expandedRow } = props;
    return jsx.jsx('div', {
      'data-testid': 'datatable',
      children: [
        ...columns.map(column => jsx.jsx('span', {
          'data-column': column.key,
          children: column.label,
        }, column.key)),
        ...data.flatMap(record => [
          jsx.jsx('div', {
            'data-row': String(record.id),
            children: columns.map(column => jsx.jsx('div', {
              'data-cell': column.key,
              children: column.render(record),
            }, column.key)),
          }, `row-${String(record.id)}`),
          ...(isRowExpanded?.(record)
            ? [jsx.jsx('div', {
                'data-expanded': String(record.id),
                children: expandedRow?.(record),
              }, `detail-${String(record.id)}`)]
            : []),
        ]),
      ],
    });
  }

  const service = {
    readApprovals: async () => {
      readCalls.count += 1;
      if (readCalls.count <= failReads) throw new Error('Failed to fetch');
      return rows.map(row => ({ ...row }));
    },
    requestControl: async (kind: string, ref: string, reason: string, proposal: string) => {
      requests.push({ kind, ref, reason, proposal });
      rows = [...rows, {
        id: 'new-1', kind, ref, stage: 'MENUNGGU', at: '2026-12-22T10:00:00+07:00',
        actor: 'Anda', reason, proposal, canDecide: false,
      }];
    },
    decideControl: async (id: string, approve: boolean, reason: string) => {
      decisions.push({ id, approve, reason });
    },
  };

  const exports: { ApprovalPanel?: (props: { onOpen: (item: Row) => void }) => ReactNode } = {};
  vm.runInNewContext(CODE, {
    exports,
    console,
    Date,
    Intl,
    require(name: string) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'lucide-react') return new Proxy({}, { get: (_target, key) => String(key) });
      if (name === '@/components/AppSelect') return { AppSelect: 'AppSelect' };
      if (name === '@/components/Layout/PageHeader') return { PageHeader: ({ title, children }: { title: ReactNode; children?: ReactNode }) => [title, children] };
      if (name === '@/components/LoadError') return { LoadError: 'LoadError' };
      if (name === '@/components/Table/TableSkeleton') return { TableSkeleton: 'TableSkeleton' };
      if (name === '@/lib/friendlyError') return { friendlyError: (_error: unknown, fallback: string) => fallback };
      if (name === '@/lib/notify') return { notify: { success: (message: string) => notices.push(message), error: (_error: unknown, message: string) => notices.push(message) } };
      if (name === '@/components/Table/DataTable') return { DataTable };
      if (name === '@/components/Table/PageFooter') return { PageFooter: 'PageFooter' };
      if (name === '@/components/ui/button') return { Button: 'Button' };
      if (name === '@/components/ui/badge') return { Badge: 'Badge' };
      if (name === '@/components/ui/input') return { Input: 'Input' };
      if (name === '@/components/ui/label') return { Label: 'Label' };
      if (name === '@/components/ui/textarea') return { Textarea: 'Textarea' };
      if (name === '@/components/ui/dialog') return {
        Dialog: 'Dialog', DialogContent: 'DialogContent', DialogFooter: 'DialogFooter',
        DialogHeader: 'DialogHeader', DialogTitle: 'DialogTitle',
      };
      if (name === '@/hooks/useClientPagination') return { useClientPagination };
      if (name === '@/lib/tableStyles') return { TABLE_TEMPLATE_WRAPPER: 'flex flex-1 min-h-0 flex-col overflow-hidden' };
      if (name === '@/services/control') return service;
      throw new Error(`Modul tidak di-mock: ${name}`);
    },
  });

  function render() {
    cursor = 0;
    refCursor = 0;
    effectCursor = 0;
    pendingEffects.length = 0;
    const tree = exports.ApprovalPanel!({ onOpen: item => opened.push(item) });
    for (const effect of pendingEffects) effect();
    return tree;
  }

  return { readCalls, requests, decisions, opened, notices, render };
}

test('memuat antrean nyata terbaru lebih dahulu, lalu menyaring dengan pencarian dan kategori', async () => {
  const panel = loadPanel(ROWS);
  panel.render();
  assert.equal(panel.readCalls.count, 1, 'antrean dibaca dari layanan kontrol');
  await flush();
  let tree = panel.render();
  assert.deepEqual(rowIds(tree), ['b1', 'a1', 'c1', 'd1'], 'urut waktu terbaru lebih dahulu');

  const search = byId(tree, 'approval-search')!;
  search.props.onChange!({ target: { value: 'selisih' } });
  tree = panel.render();
  assert.deepEqual(rowIds(tree), ['c1'], 'pencarian menjangkau alasan dan jenis');

  byId(tree, 'approval-search')!.props.onChange!({ target: { value: 'sari' } });
  tree = panel.render();
  assert.deepEqual(rowIds(tree), ['a1'], 'pencarian menjangkau aktor');

  byId(tree, 'approval-search')!.props.onChange!({ target: { value: '  ' } });
  tree = panel.render();
  byId(tree, 'approval-kind-filter')!.props.onValueChange!('CORRECTION');
  tree = panel.render();
  assert.deepEqual(rowIds(tree), ['a1'], 'filter kategori koreksi');

  byId(tree, 'approval-kind-filter')!.props.onValueChange!('EXPENSE');
  tree = panel.render();
  assert.deepEqual(rowIds(tree), ['b1'], 'filter kategori biaya');

  // "Semua jenis" adalah placeholder yang bisa dipilih lagi, bukan kotak kosong.
  const kind = byId(tree, 'approval-kind-filter')!;
  assert.equal(kind.props.placeholder, 'Semua jenis');
  kind.props.onValueChange!('');
  assert.equal(rowIds(panel.render()).length, 4, 'kembali ke semua jenis');
});

test('antrean yang gagal dimuat menawarkan coba lagi, bukan daftar kosong', async () => {
  const panel = loadPanel(ROWS, 1);
  panel.render();
  await flush();
  const failed = collect(panel.render()).find(node => node.type === 'LoadError');
  assert.ok(failed, 'pesan gagal menggantikan tabel');
  assert.deepEqual(rowIds(panel.render()), []);
  (failed!.props.onRetry as () => void)();
  await flush();
  assert.equal(rowIds(panel.render()).length, 4);
});

test('detail inline koreksi dapat diputuskan dengan alasan, lalu antrean dimuat ulang', async () => {
  const panel = loadPanel(ROWS);
  panel.render();
  await flush();
  let tree = panel.render();

  byId(tree, 'approval-kind-filter')!.props.onValueChange!('CORRECTION');
  tree = panel.render();
  button(tree, 'Detail')!.props.onClick!();
  tree = panel.render();

  assert.ok(collect(tree).some(node => node.props['data-expanded'] === 'a1'), 'detail inline terbuka di baris koreksi');
  const reason = byId(tree, 'approval-reason-a1')!;
  assert.ok(reason, 'textarea alasan tersedia untuk yang berwenang');
  assert.equal(button(tree, 'Setujui')!.props.disabled, true, 'keputusan butuh alasan');
  assert.equal(button(tree, 'Tolak')!.props.disabled, true);

  reason.props.onChange!({ target: { value: 'Nominal sudah dikonfirmasi' } });
  tree = panel.render();
  assert.equal(button(tree, 'Setujui')!.props.disabled, false);
  button(tree, 'Setujui')!.props.onClick!();
  await flush();
  tree = panel.render();

  assert.deepEqual(panel.decisions, [{ id: 'a1', approve: true, reason: 'Nominal sudah dikonfirmasi' }]);
  assert.equal(panel.readCalls.count, 2, 'antrean dimuat ulang setelah keputusan');
  assert.deepEqual(panel.notices, ['Disetujui: EXP-001.']);
});

test('selisih tanpa wewenang dibaca saja; item lain memanggil onOpen ke alur yang ada', async () => {
  const panel = loadPanel(ROWS);
  panel.render();
  await flush();
  let tree = panel.render();

  byId(tree, 'approval-kind-filter')!.props.onValueChange!('VARIANCE');
  tree = panel.render();
  button(tree, 'Detail')!.props.onClick!();
  tree = panel.render();
  assert.ok(collect(tree).some(node => node.props['data-expanded'] === 'c1'));
  assert.equal(byId(tree, 'approval-reason-c1'), undefined, 'tanpa hak putus tidak ada textarea');
  assert.equal(collect(tree).some(node => node.type === 'Button' && ['Setujui', 'Tolak'].includes(text(node).trim())), false);
  assert.match(text(tree), /Mode baca saja/);

  byId(tree, 'approval-kind-filter')!.props.onValueChange!('EXPENSE');
  tree = panel.render();
  assert.equal(button(tree, 'Detail'), undefined, 'expense tidak memakai detail inline');
  button(tree, 'Buka alur')!.props.onClick!();
  assert.deepEqual(panel.opened.map(row => row.id), ['b1']);
  tree = panel.render();
  assert.equal(collect(tree).some(node => node.props['data-expanded'] !== undefined), false);

  // The reference itself also jumps to the existing workflow for non-inline rows.
  const refLink = collect(tree).find(node => node.type === 'Button' && text(node).trim() === 'EXP-002');
  assert.ok(refLink, 'referensi biaya dapat diklik');
  refLink!.props.onClick!();
  assert.deepEqual(panel.opened.map(row => row.id), ['b1', 'b1']);
});

test('permintaan kontrol memakai kind, ref, alasan, usulan, konfirmasi, lalu memuat ulang', async () => {
  const panel = loadPanel(ROWS);
  panel.render();
  await flush();
  let tree = panel.render();

  button(tree, 'Ajukan Permintaan')!.props.onClick!();
  tree = panel.render();
  assert.ok(button(tree, 'Tinjau permintaan')!.props.disabled, 'form kosong belum bisa ditinjau');
  assert.equal(byId(tree, 'control-request-kind')!.props.value, 'EXPENSE');

  byId(tree, 'control-request-kind')!.props.onValueChange!('PROCUREMENT');
  byId(tree, 'control-request-ref')!.props.onChange!({ target: { value: ' PO-077 ' } });
  byId(tree, 'control-request-reason')!.props.onChange!({ target: { value: ' Harga naik dari vendor ' } });
  byId(tree, 'control-request-proposal')!.props.onChange!({ target: { value: ' Tambah anggaran 5% ' } });
  tree = panel.render();
  assert.equal(button(tree, 'Tinjau permintaan')!.props.disabled, false);
  button(tree, 'Tinjau permintaan')!.props.onClick!();
  tree = panel.render();

  assert.match(text(tree), /Konfirmasi Permintaan Kontrol/);
  assert.match(text(tree), /Pengadaan/);
  assert.match(text(tree), /PO-077/);
  assert.equal(panel.requests.length, 0, 'belum dikirim sebelum dikonfirmasi');
  button(tree, 'Konfirmasi pengajuan')!.props.onClick!();
  await flush();
  tree = panel.render();

  assert.deepEqual(panel.requests, [{
    kind: 'PROCUREMENT', ref: 'PO-077', reason: 'Harga naik dari vendor', proposal: 'Tambah anggaran 5%',
  }]);
  assert.equal(panel.readCalls.count, 2, 'antrean dimuat ulang setelah permintaan dikirim');
  assert.deepEqual(rowIds(tree).includes('new-1'), true, 'permintaan baru tampil dari muat ulang');
  assert.equal(button(tree, 'Konfirmasi pengajuan'), undefined, 'dialog tertutup setelah berhasil');
  assert.deepEqual(panel.notices, ['Permintaan Pengadaan untuk PO-077 dikirim.']);
});

test('panel memakai template PO List, primitif terpasang, dan salinan Indonesia yang responsif', () => {
  assert.match(SOURCE, /TABLE_TEMPLATE_WRAPPER/);
  assert.match(SOURCE, /<DataTable[\s\S]*?fillTemplate[\s\S]*?fillHeight[\s\S]*?hexPalette/);
  assert.match(SOURCE, /surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"/);
  assert.match(SOURCE, /headerRowClassName="\[&>th\]:font-medium \[&>th\]:text-neutral-950 dark:\[&>th\]:text-foreground"/);
  assert.match(SOURCE, /className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3"/);
  assert.match(SOURCE, /flex flex-wrap items-center gap-2/);
  assert.match(SOURCE, /sm:grid-cols-2 lg:grid-cols-4/);
  for (const primitive of ['@/components/ui/button', '@/components/ui/input', '@/components/ui/textarea', '@/components/ui/dialog', '@/components/AppSelect', '@/components/Table/DataTable', '@/components/Table/PageFooter']) {
    assert.ok(SOURCE.includes(primitive), `memakai primitif ${primitive}`);
  }
  assert.match(SOURCE, /<PageHeader title="Approval Center"/, 'judul sama dengan nama menu');
  // Makna "tidak dieksekusi otomatis" tetap terbaca dari labelnya.
  assert.equal(SOURCE.match(/Usulan perubahan \(dikerjakan manual\)/g)?.length, 2);
});
