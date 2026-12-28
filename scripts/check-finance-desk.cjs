// Fixture lokal saja: semua permintaan backend dicegat, termasuk tulis.
const assert = require('node:assert/strict');
const { open, boot, nav, VIEWS, BASE } = require(process.env.FINANCE_UI_HELPER || '../../ui-audit/lib-kas.cjs');
const id = '00000000-0000-4000-8000-000000000001',
  at = '2026-12-10T08:00:00Z';
const balance = {
  id,
  accountId: 'deposit-cash',
  period: '2026-11',
  endingBalance: 50000,
  revision: 2,
  recordedBy: 'Fixture',
  recordedAt: at,
  hasProof: true,
  note: '',
};
const topup = {
  id,
  requestNo: 'KK-2026-0001',
  accountId: balance.accountId,
  period: '2026-12',
  amount: 10000,
  note: 'Fixture',
  status: 'PAID',
  revision: 3,
  balanceId: id,
  submittedById: id,
  submittedBy: 'Fixture',
  submittedAt: at,
  reviewedBy: 'Owner',
  reviewedAt: at,
  paidBy: 'Owner',
  paidAt: at,
  hasPaymentProof: true,
  receivedBy: null,
  receivedAt: null,
  hasReceiptProof: false,
  validatedBy: null,
  validatedAt: null,
  rejectedBy: null,
  rejectedAt: null,
  rejectionReason: null,
  commentCount: 0,
};
const mutation = {
  id,
  bank: 'BCA',
  accountNo: '001',
  date: '2026-12-10',
  pending: false,
  description: 'CONTOH',
  branch: null,
  amount: 10000,
  direction: 'DEBIT',
  balance: null,
  sourceFile: 'test.csv',
  importedBy: 'Fixture',
  importedAt: at,
  status: 'UNMATCHED',
  ignoredBy: null,
  ignoredAt: null,
  matches: [],
};
async function check(mobile, level) {
  const { p, b, errs } = await open(mobile ? 390 : 1440, mobile ? 844 : 900, mobile);
  const writes = [];
  const profile = { id, role: 'finance', username: 'fixture', displayName: 'Fixture', employeeId: null };
  try {
    await p.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.pathname === '/src/components/Auth/AuthGate.tsx')
        return route.fulfill({
          contentType: 'application/javascript',
          body: `import React from '/node_modules/.vite/deps/react.js';import {AuthProvider} from '/src/contexts/AuthContext.tsx';export function AuthGate({children}){return React.createElement(AuthProvider,{value:{profile:${JSON.stringify(profile)},signOut:async()=>{}}},children)}`,
        });
      if (url.origin === BASE && req.method() === 'GET' && !/^\/(rest|auth|storage)\//.test(url.pathname))
        return route.continue();
      const rpc = url.pathname.split('/rpc/')[1];
      if (!rpc) return route.abort();
      const json = {
        dashboard_access_me: { ...profile, rules: { 'kas-kecil': level, 'mutasi-bank': level, rekonsiliasi: level } },
        cash_overview: {
          accounts: [{ id: 'deposit-cash', name: 'Deposit Cash', flow: 'DEPOSIT CASH' }],
          balances: [balance],
          topups: [topup],
          spend: [],
        },
        cash_topup_comments: [],
        cash_movements: [],
        bank_mutation_list: { items: [mutation], truncated: false },
        bank_reconcile_candidates: {
          items: [
            {
              kind: 'EXPENSE',
              refId: '42',
              direction: 'DEBIT',
              date: mutation.date,
              title: 'TEST EXPENSE',
              subtitle: 'Fixture',
              amount: 9000,
            },
          ],
          pending: [],
        },
      }[rpc];
      if (/^(cash_|bank_)/.test(rpc) && json === undefined) {
        writes.push([rpc, req.postDataJSON()]);
        return route.fulfill({ status: 400, json: { message: 'STALE_STATE' } });
      }
      return route.fulfill({ json: json ?? [] });
    });
    p.on('pageerror', (e) => console.error(e.message));
    await boot(p);
    const go = async (id) => {
      await nav(
        p,
        VIEWS.find((v) => v[0] === id),
        mobile,
      );
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.FINANCE_SCREEN_DIR)
        await p.screenshot({ path: `${process.env.FINANCE_SCREEN_DIR}/${level}-${id}.png` });
    };
    const button = (name) => p.getByRole('button', { name, exact: true });
    const text = (name) => p.getByText(name, { exact: true });
    const writable = level === 'edit';
    await go('kas-kecil');
    await text('Saldo bulanan').first().waitFor();
    assert.equal(await button('Ajukan top up').count(), +writable);
    if (writable) {
      await button('Ajukan top up').click();
      await text('Saldo acuan').waitFor();
      await p.keyboard.press('Escape');
      await button('Tutup bulan').click();
      await p.locator('input[type=file]').waitFor();
      await p.keyboard.press('Escape');
    }
    await text('Kanban').click();
    await p
      .getByText(/KK-2026-0001/)
      .first()
      .click();
    await text('Diskusi').waitFor();
    assert.equal(await button('Konfirmasi penerimaan').count(), +writable);
    if (writable) {
      assert.ok(await button('Konfirmasi penerimaan').isDisabled());
      await p
        .locator('input[type=file]')
        .setInputFiles({
          name: 'test.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          ),
        });
      await button('Konfirmasi penerimaan').click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      const [name, args] = writes.shift();
      assert.equal(name, 'cash_topup_step');
      assert.equal(args.p_input.expectedRevision, 3);
      assert.equal(args.p_input.expectedStatus, 'PAID');
      assert.equal(args.p_input.proof.name, 'test.png');
    }
    await p.keyboard.press('Escape');
    await text('Table List').click();
    await text('KK-2026-0001').first().waitFor();
    await go('mutasi-bank');
    await text('CONTOH').first().waitFor();
    assert.equal(await button('Impor CSV').count(), +writable);
    if (writable) {
      await button('Impor CSV').click();
      await p
        .locator('input[type=file]')
        .setInputFiles({
          name: 'test.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            "Tanggal,Keterangan,Cabang,Jumlah,,Saldo\n'01/12/2026,TRSF CONTOH,'0000,1500000.00,DB,8500000.00\ninvalid,salah,,,,",
          ),
        });
      await text('Impor 1 mutasi').waitFor();
      assert.equal(writes.length, 0);
      await button('Impor 1 mutasi').click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      assert.equal(writes[0][0], 'bank_mutation_import');
      assert.equal(writes[0][1].p_input.rows[0].amount, 1500000);
      await p.keyboard.press('Escape');
    }
    await go('rekonsiliasi');
    await button('Belum cocok →').click();
    await p.getByText(/TEST EXPENSE/).waitFor();
    assert.equal(await button('Cocokkan').count(), +writable);
    assert.equal(await button('Abaikan').count(), +writable);
    if (writable) {
      await button('Cocokkan').click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      assert.deepEqual(writes[1], ['bank_mutation_match', { p_mutation: id, p_kind: 'EXPENSE', p_ref: '42' }]);
    } else assert.equal(writes.length, 0);
    assert.deepEqual(
      errs.filter((x) => x.startsWith('PAGEERR')),
      [],
    );
    console.log('OK', level, p.viewportSize());
  } catch (e) {
    console.error(
      errs.slice(-4),
      await p
        .locator('body')
        .innerText()
        .then((s) => s.slice(-600)),
    );
    throw e;
  } finally {
    await b.close();
  }
}
(async () => {
  await check(false, 'edit');
  await check(true, 'view');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
