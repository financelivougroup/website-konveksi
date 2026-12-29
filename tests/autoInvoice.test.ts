import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Resolve Vite aliases under node --test. Replace only the external IO boundaries.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('@/')) return next(specifier, context);
    if (specifier.startsWith('@/services/') || specifier === '@/lib/supabase') {
      return { shortCircuit: true, url: new URL('./autoInvoice.test.ts', import.meta.url).href + '?io' };
    }
    return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
  },
  load(url, context, next) {
    if (!url.endsWith('autoInvoice.test.ts?io')) return next(url, context);
    return { shortCircuit: true, format: 'module', source: `
      export const supabase = { from: table => globalThis.invoiceFixture.from(table) };
      export const fetchInvoiceByProductionOrderId = async id => globalThis.invoiceFixture.lookup(id);
      export const fetchOrderPriceByProductionOrderId = async () => globalThis.invoiceFixture.price;
      export const resolveClientByBrand = async () => ({ data: { kodeClient: 'A', namaClient: 'Alpha' } });
      export const fetchMaxSequenceNumber = async () => ({ sequence: 0 });
      export const createInvoiceAuto = async data => globalThis.invoiceFixture.insert(data);
    ` };
  },
});
const { backfillMissingInvoices, ensureInvoiceForProductionOrder, syncWorkOrderStatus } = await import('../src/services/autoInvoice.ts');
hooks.deregister();

type Row = Record<string, unknown>;

/** Enough of the query builder to filter, update and read the fixture rows. */
function query(rows: Row[]) {
  const filters: ((row: Row) => boolean)[] = [];
  let values: Row | null = null;
  const run = () => {
    const found = rows.filter(row => filters.every(matches => matches(row)));
    if (values) found.forEach(row => Object.assign(row, values));
    return found;
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    update(next: Row) { values = next; return builder; },
    eq(key: string, value: unknown) { filters.push(row => row[key] === value); return builder; },
    gt(key: string, value: number) { filters.push(row => Number(row[key]) > value); return builder; },
    not(key: string, _operator: string, value: unknown) { filters.push(row => row[key] !== value); return builder; },
    single: () => ({ data: run()[0] ?? null }),
    then: (resolve: (result: { data: Row[] }) => unknown) => resolve({ data: run() }),
  };
  return builder;
}

/** One order of 2 x 40 pcs, fully sewn and not finished. POS quantity never arrives. */
function fixture() {
  const rows = ['a', 'b'].map(id => ({
    id, brand: 'Alpha', product_note: 'PO', client_production_code: null, quantity: 0,
    prod_status: 'PROGRESS', invoice_status: 'NONE', source_order_id: 'po', source_variation_id: `v${id}` as string | null,
  }));
  const stages: Record<string, { a: number; b: number }> = {
    cutting: { a: 40, b: 40 }, sewing: { a: 40, b: 40 }, finishing: { a: 0, b: 0 },
  };
  const records = (stage: string, column: string) =>
    Object.entries(stages[stage]).map(([id, qty]) => ({ work_order_id: id, [column]: qty }));
  const state = {
    rows, stages, variations: ['va', 'vb'],
    created: [] as { pcsLinked: number; totalAmount?: number; workOrderId?: string; workCode?: string }[],
    existing: null as object | null,
    insert(data: { pcsLinked: number }): { data: object | null; error?: Error } {
      this.created.push(data);
      return { data };
    },
    lookups: [] as string[],
    lookupError: null as Error | null,
    lookup(id: string) {
      this.lookups.push(id);
      return { data: this.existing, error: this.lookupError };
    },
    price: { id: 'price', complete: true, totalPerPiece: 100 },
    from(table: string) {
      switch (table) {
        case 'work_orders': return query(rows);
        case 'production_order_variations': return query(this.variations.map(id => ({ id, production_order_id: 'po' })));
        case 'cutting_records': return query(records('cutting', 'total_cutting'));
        case 'sewing_records': return query(records('sewing', 'qty_selesai'));
        case 'finishing_records': return query(records('finishing', 'qty_finishing'));
        default: return assert.fail(`unexpected table ${table}`);
      }
    },
  };
  Object.assign(globalThis, { invoiceFixture: state });
  return state;
}

/** Press Generate Invoice and return what it created and reported. */
async function generate() {
  const issues: string[] = [];
  const created = await backfillMissingInvoices(reason => issues.push(reason));
  return { created, issues };
}

test('sync leaves historical invoiced work orders alone even with stale production status', async () => {
  const state = fixture();
  state.rows[0].prod_status = 'PROGRESS';
  for (const status of ['INVOICED', 'PARTIAL_PAID', 'PAID']) {
    state.rows[0].invoice_status = status;
    assert.equal((await syncWorkOrderStatus('a')).invoiceCreated, false);
  }
  state.existing = { id: 'issued' };
  state.stages.cutting.b = 1;
  assert.equal(await ensureInvoiceForProductionOrder('po'), state.existing);
  assert.deepEqual(state.created, []);
});

test('failed invoice lookup stops issuance before any further reads or writes', async () => {
  const state = fixture();
  state.lookupError = new Error('invoice lookup failed');
  state.from = () => assert.fail('unexpected read');
  await assert.rejects(ensureInvoiceForProductionOrder('po'), (err: unknown) => err === state.lookupError);
  assert.deepEqual(state.created, []);
});

const conflict = Object.assign(new Error('duplicate key'), { code: '23505' });

test('concurrent inserts for the same order return the same verified invoice', async () => {
  const state = fixture();
  const winner = { id: 'issued', productionOrderId: 'po', workOrderId: 'a' };
  state.insert = data => {
    state.created.push(data);
    if (state.existing) return { data: null, error: conflict };
    state.existing = winner;
    return { data: winner };
  };
  const invoices = await Promise.all([ensureInvoiceForProductionOrder('po'), ensureInvoiceForProductionOrder('po')]);
  assert.deepEqual(invoices, [winner, winner]);
  assert.equal(state.created.length, 2);
  assert.deepEqual(state.lookups, ['po', 'po', 'po']);
});

test('a unique conflict without a verified match preserves the insert error', async () => {
  for (const row of [null, { productionOrderId: 'other', workOrderId: 'a' }, { productionOrderId: null, workOrderId: 'other' }]) {
    const state = fixture();
    state.insert = () => {
      state.existing = row;
      return { data: null, error: conflict };
    };
    await assert.rejects(ensureInvoiceForProductionOrder('po'), (err: unknown) => err === conflict);
    assert.deepEqual(state.lookups, ['po', 'po']);
  }
});

test('backfill skips the failed order without retrying its lookup', async t => {
  const state = fixture();
  state.lookupError = new Error('lookup failed');
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(await backfillMissingInvoices(), 0);
  assert.deepEqual(state.lookups, ['po']);
  assert.equal(log.mock.calls[0].arguments[2], state.lookupError);
});

test('a legacy winner must belong to the order through its representative work order', async () => {
  const state = fixture();
  const legacy = { id: 'legacy', productionOrderId: null, workOrderId: 'b' };
  state.insert = () => {
    state.existing = legacy;
    return { data: null, error: conflict };
  };
  assert.equal(await ensureInvoiceForProductionOrder('po'), legacy);
});

test('failed verification after a conflict propagates the lookup error', async () => {
  const state = fixture();
  const failure = new Error('verification failed');
  state.insert = () => {
    state.lookupError = failure;
    return { data: null, error: conflict };
  };
  await assert.rejects(ensureInvoiceForProductionOrder('po'), (err: unknown) => err === failure);
  assert.deepEqual(state.lookups, ['po', 'po']);
});

test('other insert errors propagate without a second lookup', async () => {
  const state = fixture();
  const failure = Object.assign(new Error('denied'), { code: '42501' });
  state.insert = () => ({ data: null, error: failure });
  await assert.rejects(ensureInvoiceForProductionOrder('po'), (err: unknown) => err === failure);
  assert.deepEqual(state.lookups, ['po']);
});

test('sync checks pricing before writing FINISHED', async () => {
  const state = fixture();
  state.rows[0].quantity = 40;
  state.stages.finishing.a = 40;
  state.price.complete = false;
  await assert.rejects(syncWorkOrderStatus('a'), /Harga Order Entry belum lengkap/);
  assert.equal(state.rows[0].prod_status, 'PROGRESS');
  state.price.complete = true;
  await syncWorkOrderStatus('a');
  assert.equal(state.rows[0].prod_status, 'FINISHED');
});

test('a surplus or an out-of-order stage on one variation blocks the whole order', async () => {
  const state = fixture();
  state.stages.finishing.b = 41;
  assert.equal(await ensureInvoiceForProductionOrder('po', { allowRemaining: true }), null);
  state.stages.finishing.b = 0;
  state.stages.sewing = { a: 45, b: 35 };
  assert.equal(await ensureInvoiceForProductionOrder('po', { allowRemaining: true }), null);
  assert.deepEqual(state.created, []);
});

test('the invoice bills all cut pcs at the order rate and incomplete pricing blocks issuance', async () => {
  const state = fixture();
  state.stages.cutting.b = 45;
  state.stages.sewing.b = 45;
  state.price.complete = false;
  assert.equal(await ensureInvoiceForProductionOrder('po'), null);
  state.price.complete = true;
  await ensureInvoiceForProductionOrder('po');
  assert.deepEqual(state.created.map(({ pcsLinked, totalAmount, workOrderId, workCode }) =>
    ({ pcsLinked, totalAmount, workOrderId, workCode })), [{ pcsLinked: 85, totalAmount: 8500, workOrderId: 'a', workCode: 'PO' }]);
});

test('every ordered variation needs exactly one work order of this order', async () => {
  const state = fixture();
  state.variations.push('vc');
  assert.equal(await ensureInvoiceForProductionOrder('po'), null);
  state.variations.pop();
  state.rows[1].source_variation_id = null;
  assert.equal(await ensureInvoiceForProductionOrder('po'), null);
  state.rows[1].source_variation_id = 'va';
  assert.equal(await ensureInvoiceForProductionOrder('po'), null);
  assert.deepEqual(state.created, []);
});

test('sync issues the invoice once every variation is sewn, without waiting for finishing', async () => {
  const state = fixture();
  state.stages.sewing.b = 39;
  assert.equal((await syncWorkOrderStatus('b')).invoiceCreated, false);
  state.stages.sewing.b = 40;
  assert.equal((await syncWorkOrderStatus('b')).invoiceCreated, true);
  assert.deepEqual(state.created.map(row => row.pcsLinked), [80]);
});

test('sync still issues when the last sewing report lands on a FINISHED work order', async () => {
  const state = fixture();
  state.rows[0].prod_status = 'FINISHED';
  assert.equal((await syncWorkOrderStatus('a')).invoiceCreated, true);
  assert.equal(state.rows[0].prod_status, 'FINISHED');
});

test('only Generate tolerates unsewn pcs, and it never marks them FINISHED', async () => {
  const state = fixture();
  state.stages.sewing.b = 10;
  assert.equal((await syncWorkOrderStatus('b')).invoiceCreated, false);
  assert.deepEqual(state.created, []);
  assert.deepEqual(await generate(), { created: 1, issues: [] });
  assert.deepEqual(state.created.map(row => row.pcsLinked), [80]);
  assert.deepEqual(state.rows.map(row => [row.prod_status, row.invoice_status]), [['PROGRESS', 'NONE'], ['PROGRESS', 'NONE']]);
});

test('Generate reads stage records, not POS quantity or a stale status', async () => {
  const state = fixture();
  state.rows[0].prod_status = 'NEW';
  state.rows[1].quantity = 500;
  assert.deepEqual(await generate(), { created: 1, issues: [] });
  assert.deepEqual(state.created.map(row => row.pcsLinked), [80]);
});

test('Generate names the order and the first unmet condition', async () => {
  const cases: [string, (state: ReturnType<typeof fixture>) => void][] = [
    ['PO: sisa jahit 31 pcs, maksimal 30.', state => { state.stages.sewing.b = 9; }],
    ['PO: batch 60 pcs ke bawah harus selesai dijahit semua.', state => {
      state.stages.cutting = { a: 40, b: 20 };
      state.stages.sewing = { a: 40, b: 19 };
    }],
    ['PO: harga belum lengkap.', state => { state.price.complete = false; }],
    ['PO: harga belum lengkap.', state => { state.price.totalPerPiece = 0; }],
    ['PO: belum semua variasi dicutting.', state => { state.stages.cutting.b = 0; state.stages.sewing.b = 0; }],
  ];
  for (const [issue, arrange] of cases) {
    const state = fixture();
    arrange(state);
    assert.deepEqual(await generate(), { created: 0, issues: [issue] });
    assert.deepEqual(state.created, []);
  }
});

test('Generate stays silent about orders that are uncut or already invoiced', async () => {
  const state = fixture();
  state.stages.cutting = { a: 0, b: 0 };
  assert.deepEqual(await generate(), { created: 0, issues: [] });
  assert.deepEqual(state.lookups, []);
  state.stages.cutting = { a: 40, b: 40 };
  state.existing = { id: 'issued' };
  assert.deepEqual(await generate(), { created: 0, issues: [] });
  assert.deepEqual(state.created, []);
});

test('Generate treats an unlinked legacy invoice the database refuses as already billed', async t => {
  const state = fixture();
  const log = t.mock.method(console, 'error', () => {});
  state.insert = () => ({ data: null, error: Object.assign(new Error('INVOICE_ALREADY_EXISTS'), { code: '23505' }) });
  assert.deepEqual(await generate(), { created: 0, issues: [] });
  assert.equal(log.mock.callCount(), 0);
  state.insert = () => ({ data: null, error: conflict });
  assert.deepEqual(await generate(), { created: 0, issues: ['PO: gagal memproses invoice. Coba lagi.'] });
});
