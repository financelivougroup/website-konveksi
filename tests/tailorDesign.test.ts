import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PHOTO_BYTES,
  canRegisterDesign,
  displayName,
  filterRecords,
  formatDate,
  initials,
  isIsoDate,
  jpegBytes,
  latestFor,
  sortRecords,
  statusCounts,
  todayIso,
  validateFeedback,
  validateNote,
  validatePhotoList,
  type TailorDesignRecord,
} from '../src/components/TailorDesign/model.ts';

function jpegOf(decodedBytes: number): string {
  const padding = (3 - (decodedBytes % 3)) % 3;
  const length = Math.ceil(decodedBytes / 3) * 4;
  return `data:image/jpeg;base64,${'A'.repeat(length - padding)}${'='.repeat(padding)}`;
}

function record(overrides: Partial<TailorDesignRecord> = {}): TailorDesignRecord {
  return {
    id: crypto.randomUUID(),
    tailorId: 1,
    tailor: 'Asni',
    designKey: 'd1',
    product: 'Mii Pants',
    brand: 'Cassca',
    testDate: '2026-12-20',
    qty: 3,
    note: '',
    status: 'pending',
    feedback: '',
    reviewer: null,
    reviewedAt: null,
    photoCount: 2,
    ...overrides,
  };
}

test('design display name uses the optional version only when present', () => {
  assert.equal(displayName({ product: 'Mii Pants' }), 'Mii Pants');
  assert.equal(displayName({ product: 'Mii Pants', version: 2 }), 'Mii Pants · V2');
  assert.equal(displayName({ product: 'Mii Pants', version: null }), 'Mii Pants');
  assert.equal(initials('Mii Pants'), 'MP');
});

test('records sort latest first and filter by tailor, product, brand and version', () => {
  const older = record({ id: 'a', testDate: '2026-12-18' });
  const newer = record({ id: 'b', testDate: '2026-12-23', product: 'Lily Dress', brand: 'Jojocara', version: 3 });
  const sameDay = record({ id: 'c', testDate: '2026-12-23', tailorId: 2, tailor: 'Rina' });
  const sorted = sortRecords([older, sameDay, newer]);
  assert.deepEqual(sorted.map((item) => item.id), ['c', 'b', 'a']);
  assert.deepEqual(filterRecords(sorted, { query: 'lily' }).map((item) => item.id), ['b']);
  assert.deepEqual(filterRecords(sorted, { query: 'V3' }).map((item) => item.id), ['b']);
  assert.deepEqual(filterRecords(sorted, { query: 'jojocara rina' }), []);
  assert.deepEqual(filterRecords(sorted, { tailorId: 2 }).map((item) => item.id), ['c']);
  assert.equal(filterRecords(sorted, { query: '  ' }).length, 3);
});

test('latest per tailor and design controls retest eligibility', () => {
  const rejected = record({ id: 'r1', testDate: '2026-12-19', status: 'rejected' });
  const approved = record({ id: 'a1', testDate: '2026-12-21', status: 'approved' });
  const pending = record({ id: 'p1', testDate: '2026-12-23', status: 'pending' });
  const otherDesign = record({ id: 'x', designKey: 'd2', testDate: '2026-12-24', status: 'rejected' });
  const rows = [pending, approved, rejected, otherDesign];
  assert.equal(latestFor(rows, 1, 'd1')?.id, 'p1');
  assert.equal(latestFor(rows, 1, 'd2')?.id, 'x');
  assert.equal(canRegisterDesign(rows, 1, 'd1'), false);
  assert.equal(canRegisterDesign(rows, 1, 'd2'), true);
  assert.equal(canRegisterDesign([approved], 1, 'd1'), false);
  assert.equal(canRegisterDesign([rejected], 1, 'd1'), true);
  assert.equal(canRegisterDesign([], 1, 'd1'), true);
  assert.deepEqual(statusCounts(rows), { all: 4, pending: 1, approved: 1, rejected: 2 });
});

test('dates are formatted like the approved prototype and reject impossible days', () => {
  assert.equal(formatDate('2026-12-23'), '23 Des 2026');
  assert.equal(formatDate('2026-12-23T08:15:00Z'), '23 Des 2026');
  assert.equal(formatDate(''), '');
  assert.equal(isIsoDate('2026-12-23'), true);
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isIsoDate('23-12-2026'), false);
  assert.equal(todayIso(new Date(2026, 11, 23, 9, 30)), '2026-12-23');
});

test('photo validation enforces 1-6 distinct JPEGs at 350 KiB decoded each', () => {
  const small = jpegOf(1000);
  const other = jpegOf(2000);
  assert.equal(jpegBytes(small), 1000);
  assert.equal(jpegBytes('data:image/png;base64,AAAA'), null);
  assert.equal(jpegBytes('data:image/jpeg;base64,AAA'), null);
  assert.equal(jpegBytes('data:image/jpeg;base64,!!!!'), null);
  assert.deepEqual(validatePhotoList([small, other]), [small, other]);
  assert.deepEqual(validatePhotoList([small]), [small], 'satu foto cukup');
  assert.throws(() => validatePhotoList([]), /1 sampai 6/);
  assert.throws(() => validatePhotoList(Array.from({ length: 7 }, (_, index) => jpegOf(1000 + index))), /1 sampai 6/);
  assert.throws(() => validatePhotoList([small, small]), /berbeda/);
  assert.throws(() => validatePhotoList([small, 'data:image/png;base64,AAAA']), /JPEG/);
  assert.equal(jpegBytes(jpegOf(MAX_PHOTO_BYTES)), MAX_PHOTO_BYTES);
  assert.doesNotThrow(() => validatePhotoList([jpegOf(MAX_PHOTO_BYTES), other]));
  assert.throws(() => validatePhotoList([jpegOf(MAX_PHOTO_BYTES + 1), other]), /350 KB/);
});

test('notes and feedback allow 1000 characters and trim the stored text', () => {
  assert.equal(validateNote('  lipatan rapi  '), 'lipatan rapi');
  assert.equal(validateNote('a'.repeat(1000)).length, 1000);
  assert.throws(() => validateNote('a'.repeat(1001)), /1000 karakter/);
  assert.equal(validateFeedback(''), '');
  assert.throws(() => validateFeedback('a'.repeat(1001)), /1000 karakter/);
  assert.throws(() => validateNote(null), /tidak valid/);
});
