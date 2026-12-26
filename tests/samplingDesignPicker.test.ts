import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Design } from '../src/lib/designRegister.ts';
import { createDesignPreview, filterDesignGroups, groupDesigns, registeredDesign } from '../src/lib/samplingDesign.ts';
import type { SamplingRequest } from '../src/types/sampling.ts';

const request = (id: string, sampleCode: string, product: string, clientId = '1') =>
  ({ id, sampleCode, product, clientId, attempts: [] }) as unknown as SamplingRequest;
const design = (id: number, sampleCode: string, product: string, clientId = 1, sharedFrom: string | null = null) =>
  ({ id, sampleCode, product, clientId, sharedFrom }) as unknown as Design;

const requests = [
  request('a11', 'SMPL_LVU-01_AT-11', 'Pleats Pants'),
  request('t2', 'SMPL_LVU-20_AT-2', 'Tee Top'),
  request('a4', 'SMPL_LVU-01_AT-4', 'Pleats Pants'),
  request('b10', 'SMPL_LVU-06_AT-10', 'Boatneck Boxy'),
  request('a21', 'SMPL_LVU-01_AT-21', 'Pleats Pants'),
  request('b2', 'SMPL_LVU-06_AT-2', 'Boatneck Boxy'),
  request('a7', 'SMPL_LVU-01_AT-7', 'Pleats Pants'),
  request('t1', 'SMPL_LVU-20_AT-1', 'Tee Top'),
];

test('designs are listed once per product A-Z with attempts from first to latest', () => {
  const groups = groupDesigns(requests, [], '1');
  assert.deepEqual(groups.map(group => group.product), ['Boatneck Boxy', 'Pleats Pants', 'Tee Top']);
  assert.deepEqual(groups[1].attempts.map(attempt => attempt.sampleCode),
    ['SMPL_LVU-01_AT-4', 'SMPL_LVU-01_AT-7', 'SMPL_LVU-01_AT-11', 'SMPL_LVU-01_AT-21']);
  assert.deepEqual(groups[0].attempts.map(attempt => attempt.id), ['b2', 'b10']);
});

test('grouping follows the design code, not the name, and shows the latest name', () => {
  const groups = groupDesigns([
    request('1', 'SMPL_CSC-20_AT-1', ' Petal  Top'),
    request('2', 'SMPL_CSC-20_AT-3', 'Petal Bloom Top '),
    request('3', 'SMPL_CSC-21_AT-1', 'Petal Bloom Top'),
  ], [], '1');
  assert.deepEqual(groups.map(group => [group.code, group.product, group.attempts.length]),
    [['SMPL_CSC-20', 'Petal Bloom Top', 2], ['SMPL_CSC-21', 'Petal Bloom Top', 1]]);
});

test('legacy AD codes join their SMPL design and codes without an attempt go last', () => {
  const groups = groupDesigns([
    request('plain', 'SMPL_LVU-09', 'Linen Pants'),
    request('new', 'SMPL_LVU-09_AT-2', 'Linen Pants'),
    request('old', 'AD_LVU-09_AT-1', 'Linen Pants'),
  ], [], '1');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].attempts.map(attempt => attempt.id), ['old', 'new', 'plain']);
});

test('Register designs appear once, only when they have no attempt yet', () => {
  const groups = groupDesigns(requests, [design(-3, 'AD_LVU-01', 'Pleats'), design(-4, 'SMPL_LVU-30', 'Aruna Top'), design(-5, 'SMPL_LVU-31', 'Foreign', 2)], '1');
  assert.deepEqual(groups.map(group => [group.product, group.registerId]),
    [['Aruna Top', '-4'], ['Boatneck Boxy', null], ['Pleats Pants', null], ['Tee Top', null]]);
});

test("another client's samples never appear", () => {
  assert.deepEqual(groupDesigns([request('x', 'SMPL_CSC-01_AT-1', 'Peplum Top', '2')], [], '1'), []);
});

test('a borrowed Register row is never a design of that client nor a revision, but still supplies the photo', () => {
  const borrowed = design(30, 'SMPL_CSC-04', 'Satin Pants', 1, 'Cassca');
  const owner = design(11, 'SMPL_CSC-04', 'Satin Pants', 2);
  const rows = [borrowed, owner];
  assert.deepEqual(groupDesigns([], rows, '1'), []);
  assert.deepEqual(groupDesigns([], rows, '2').map(group => group.registerId), ['11']);
  // Nama yang sama di Livou tetap sample baru; di pemiliknya tetap revisi.
  assert.deepEqual(createDesignPreview(rows, [], '1', 'Satin Pants'), { version: 1 });
  assert.equal(createDesignPreview(rows, [], '2', 'satin  pants').register, owner);
  assert.equal(registeredDesign(rows, { clientId: '1', sampleCode: 'SMPL_CSC-04_AT-11' }), borrowed);
  assert.equal(registeredDesign(rows, { clientId: '2', sampleCode: 'SMPL_CSC-04_AT-11' }), owner);
});

test('search matches the product name or the workcode', () => {
  const groups = groupDesigns(requests, [design(-4, 'SMPL_LVU-30', 'Aruna Top')], '1');
  const byName = filterDesignGroups(groups, 'PLEATS');
  assert.deepEqual(byName.map(group => [group.product, group.attempts.length, group.byCode]), [['Pleats Pants', 4, false]]);
  const byCode = filterDesignGroups(groups, 'at-2');
  assert.deepEqual(byCode.map(group => [group.product, group.attempts.map(attempt => attempt.sampleCode), group.byCode]), [
    ['Boatneck Boxy', ['SMPL_LVU-06_AT-2'], true],
    ['Pleats Pants', ['SMPL_LVU-01_AT-21'], true],
    ['Tee Top', ['SMPL_LVU-20_AT-2'], true],
  ]);
  assert.deepEqual(filterDesignGroups(groups, 'lvu-30').map(group => group.registerId), ['-4']);
  assert.deepEqual(filterDesignGroups(groups, 'tidak ada'), []);
  assert.equal(filterDesignGroups(groups, '  ').length, 4);
});
