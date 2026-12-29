import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { parseMutationCsv } from '../src/lib/bankMutationParser.ts';
import type * as BankApi from '../src/services/bankMutations.ts';

const source = readFileSync(new URL('../src/services/bankMutations.ts', import.meta.url), 'utf8');
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function harness(reply: unknown, error: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const api = {} as typeof BankApi;
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: api, Error, require(name: string) {
      if (name === 'zod') return { z };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (rpc: string, args: unknown) => { calls.push({ name: rpc, args }); return { data: error ? null : reply, error }; } } };
      throw new Error(name);
    },
  });
  return { api, calls };
}

const id = '11111111-1111-4111-8111-111111111111', time = '2026-12-26T03:00:00.5+00:00';
const match = { id, kind: 'EXPENSE', refId: '42', date: '2026-12-01', title: 'KAIN CONTOH', subtitle: 'TOKO CONTOH · LIVOU TRANSFER', amount: 1_500_000, matchedBy: 'Finance Contoh', matchedAt: time };
const mutation = {
  id, bank: 'BCA', accountNo: '0000000001', date: '2026-12-01', pending: false, description: 'TRSF CONTOH', branch: null, amount: 1_506_500, direction: 'DEBIT', balance: 8_500_000.25,
  sourceFile: 'contoh.csv', importedBy: 'Finance Contoh', importedAt: time, status: 'RECONCILED', ignoredBy: null, ignoredAt: null, matches: [match],
};
const candidates = {
  items: [{ kind: 'TOPUP', refId: id, direction: 'DEBIT', date: '2026-12-02', title: 'ShopeePay', subtitle: 'KK-2026-0001 · Desember 2026', amount: 500_000 }],
  pending: [{ refId: id, requestNo: null, stage: 'REVIEW', date: '2026-12-02', title: 'CONTOH', subtitle: null, amount: 1_000 }],
};

test('hasil parser dikirim dengan kunci persis kontrak, tanpa kunci tambahan', async () => {
  const file = parseMutationCsv("No. Rekening,=,'0000000001\nTanggal,Keterangan,Cabang,Jumlah,,Saldo\n'PEND,CONTOH,'0000,1000.00,DB,5000.00", { today: '2026-12-26' });
  const h = harness({ total: 1, inserted: 1, duplicate: 0, settled: 0 });
  const { data, error } = await h.api.importMutations({ bank: 'BCA', accountNo: file.accountNo, fileName: 'contoh.csv', rows: file.rows.map(row => ({ ...row, asing: true })) });
  assert.equal(error, null);
  assert.deepEqual(plain(data), { total: 1, inserted: 1, duplicate: 0, settled: 0 });
  assert.deepEqual(plain(h.calls), [{ name: 'bank_mutation_import', args: { p_input: { bank: 'BCA', accountNo: '0000000001', fileName: 'contoh.csv', rows: [{
    date: null, pending: true, description: 'CONTOH', branch: '0000', amount: 1000, direction: 'DEBIT', balance: 5000,
    raw: { Tanggal: 'PEND', Keterangan: 'CONTOH', Cabang: '0000', Jumlah: '1000.00', 'Kolom 5': 'DB', Saldo: '5000.00' },
  }] } } }]);
});

test('tanggal PEND tetap ditentukan server; impor kosong dan status tanggal bertentangan tidak dikirim', async () => {
  const h = harness(null);
  const row = parseMutationCsv('Tanggal,Keterangan,Debet,Kredit,Saldo\nPEND,CONTOH,100,0,200').rows[0];
  for (const rows of [[], [{ ...row, date: '2026-12-10' }], [{ ...row, pending: false }]]) {
    const result = await h.api.bankMutationImport({ bank: 'BRI', accountNo: '', fileName: 'contoh.csv', rows });
    assert.equal(result.error?.code, 'INVALID_INPUT');
  }
  assert.equal(h.calls.length, 0);
});

test('tiap fungsi memanggil satu RPC dan mengembalikan jawabannya', async () => {
  const cases: [unknown, (api: typeof BankApi) => Promise<{ data: unknown; error: unknown }>, string, unknown, unknown?][] = [
    [{ items: [mutation], truncated: false }, api => api.listMutations(), 'bank_mutation_list', { p_input: { from: null, to: null } }],
    [{ items: [], truncated: true }, api => api.listMutations({ from: '2026-12-01', to: '2026-12-31' }), 'bank_mutation_list', { p_input: { from: '2026-12-01', to: '2026-12-31' } }],
    [candidates, api => api.readCandidates(), 'bank_reconcile_candidates', undefined, { ...candidates, pending: [{ ...candidates.pending[0], requestNo: '', subtitle: '' }] }],
    [mutation, api => api.matchMutation(id, 'EXPENSE', '42'), 'bank_mutation_match', { p_mutation: id, p_kind: 'EXPENSE', p_ref: '42' }],
    [{ ...mutation, status: 'UNMATCHED', matches: [] }, api => api.unmatchMutation(id), 'bank_mutation_unmatch', { p_match: id }],
    [2, api => api.ignoreMutations([id, id], true), 'bank_mutation_ignore', { p_ids: [id, id], p_ignored: true }],
  ];
  for (const [reply, call, name, args, expected = reply] of cases) {
    const h = harness(reply), result = await call(h.api);
    assert.equal(result.error, null, name);
    assert.deepEqual(plain(h.calls), [args === undefined ? { name } : { name, args }]);
    assert.deepEqual(plain(result.data), expected);
  }
});

test('jawaban yang tidak sesuai kontrak tidak dianggap berhasil', async () => {
  for (const item of [{ ...mutation, status: 'COCOK' }, { ...mutation, date: null }, { ...mutation, amount: '1506500' }, { ...mutation, matches: null }, { ...mutation, matches: [{ ...match, kind: 'GAJI' }] }]) {
    const { data, error } = await harness({ items: [item], truncated: false }).api.listMutations();
    assert.deepEqual([data, error?.message], [null, 'Jawaban server tidak terbaca. Muat ulang halaman.']);
  }
  assert.ok((await harness(true).api.ignoreMutations([id], false)).error);
  assert.ok((await harness({ total: 1 }).api.importMutations({ bank: 'BRI', accountNo: '', fileName: 'contoh.csv', rows: [] })).error);
});

test('galat server menjadi kalimat Indonesia, kodenya tetap terbaca, dan galat lain diteruskan', async () => {
  const fail = async (message: string) => (await harness(null, Object.assign(new Error(message), { code: 'P0001' })).api.readCandidates()).error;
  for (const [message, code, sentence] of [
    ['INVALID_INPUT: accountNo', 'INVALID_INPUT', 'Periksa No. Rekening.'], ['INVALID_INPUT: rows', 'INVALID_INPUT', 'Periksa baris mutasi.'], ['INVALID_INPUT', 'INVALID_INPUT', 'Periksa data yang dikirim.'],
    ['NOT_FOUND', 'NOT_FOUND', 'Data tidak ditemukan. Muat ulang halaman.'], ['DASHBOARD_ACCESS_DENIED', 'DASHBOARD_ACCESS_DENIED', 'Tidak ada akses untuk tindakan ini.'],
    ['ALREADY_MATCHED', 'ALREADY_MATCHED', 'Transaksi ini sudah dicocokkan dengan mutasi lain.'], ['DIRECTION_MISMATCH', 'DIRECTION_MISMATCH', 'Arah uang mutasi dan transaksi berbeda.'],
    ['NOT_RECONCILABLE', 'NOT_RECONCILABLE', 'Transaksi ini tidak bisa dicocokkan dengan mutasi bank.'], ['MUTATION_IGNORED', 'MUTATION_IGNORED', 'Mutasi ini ditandai Abaikan. Batalkan tandanya dulu.'],
    ['MUTATION_MATCHED', 'MUTATION_MATCHED', 'Mutasi ini sudah dicocokkan. Lepas pasangannya dulu.'],
  ]) {
    const error = await fail(message);
    assert.deepEqual([error?.message, error?.code], [sentence, code], message);
  }
  assert.deepEqual([(await fail('statement timeout'))?.message, (await fail('statement timeout'))?.code], ['statement timeout', 'P0001']);
});
