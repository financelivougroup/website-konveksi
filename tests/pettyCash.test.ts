import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAdvanceTopup, canRejectTopup, currentPeriod, monthRows, topupColumns, topupStages, walletBalance, type TopupStatus } from '../src/lib/pettyCash.ts';
import type { CashOverview } from '../src/services/pettyCash.ts';

const wallet = 'saldo-shopee', other = 'deposit-cash';
const balance = (period: string, endingBalance: number, accountId = wallet) => ({
  id: `${accountId}-${period}`, accountId, period, endingBalance, note: '', hasProof: true, revision: 0, recordedBy: 'Finance Contoh', recordedAt: '2026-12-01T00:00:00Z',
});
const topup = (period: string, amount: number, status: TopupStatus, accountId = wallet) => ({ accountId, period, amount, status }) as CashOverview['topups'][number];
const spend = (period: string, total: number, accountId = wallet) => ({ accountId, period, total, count: 1 });
const rows = (data: Partial<CashOverview>, current = '2026-12') => monthRows({ balances: [], topups: [], spend: [], ...data }, wallet, current);
const figures = (data: Partial<CashOverview>, current?: string) => rows(data, current)
  .map(row => [row.period, row.opening, row.topup, row.spent, row.expected, row.recorded, row.difference]);

test('saldo awal = saldo akhir bulan sebelumnya; selisih = dicatat dikurangi menurut data', () => {
  assert.deepEqual(figures({
    balances: [balance('2026-11', 3_000_000), balance('2026-12', 7_400_000), balance('2026-11', 99, other)],
    topups: [topup('2026-12', 7_000_000, 'PAID'), topup('2026-12', 55, 'PAID', other)],
    spend: [spend('2026-12', 2_500_000), spend('2026-11', 400_000), spend('2026-12', 77, other)],
  }), [
    ['2026-12', 3_000_000, 7_000_000, 2_500_000, 7_500_000, 7_400_000, -100_000],
    ['2026-11', null, 0, 400_000, null, 3_000_000, null],
  ]);
});

test('bulan sebelumnya belum ditutup: saldo awal null, bukan 0, dan bulan kosongnya tetap tampil', () => {
  assert.deepEqual(figures({ balances: [balance('2026-10', 1_000_000)], spend: [spend('2026-12', 50_000)] }), [
    ['2026-12', null, 0, 50_000, null, null, null],
    ['2026-11', 1_000_000, 0, 0, 1_000_000, null, null],
    ['2026-10', null, 0, 0, null, 1_000_000, null],
  ]);
  // Januari mengambil saldo Desember tahun sebelumnya. Saldo tercatat 0 tetap angka, bukan kosong.
  assert.deepEqual(figures({ balances: [balance('2026-12', 0)], spend: [spend('2027-01', 10_000)] }, '2027-01')[0],
    ['2027-01', 0, 0, 10_000, -10_000, null, null]);
});

test('top up dihitung sejak dibayar, menurut bulannya', () => {
  const statuses: [TopupStatus, number][] = [['SUBMITTED', 1], ['APPROVED', 10], ['PAID', 100], ['RECEIVED', 1000], ['VALIDATED', 10_000], ['REJECTED', 100_000]];
  assert.deepEqual(rows({ topups: [...statuses.map(([status, amount]) => topup('2026-12', amount, status)), topup('2026-11', 5, 'PAID')] })
    .map(row => [row.period, row.topup]), [['2026-12', 11_100], ['2026-11', 5]]);
});

test('bulan berjalan selalu ada, labelnya Indonesia, dan catatan lama yang salah tahun tidak membuat ribuan baris', () => {
  assert.deepEqual(rows({}).map(row => [row.period, row.label, row.balance]), [['2026-12', 'Desember 2026', null]]);
  const strange = rows({ spend: [spend('0026-12', 1000), spend('2026-12', 1000)] });
  assert.ok(strange.length < 130, `${strange.length} baris`);
  assert.equal(strange.at(-1)?.period, '0026-12');
  assert.equal(rows({ balances: [balance('2026-11', 5)] })[1].balance?.id, `${wallet}-2026-11`);
});

test('kartu dompet: saldo dicatat bulan terbaru, lalu menurut data, lalu tidak diketahui', () => {
  const november = balance('2026-11', 3_000_000), used = [spend('2026-12', 500_000)];
  assert.equal(walletBalance(rows({ balances: [november, balance('2026-12', 2_450_000)], spend: used })), 2_450_000);
  assert.equal(walletBalance(rows({ balances: [november], spend: used })), 2_500_000);
  assert.equal(walletBalance(rows({ spend: used })), null);
  assert.equal(walletBalance(rows({})), null);
  // Awal bulan baru yang masih kosong tidak menghapus angka bulan lalu.
  assert.equal(walletBalance(rows({ balances: [november], spend: used }, '2027-01')), 2_500_000);
  // Saldo lama tidak dipakai bila sesudahnya ada pemakaian yang saldo awalnya tidak diketahui.
  assert.equal(walletBalance(rows({ balances: [november], spend: [spend('2027-01', 1)] }, '2027-01')), null);
});

test('tahap top up, kolom papan, langkah berikutnya, dan bukti sama dengan tabel rancangan', () => {
  assert.deepEqual(topupColumns.map(status => [status, topupStages[status].label, topupStages[status].next, topupStages[status].proof]), [
    ['SUBMITTED', 'Review Approval', 'APPROVED', null],
    ['APPROVED', 'Awaiting Payment', 'PAID', 'payment'],
    ['PAID', 'Receive Confirmation', 'RECEIVED', 'receipt'],
    ['RECEIVED', 'Data Verification', 'VALIDATED', null],
    ['VALIDATED', 'Selesai', null, null],
  ]);
  assert.deepEqual([topupStages.REJECTED.next, topupStages.REJECTED.proof], [null, null]);
});

test('siapa boleh melangkah dan menolak per tahap', () => {
  // [melangkah, menolak]; "pengaju" = akun yang mengajukan, apa pun perannya di antara Owner dan Finance.
  const allowed: Record<TopupStatus, [string[], string[]]> = {
    SUBMITTED: [['owner', 'owner pengaju'], ['owner', 'owner pengaju']],
    APPROVED: [['owner', 'owner pengaju'], ['owner', 'owner pengaju']],
    PAID: [['finance', 'finance pengaju', 'owner pengaju'], ['owner', 'finance', 'finance pengaju', 'owner pengaju']],
    RECEIVED: [['finance', 'finance pengaju'], ['finance', 'finance pengaju']],
    VALIDATED: [[], []],
    REJECTED: [[], []],
  };
  for (const [status, [advance, reject]] of Object.entries(allowed) as [TopupStatus, [string[], string[]]][]) {
    for (const role of ['owner', 'finance', 'inventory', 'supervisor', 'staff'] as const) for (const own of [false, true]) {
      const who = own ? `${role} pengaju` : role, viewer = { id: 'saya', role }, row = { status, submittedById: own ? 'saya' : 'orang lain' };
      assert.equal(canAdvanceTopup(row, viewer), advance.includes(who), `${who} melangkah dari ${status}`);
      assert.equal(canRejectTopup(row, viewer), reject.includes(who), `${who} menolak ${status}`);
    }
  }
});

test('bulan berjalan menurut Asia/Jakarta', () => {
  assert.equal(currentPeriod(new Date('2026-12-31T16:59:59Z')), '2026-12');
  assert.equal(currentPeriod(new Date('2026-12-31T17:00:00Z')), '2027-01');
});
