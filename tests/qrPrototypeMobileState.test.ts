import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  getQrPrototypeSnapshot, publishQrPrototype, qrProductScanIssue, resetQrPrototype, saveQrPrototype,
} from '../src/pages/qrPrototypeMobileState.ts';

beforeEach(resetQrPrototype);

const serial = 'G0005-007';

test('new demo records advance Sewing → Kancing → Finishing exactly once per stage', () => {
  assert.match(qrProductScanIssue(serial, 'kancing') ?? '', /belum selesai jahit/);
  assert.match(saveQrPrototype(serial, 'PNJ-01', 'finishing', 1) ?? '', /belum selesai jahit/);
  assert.equal(saveQrPrototype(serial, 'PNJ-01', 'sewing', 2), undefined);
  assert.match(qrProductScanIssue(serial, 'finishing') ?? '', /belum.*[Kk]ancing/);
  assert.match(saveQrPrototype(serial, 'PNJ-02', 'kancing', 3) ?? '', /Pasangan ditolak/);
  assert.equal(getQrPrototypeSnapshot()[serial]?.kancing, undefined);

  assert.equal(saveQrPrototype(serial, 'PNJ-01', 'kancing', 4), undefined);
  const saved = getQrPrototypeSnapshot();
  assert.equal(saved[serial]?.kancing?.durationSeconds, 4);
  assert.equal(saved[serial]?.sewing.durationSeconds, 2);
  assert.equal(saved[serial]?.tailorId, 'PNJ-01');
  assert.equal(saved[serial]?.finishing, undefined);
  assert.match(saveQrPrototype(serial, 'PNJ-01', 'kancing', 10) ?? '', /Tidak dihitung ulang/);
  publishQrPrototype(serial);
  assert.equal(getQrPrototypeSnapshot(), saved);
  assert.equal(saved[serial]?.published, false);

  assert.equal(saveQrPrototype(serial, 'PNJ-01', 'finishing', 5), undefined);
  assert.equal(getQrPrototypeSnapshot()[serial]?.kancing, saved[serial]?.kancing);
  assert.equal(getQrPrototypeSnapshot()[serial]?.finishing?.durationSeconds, 5);
  publishQrPrototype(serial);
  assert.equal(getQrPrototypeSnapshot()[serial]?.published, true);
});

test('historical demo records stay intact without backfilled Kancing or retroactive scans', () => {
  const snapshot = getQrPrototypeSnapshot();
  assert.equal(snapshot['G0005-005']?.published, true);
  assert.ok(snapshot['G0005-005']?.finishing);
  assert.equal(snapshot['G0005-005']?.kancing, undefined);
  assert.match(saveQrPrototype('G0005-005', 'PNJ-02', 'kancing', 1) ?? '', /sudah.*[Ff]inishing/);
  assert.equal(getQrPrototypeSnapshot(), snapshot);
  assert.equal(qrProductScanIssue('G0005-001', 'kancing'), undefined);
  assert.match(qrProductScanIssue('G0005-001', 'finishing') ?? '', /belum.*[Kk]ancing/);
});
