import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDiscussionTime,
  initials,
  searchDiscussions,
} from '../src/lib/productionDiscussion.ts';
import type { DiscussionStage, ProductionDiscussion } from '../src/types/pipeline.ts';

function message(
  id: string,
  body: string,
  author = 'Shinta Nuraini',
  stage: DiscussionStage = 'general',
): ProductionDiscussion {
  return {
    id,
    productNote: 'PDFF_CSC-PNT-03_B-00_PRD',
    stage,
    author,
    authorRole: 'owner',
    body,
    createdAt: '2026-11-04T02:15:00.000Z',
  };
}

const thread = [
  message('1', 'Cutting 40 pcs Chocolate selesai', 'Shinta Nuraini'),
  message('2', 'Jahit baru 12 dari 40', 'Rina Wulandari', 'sewing'),
  message('3', 'Client minta foto progres', 'Shinta Nuraini'),
];

test('kata kunci kosong mengembalikan seluruh pesan', () => {
  assert.deepEqual(searchDiscussions(thread, '').map((m) => m.id), ['1', '2', '3']);
  assert.deepEqual(searchDiscussions(thread, '   ').map((m) => m.id), ['1', '2', '3']);
});

test('pencarian mencocokkan isi pesan tanpa membedakan huruf besar/kecil', () => {
  assert.deepEqual(searchDiscussions(thread, 'jahit').map((m) => m.id), ['2']);
  assert.deepEqual(searchDiscussions(thread, 'JAHIT').map((m) => m.id), ['2']);
  assert.deepEqual(searchDiscussions(thread, 'foto progres').map((m) => m.id), ['3']);
});

test('pencarian juga mencocokkan nama penulis', () => {
  assert.deepEqual(searchDiscussions(thread, 'rina').map((m) => m.id), ['2']);
  assert.deepEqual(searchDiscussions(thread, 'Nuraini').map((m) => m.id), ['1', '3']);
});

test('kata kunci tanpa hasil mengembalikan array kosong', () => {
  assert.deepEqual(searchDiscussions(thread, 'kancing'), []);
});

test('spasi di awal/akhir kata kunci diabaikan', () => {
  assert.deepEqual(searchDiscussions(thread, '  cutting  ').map((m) => m.id), ['1']);
});

test('pencarian tidak mengubah array sumber', () => {
  const before = thread.map((m) => m.id);
  searchDiscussions(thread, 'jahit');
  assert.deepEqual(thread.map((m) => m.id), before);
});

test('inisial memakai huruf awal kata pertama dan terakhir', () => {
  assert.equal(initials('Shinta Nuraini'), 'SN');
  assert.equal(initials('Rina Wulandari Putri'), 'RP');
  assert.equal(initials('  budi   santoso  '), 'BS');
});

test('inisial aman untuk satu kata dan nama kosong', () => {
  assert.equal(initials('Shinta'), 'SH');
  assert.equal(initials(''), '?');
  assert.equal(initials('   '), '?');
});

test('waktu pesan tidak valid ditampilkan sebagai string kosong', () => {
  assert.equal(formatDiscussionTime('bukan tanggal'), '');
  assert.notEqual(formatDiscussionTime('2026-11-04T02:15:00.000Z'), '');
});
