import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { validateAttachment } from '../src/lib/expenseApproval.ts';
import type * as CashApi from '../src/services/pettyCash.ts';

const source = readFileSync(new URL('../src/services/pettyCash.ts', import.meta.url), 'utf8');
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function harness(reply: unknown, error: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const api = {} as typeof CashApi;
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: api, Error, require(name: string) {
      if (name === 'zod') return { z };
      if (name === '@/lib/expenseApproval') return { validateAttachment };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (rpc: string, args: unknown) => { calls.push({ name: rpc, args }); return { data: error ? null : reply, error }; } } };
      throw new Error(name);
    },
  });
  return { api, calls };
}

const id = '11111111-1111-4111-8111-111111111111', key = '22222222-2222-4222-8222-222222222222';
const balance = { id, accountId: 'saldo-shopee', period: '2026-11', endingBalance: 3_000_000, note: null, hasProof: true, revision: 1, recordedBy: 'Finance Contoh', recordedAt: '2026-12-01T03:00:00.123456+00:00' };
const topup = {
  id, requestNo: 'KK-2026-0001', accountId: 'saldo-shopee', period: '2026-12', amount: 500_000, note: 'contoh', status: 'SUBMITTED', revision: 0, balanceId: id,
  submittedById: key, submittedBy: 'Finance Contoh', submittedAt: '2026-12-02T03:00:00+00:00', reviewedBy: null, reviewedAt: null, paidBy: null, paidAt: null, hasPaymentProof: false,
  receivedBy: null, receivedAt: null, hasReceiptProof: false, validatedBy: null, validatedAt: null, rejectedBy: null, rejectedAt: null, rejectionReason: null, commentCount: 0,
};
const overview = { accounts: [{ id: 'saldo-shopee', name: 'ShopeePay', flow: 'SALDO SHOPEE' }], balances: [balance], topups: [topup], spend: [{ accountId: 'saldo-shopee', period: '2026-12', total: 125_000.5, count: 3 }] };
const comment = { id, body: 'contoh', author: 'Owner Contoh', createdAt: '2026-12-02T03:00:00+00:00' };
const png = { name: 'saldo.png', dataUrl: `data:image/png;base64,${Buffer.from('contoh saja').toString('base64')}` };
const close = { accountId: 'saldo-shopee', period: '2026-11', endingBalance: 3_000_000, note: ' pas ', proof: png, expectedRevision: null };
const step = { id, expectedStatus: 'APPROVED' as const, expectedRevision: 2, action: 'advance' as const, reason: null, proof: png };

test('ringkasan kas dibaca utuh; catatan kosong dari server menjadi teks kosong', async () => {
  const h = harness(overview);
  const { data, error } = await h.api.readCash();
  assert.equal(error, null);
  assert.deepEqual(plain(data), { ...overview, balances: [{ ...balance, note: '' }] });
  assert.deepEqual(plain(h.calls), [{ name: 'cash_overview' }]);
});

test('tiap fungsi memanggil satu RPC dengan kunci persis kontrak', async () => {
  const movement = { id: 7, date: '2026-12-03', item: 'ONGKIR', goods: null, vendor: 'CONTOH', note: null, amount: 25_000 };
  const topupInput = { actionKey: key, accountId: 'saldo-shopee', period: '2026-12', amount: 500_000, note: ' isi ulang ', balanceId: id };
  const cases: [unknown, (api: typeof CashApi) => Promise<{ data: unknown; error: unknown }>, string, unknown, unknown?][] = [
    [[movement], api => api.readMovements('saldo-shopee', '2026-12'), 'cash_movements', { p_account: 'saldo-shopee', p_period: '2026-12' }, [{ ...movement, id: '7', goods: '', note: '' }]],
    [balance, api => api.closeMonth({ ...close, asing: 1 } as typeof close), 'cash_month_close', { p_input: { ...close, note: 'pas' } }],
    [topup, api => api.submitTopup({ ...topupInput, asing: 1 } as typeof topupInput), 'cash_topup_submit', { p_input: { ...topupInput, note: 'isi ulang' } }],
    [topup, api => api.stepTopup(step), 'cash_topup_step', { p_input: step }],
    [topup, api => api.stepTopup({ ...step, action: 'reject', reason: ' salah bulan ' }), 'cash_topup_step', { p_input: { ...step, action: 'reject', reason: 'salah bulan', proof: null } }],
    [png.dataUrl, api => api.readCashFile('payment', id), 'cash_file', { p_kind: 'payment', p_id: id }, png.dataUrl],
    [null, api => api.readCashFile('balance', id), 'cash_file', { p_kind: 'balance', p_id: id }, null],
    [[comment], api => api.listTopupComments(id), 'cash_topup_comments', { p_topup: id }, [comment]],
    [comment, api => api.addTopupComment(id, ' contoh '), 'cash_topup_comment_add', { p_topup: id, p_body: 'contoh' }, comment],
  ];
  for (const [reply, call, name, args, expected] of cases) {
    const h = harness(reply), result = await call(h.api);
    assert.equal(result.error, null, name);
    assert.deepEqual(plain(h.calls), [{ name, args }]);
    if (expected !== undefined) assert.deepEqual(plain(result.data), expected);
  }
});

test('jawaban yang tidak sesuai kontrak tidak dianggap berhasil', async () => {
  const kurang = { ...topup } as Partial<typeof topup>;
  delete kurang.commentCount;
  for (const reply of [null, {}, { ...overview, topups: [kurang] }, { ...overview, topups: [{ ...topup, status: 'DIBAYAR' }] }, { ...overview, balances: [{ ...balance, period: '11-2026' }] }, { ...overview, spend: [{ ...overview.spend[0], total: '125000' }] }]) {
    const { data, error } = await harness(reply).api.readCash();
    assert.deepEqual([data, error?.message], [null, 'Jawaban server tidak terbaca. Muat ulang halaman.']);
  }
  assert.ok((await harness('data:text/html;base64,PHNjcmlwdD4=').api.readCashFile('receipt', id)).error);
});

test('tutup pertama dan langkah pembayaran wajib bukti, tolak wajib alasan; revisi boleh memakai bukti lama', async () => {
  const h = harness(balance);
  assert.equal((await h.api.cashMonthClose({ ...close, proof: null })).error?.code, 'PROOF_REQUIRED');
  for (const expectedStatus of ['APPROVED', 'PAID'] as const) {
    assert.equal((await h.api.cashTopupStep({ ...step, expectedStatus, proof: null })).error?.code, 'PROOF_REQUIRED');
  }
  assert.equal((await h.api.cashTopupStep({ ...step, action: 'reject', reason: '  ' })).error?.code, 'REASON_REQUIRED');
  assert.equal(h.calls.length, 0);
  assert.equal((await h.api.cashMonthClose({ ...close, expectedRevision: 0, proof: null })).error, null);
  assert.equal(h.calls.length, 1);
});

test('lampiran memakai batas Expense dan ditolak sebelum dikirim', async () => {
  const file = (type: string, bytes: number) => ({ name: 'contoh', dataUrl: `data:${type};base64,${Buffer.alloc(bytes).toString('base64')}` });
  for (const proof of [file('image/jpeg', 3 * 1024 * 1024), file('application/pdf', 100), file('image/webp', 1)]) {
    assert.equal((await harness(balance).api.closeMonth({ ...close, proof })).error, null);
  }
  for (const proof of [file('image/png', 3 * 1024 * 1024 + 1), file('text/html', 100), file('image/png', 0), { name: 'rusak', dataUrl: 'bukan data url' }]) {
    const h = harness(balance);
    for (const result of [await h.api.closeMonth({ ...close, proof }), await h.api.stepTopup({ ...step, proof })]) {
      assert.equal(result.error?.message, 'Gunakan JPG, PNG, WebP atau PDF, maksimal 3 MB.');
    }
    assert.equal(h.calls.length, 0);
  }
});

test('galat server menjadi kalimat Indonesia, kodenya tetap terbaca, dan galat lain diteruskan', async () => {
  const fail = async (message: string) => (await harness(null, Object.assign(new Error(message), { code: 'P0001' })).api.readCash()).error;
  for (const [message, code, sentence] of [
    ['INVALID_INPUT: endingBalance', 'INVALID_INPUT', 'Periksa Saldo akhir.'], ['INVALID_INPUT: asing', 'INVALID_INPUT', 'Periksa asing.'], ['INVALID_INPUT', 'INVALID_INPUT', 'Periksa data yang diisi.'],
    ['NOT_FOUND', 'NOT_FOUND', 'Data tidak ditemukan. Muat ulang halaman.'], ['STALE_STATE', 'STALE_STATE', 'Data sudah berubah. Muat ulang lalu coba lagi.'],
    ['FORBIDDEN: APPROVED', 'FORBIDDEN', 'Anda tidak dapat melakukan langkah ini.'], ['DASHBOARD_ACCESS_DENIED', 'DASHBOARD_ACCESS_DENIED', 'Tidak ada akses untuk tindakan ini.'],
    ['PROOF_REQUIRED', 'PROOF_REQUIRED', 'Lampirkan bukti.'], ['REASON_REQUIRED', 'REASON_REQUIRED', 'Isi alasan penolakan.'], ['INVALID_FILE', 'INVALID_FILE', 'Lampiran tidak valid.'],
    ['RECONCILED_LOCKED', 'RECONCILED_LOCKED', 'Top up ini sudah direkonsiliasi. Lepas pasangannya dulu.'],
    ['KPI_MONTH_FINAL: 2026-11; Owner harus membuka kunci lebih dahulu.', 'KPI_MONTH_FINAL', 'Bulan ini sudah dikunci Owner.'],
  ]) {
    const error = await fail(message);
    assert.deepEqual([error?.message, error?.code], [sentence, code], message);
  }
  for (const message of ['Periode 11/2026 sudah ditutup.', 'TypeError: Failed to fetch', 'GALAT_BARU: sesuatu', 'Could not find the function public.cash_overview']) {
    assert.deepEqual([(await fail(message))?.message, (await fail(message))?.code], [message, 'P0001']);
  }
});
