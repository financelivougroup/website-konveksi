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

const fallback = { id: 'a', brand: 'Alpha', productNote: 'PO', clientProductionCode: null } as import('../src/types/pipeline.ts').WorkOrder;
function fixture() {
  const rows = ['a', 'b'].map(id => ({ id, brand: 'Alpha', product_note: 'PO', quantity: 10, prod_status: 'FINISHED', invoice_status: 'NONE', source_order_id: 'po' }));
  const stages: Record<string, number> = { cutting_records: 12, sewing_records: 11, finishing_records: 10 };
  const state = {
    rows, stages, created: [] as { pcsLinked: number }[], existing: null as object | null,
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
      return {
        update(values: { prod_status: string }) {
          assert.equal(table, 'work_orders');
          const filters: Record<string, unknown> = {};
          return {
            eq(key: string, value: unknown) { filters[key] = value; return this; },
            select() {
              const found = rows.filter(row => Object.entries(filters).every(([key, value]) => Reflect.get(row, key) === value));
              found.forEach(row => Object.assign(row, values));
              return { data: found };
            },
          };
        },
        select(column: string) {
          if (column.startsWith('source_order_id')) return { in: () => ({ not: () => ({ data: rows }) }) };
          return { eq(key: string, value: string) {
            if (table === 'work_orders') {
              if (key === 'id') return { single: () => ({ data: rows.find(row => row.id === value) }) };
              if (column.includes('brand')) return { limit: () => ({ data: rows }) };
              return { data: rows };
            }
            assert.equal(key, 'work_order_id');
            assert.ok(value === 'a' || value === 'b');
            return { data: [{ [column]: value === 'a' ? 10 : stages[table] }] };
          } };
        },
      };
    },
  };
  Object.assign(globalThis, { invoiceFixture: state });
  return state;
}

test('sync leaves historical invoiced work orders alone even with stale production status', async () => {
  const state = fixture();
  state.rows[0].prod_status = 'PROGRESS';
  for (const status of ['INVOICED', 'PARTIAL_PAID', 'PAID']) {
    state.rows[0].invoice_status = status;
    assert.equal((await syncWorkOrderStatus('a')).invoiceCreated, false);
  }
  state.existing = { id: 'issued' };
  state.stages.cutting_records = 1;
  assert.equal(await ensureInvoiceForProductionOrder('po'), state.existing);
  assert.deepEqual(state.created, []);
});

test('failed invoice lookup stops issuance before any further reads or writes', async () => {
  const state = fixture();
  state.lookupError = new Error('invoice lookup failed');
  state.from = () => assert.fail('unexpected read');
  await assert.rejects(ensureInvoiceForProductionOrder('po', fallback), (err: unknown) => err === state.lookupError);
  assert.deepEqual(state.created, []);
});

const conflict = Object.assign(new Error('duplicate key'), { code: '23505' });

test('concurrent inserts for sibling work orders return the same verified invoice', async () => {
  const state = fixture();
  const winner = { id: 'issued', productionOrderId: 'po', workOrderId: 'a' };
  state.insert = data => {
    state.created.push(data);
    if (state.existing) return { data: null, error: conflict };
    state.existing = winner;
    return { data: winner };
  };
  const invoices = await Promise.all(['a', 'b'].map(id => ensureInvoiceForProductionOrder('po', { ...fallback, id })));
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
    await assert.rejects(ensureInvoiceForProductionOrder('po', fallback), (err: unknown) => err === conflict);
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
  assert.equal(await ensureInvoiceForProductionOrder('po', fallback), legacy);
});

test('failed verification after a conflict propagates the lookup error', async () => {
  const state = fixture();
  const failure = new Error('verification failed');
  state.insert = () => {
    state.lookupError = failure;
    return { data: null, error: conflict };
  };
  await assert.rejects(ensureInvoiceForProductionOrder('po', fallback), (err: unknown) => err === failure);
  assert.deepEqual(state.lookups, ['po', 'po']);
});

test('other insert errors propagate without a second lookup', async () => {
  const state = fixture();
  const failure = Object.assign(new Error('denied'), { code: '42501' });
  state.insert = () => ({ data: null, error: failure });
  await assert.rejects(ensureInvoiceForProductionOrder('po', fallback), (err: unknown) => err === failure);
  assert.deepEqual(state.lookups, ['po']);
});

test('sync checks pricing before writing FINISHED', async () => {
  const state = fixture();
  state.rows[0].prod_status = 'PROGRESS';
  state.price.complete = false;
  await assert.rejects(syncWorkOrderStatus('a'), /Harga Order Entry belum lengkap/);
});

test('a stale FINISHED sibling cannot trigger an invoice when finishing exceeds sewing', async () => {
  const state = fixture();
  state.stages.finishing_records = 12;
  assert.equal(await ensureInvoiceForProductionOrder('po', fallback), null);
  assert.deepEqual(state.created, []);
});

test('consistent siblings retain ordered pcs and incomplete pricing blocks issuance', async () => {
  const state = fixture();
  state.price.complete = false;
  assert.equal(await ensureInvoiceForProductionOrder('po', fallback), null);
  state.price.complete = true;
  await ensureInvoiceForProductionOrder('po', fallback);
  assert.deepEqual(state.created.map(row => row.pcsLinked), [20]);
});
test('Generate explains missing POS without billing the finished or planned quantity', async () => {
  const state = fixture();
  state.rows[0].quantity = 0;
  state.rows[0].prod_status = 'PROGRESS';
  const issues: string[] = [];
  assert.equal(await backfillMissingInvoices(reason => issues.push(reason)), 0);
  assert.match(issues.join(' '), /Qty POS/);
  assert.equal(state.created.length, 0);
});
test('Generate rechecks stale PROGRESS only after POS and reports agree', async () => {
  const state = fixture();
  state.rows[1].prod_status = 'PROGRESS';
  state.stages.finishing_records = 9;
  assert.equal(await backfillMissingInvoices(), 0);
  assert.equal(state.rows[1].prod_status, 'PROGRESS');
  state.stages.finishing_records = 10;
  state.price.complete = false;
  assert.equal(await backfillMissingInvoices(), 0);
  assert.equal(state.rows[1].prod_status, 'PROGRESS');
  state.price.complete = true;
  assert.equal(await backfillMissingInvoices(), 1);
  assert.equal(state.rows[1].prod_status, 'FINISHED');
  assert.deepEqual(state.created.map(row => row.pcsLinked), [20]);
});
