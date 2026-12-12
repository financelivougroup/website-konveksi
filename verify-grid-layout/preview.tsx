import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DataTable } from '@/components/Table/DataTable';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { BOM_TABLE_EMBEDDED, T_FILL } from '@/lib/tableStyles';
import { LogTable } from '@/components/Production/LogTable';
import '@/index.css';

const allRows = Array.from({ length: 41 }, (_, i) => ({ id: i + 1, name: `TEST Product ${String(i + 1).padStart(2, '0')}`, client: `Client ${i + 1}`, qty: i + 21, date: '2026-11-12', status: 'Ready' }));
const columns = [
  { key: 'name', label: 'Product', width: '160px', minSize: 100, maxSize: 550, _originalIndex: 0 },
  { key: 'client', label: 'Client', width: '140px', _originalIndex: 1 },
  { key: 'qty', label: 'Quantity', width: '100px', align: 'right' as const, _originalIndex: 2 },
  { key: 'date', label: 'Date', width: '110px', _originalIndex: 3 },
  { key: 'status', label: 'Status', width: '110px', enableResizing: false, _originalIndex: 4 },
];
const mode = new URLSearchParams(location.search).get('mode') ?? 'plain';
const pinned = new URLSearchParams(location.search).has('pinned');
const short = new URLSearchParams(location.search).has('short');

function Fixture() {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [action, setAction] = useState('');
  const [draft, setDraft] = useState('');
  const rows = allRows.filter(row => row.name.toLowerCase().includes(query.toLowerCase()));
  if (sort === 'desc') rows.reverse();
  const pageRows = rows.slice((page - 1) * size, page * size);
  if (mode === 'nested') return <main className="p-4" style={{ maxWidth: 740 }}>
    <div className={BOM_TABLE_EMBEDDED}><DataTable variant="plain" columns={[
      ...columns.slice(0, 2),
      { key: 'actual', label: 'Actual Cutting', width: '190px', minSize: 172, render: () => <div className="flex items-center gap-1"><Input aria-label="Actual cutting" className="h-8 w-20 text-right text-[12px]" onChange={e => setDraft(e.target.value)} />{draft && <Button className="h-8 px-2 text-[11px]" onClick={() => setAction(draft)}>Simpan</Button>}</div> },
    ]} data={allRows.slice(0, 1)} expandedRow={() => <span>Expanded detail</span>} isRowExpanded={() => true} footer={<tr><td colSpan={2}>Totals</td><td>21</td></tr>} />
    </div><output>{action}</output>
    <LogTable rows={[]} page={1} onPageChange={setPage} />
  </main>;
  return <main id="workspace" className="flex h-dvh min-w-0 flex-col gap-2 p-4 overflow-hidden">
    <div className="flex shrink-0 items-center gap-2"><Input aria-label="Filter fixture" value={query} onChange={(e) => {setQuery(e.target.value); setPage(1);}} /><output id="action">{action}</output><output id="widths">{JSON.stringify(widths)}</output></div>
    <div id="grid-host" className={mode === 'plain' ? T_FILL : 'flex flex-1 min-h-0 min-w-0 flex-col'}>
      <DataTable variant={mode === 'app' ? 'app' : 'plain'} fillHeight={mode === 'plain'} columns={columns.map(col => ({...col, width: widths[col.key] === undefined ? col.width : `${widths[col.key]}px` }))} data={short ? pageRows.slice(0, 2) : pageRows}
        page={page} pageSize={size} totalCount={short ? 2 : rows.length} onPageChange={setPage} onPageSizeChange={setSize}
        selectedRows={selected} onToggleRow={(id) => setSelected(old => {const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next;})}
        rowActions={(row) => <Button onClick={() => setAction(String(row.id))}>Open fixture</Button>}
        sorts={[{field:'name', dir:sort}]} onSortColumn={(_, dir) => setSort(dir)}
        onResizeColumn={mode === 'app' ? (id, width) => setWidths(old => ({...old,[id]:width})) : undefined}
        frozenColumns={pinned ? new Set(['name','client']) : undefined}
      />
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
