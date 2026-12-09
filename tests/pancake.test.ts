import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeSyncAge,
  isSyncHealthy,
  PANCAKE_REFRESH_MS,
  PANCAKE_STALE_AFTER_MS,
} from '../src/lib/pancake.ts';

const NOW = Date.parse('2026-12-09T10:00:00.000Z');
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

test('halaman menyegarkan data tiap 30 detik dan menoleransi satu siklus sync terlewat', () => {
  assert.equal(PANCAKE_REFRESH_MS, 30_000);
  assert.equal(PANCAKE_STALE_AFTER_MS, 5 * 60_000);
});

test('describeSyncAge memakai bahasa manusia tanpa membulatkan ke bawah terlalu jauh', () => {
  assert.equal(describeSyncAge(null, NOW), null);
  assert.equal(describeSyncAge('bukan-tanggal', NOW), null);
  assert.equal(describeSyncAge(ago(20), NOW), 'baru saja');
  assert.equal(describeSyncAge(ago(90), NOW), '1 menit lalu');
  assert.equal(describeSyncAge(ago(59 * 60), NOW), '59 menit lalu');
  assert.equal(describeSyncAge(ago(3 * 3600), NOW), '3 jam lalu');
  assert.equal(describeSyncAge(ago(2 * 86400), NOW), '2 hari lalu');
  // Jam browser bisa sedikit mendahului server; jangan tampilkan umur negatif.
  assert.equal(describeSyncAge(new Date(NOW + 30_000).toISOString(), NOW), 'baru saja');
});

test('badge hijau hanya untuk status ok yang masih segar', () => {
  assert.equal(isSyncHealthy({ status: 'ok', lastSyncedAt: ago(60) }, NOW), true);
  assert.equal(isSyncHealthy({ status: 'ok', lastSyncedAt: ago(5 * 60) }, NOW), true);
  assert.equal(isSyncHealthy({ status: 'ok', lastSyncedAt: ago(6 * 60) }, NOW), false);
  assert.equal(isSyncHealthy({ status: 'error', lastSyncedAt: ago(30) }, NOW), false);
  assert.equal(isSyncHealthy({ status: 'unknown', lastSyncedAt: null }, NOW), false);
  assert.equal(isSyncHealthy({ status: 'ok', lastSyncedAt: null }, NOW), false);
  assert.equal(isSyncHealthy({ status: 'ok', lastSyncedAt: 'bukan-tanggal' }, NOW), false);
});
