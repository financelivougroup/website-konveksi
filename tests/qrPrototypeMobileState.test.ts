import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  getQrPrototypeSnapshot, publishQrPrototype, qrProductScanIssue, resetQrPrototype, saveQrPrototype,
} from '../src/pages/qrPrototypeMobileState.ts';

beforeEach(resetQrPrototype);

const serial = 'G0005-007';

test('new demo records advance Sewing → Finishing exactly once per stage', () => {
  assert.match(qrProductScanIssue(serial, 'finishing') ?? '', /belum selesai jahit/);
  assert.match(saveQrPrototype(serial, 'PNJ-01', 'finishing', 1) ?? '', /belum selesai jahit/);
  assert.equal(saveQrPrototype(serial, 'PNJ-01', 'sewing', 2), undefined);
  assert.match(saveQrPrototype(serial, 'PNJ-02', 'finishing', 3) ?? '', /Pasangan ditolak/);
  assert.equal(getQrPrototypeSnapshot()[serial]?.finishing, undefined);

  const afterSewing = getQrPrototypeSnapshot();
  assert.equal(afterSewing[serial]?.sewing.durationSeconds, 2);
  assert.equal(afterSewing[serial]?.tailorId, 'PNJ-01');
  assert.equal(afterSewing[serial]?.finishing, undefined);
  publishQrPrototype(serial);
  assert.equal(getQrPrototypeSnapshot(), afterSewing);
  assert.equal(afterSewing[serial]?.published, false);

  assert.equal(saveQrPrototype(serial, 'PNJ-01', 'finishing', 5), undefined);
  const saved = getQrPrototypeSnapshot();
  assert.equal(saved[serial]?.finishing?.durationSeconds, 5);
  assert.equal(saved[serial]?.sewing.durationSeconds, 2);
  assert.equal(saved[serial]?.tailorId, 'PNJ-01');
  assert.match(saveQrPrototype(serial, 'PNJ-01', 'finishing', 10) ?? '', /Tidak dihitung ulang/);
  publishQrPrototype(serial);
  assert.equal(getQrPrototypeSnapshot()[serial]?.published, true);
});

test('historical demo records stay intact without retroactive scans', () => {
  const snapshot = getQrPrototypeSnapshot();
  assert.equal(snapshot['G0005-005']?.published, true);
  assert.ok(snapshot['G0005-005']?.finishing);
  assert.match(saveQrPrototype('G0005-005', 'PNJ-02', 'finishing', 1) ?? '', /sudah tersimpan|Tidak dihitung ulang/);
  assert.equal(getQrPrototypeSnapshot(), snapshot);
  // G0005-001 has only Sewing; Finishing is now the next stage and allowed.
  assert.equal(qrProductScanIssue('G0005-001', 'finishing'), undefined);
  assert.equal(saveQrPrototype('G0005-001', 'PNJ-01', 'finishing', 1), undefined);
});
