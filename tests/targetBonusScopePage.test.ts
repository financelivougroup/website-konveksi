import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';

// Tes wiring halaman Target Jahit untuk Bonus Target / cakupan RPC.
// Halaman mengimpor alias `@/`, jadi pengujian ini source-string; perilaku
// murni Bonus Target ada di tests/bonusTarget.test.ts.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = read('src/pages/TargetJahitPage.tsx');
const scopeSvc = read('src/services/targetBonusScope.ts');
const sewingSvc = read('src/services/sewingRecords.ts');

describe('Target Jahit — cakupan Bonus Target & isolasi staf', () => {
  test('RPC target_bonus_scope dipanggil lewat service dan gagal tertutup', () => {
    assert.match(scopeSvc, /supabase\.rpc\('target_bonus_scope'\)/);
    assert.match(scopeSvc, /if \(error\) return \{ data: null, error \}/);
    assert.match(scopeSvc, /team: obj\.team, name, entries, payments/);
    assert.doesNotMatch(scopeSvc, /orangId|from\('profiles'\)/);
  });

  test('halaman memuat scope dulu, me-remount per akun, dan menolak inventory/override', () => {
    assert.match(page, /<TargetJahitPageContent key=\{profile\.id\} profile=\{profile\} access=\{access\} planningAccess=\{planningAccess\} \/>/);
    assert.match(page, /const inventoryDenied = profile\.role === 'inventory';/);
    assert.match(page, /if \(inventoryDenied \|\| access === 'none'\)/);
    assert.match(page, /if \(!canViewTargets \|\| !scope\) return;/);
    assert.match(page, /if \(scopeLoading \|\| scopeError\)/);
    assert.match(page, /scopeError \? <LoadError error=\{scopeError\} onRetry=\{retryScope\} \/>/);
  });

  test('staf non-tim hanya membawa nama sendiri; jahit diambil per pic_penjahit', () => {
    assert.match(page, /team \? sewingRecordSvc\.fetchAll\(\) : sewingRecordSvc\.fetchByPicPenjahit\(ownName\)/);
    assert.match(page, /rawTargets\.filter\(\(row\) => row\.nama\.trim\(\) === ownName\)/);
    assert.match(page, /if \(scope\.team === true\) return items;/);
    assert.match(page, /return scopeName \? items\.filter\(\(row\) => row\.nama\.trim\(\) === scopeName\) : \[\];/);
    assert.match(sewingSvc, /export async function fetchByPicPenjahit/);
    assert.match(sewingSvc, /\.eq\('pic_penjahit', name\)/);
  });

  test('gaji, register, dan settlement tidak difetch untuk staf/tim non-owner', () => {
    assert.match(page, /includeMoney \? expenseSvc\.fetchSalaries\(\) : Promise\.resolve\(\{ data: \[\], error: null \}\)/);
    assert.match(page, /includeMoney \? registerPenjahitSvc\.fetchAll\(\) : Promise\.resolve\(\{ data: \[\], error: null \}\)/);
    assert.match(page, /includeMoney \? fetchStaffSettlements\(\) : Promise\.resolve\(\{ data: \[\], error: null \}\)/);
    assert.match(page, /const includeMoney = canSeeAllStaff;/);
    assert.match(page, /setSettlements\(includeMoney \? penjahitOnly\(settle\.data \?\? \[\]\) : \[\]\)/);
  });

  test('export dijaga sebelum menulis CSV', () => {
    assert.match(page, /if \(!canViewTargets \|\| !scope\) return;\s+if \(scope\.team !== true && !scopeName\) return;/);
  });

  test('tab Utang Staff hilang; Benefit diganti Bonus Target dengan props entries/payments', () => {
    assert.doesNotMatch(page, /utang-staf|Utang Staff/);
    assert.doesNotMatch(page, /tab === 'benefit'/);
    assert.match(page, /type TabKey = 'target' \| 'belum-jahit' \| 'bonus';/);
    assert.match(page, /\{ id: 'bonus', label: 'Bonus Target' \}/);
    assert.match(page, /<BonusTargetPanel entries=\{bonusEntries\} payments=\{bonusPayments\} \/>/);
  });

  test('entries Bonus Target dipetakan dari benefitAmount baris target; nol ikut, gaji tidak', () => {
    assert.match(page, /const month = monthKey\(row\.bulan_tahun\);/);
    assert.match(page, /const rawAmount = Number\(row\.benefitAmount\);/);
    assert.match(page, /out\.push\(\{ staffId: person\.staffId, name, month, amount \}\);/);
    assert.match(page, /if \(fallbackMonth\) \{\s*out\.push\(\{ staffId: person\.staffId, name, month: fallbackMonth, amount: 0 \}\);/);
    assert.doesNotMatch(page, /out\.push\(\{[^}]*salary/);
    assert.match(page, /const allowed = new Set\(scope\.entries\.map\(\(entry\) => entry\.staffId\)\);/);
    assert.match(page, /return scope\.payments\.filter\(\(payment\) => allowed\.has\(payment\.staffId\)\);/);
  });
});
