import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatDate,formatDateTime,formatDateForFilename} from '../src/lib/dateFormat.ts';

// Tanggal polos dari DB (`date`) harus dibaca apa adanya — tanpa pergeseran zona waktu.
test('formatDate memakai DD/MM/YYYY untuk tanggal polos',()=>{
 assert.equal(formatDate('2026-10-28'),'28/10/2026');
 assert.equal(formatDate('2026-01-05'),'05/01/2026');
 assert.equal(formatDate('2024-02-29'),'29/02/2024');
});

test('formatDate mengonversi timestamp ISO ke tanggal lokal',()=>{
 const local=new Date(2026,9,28,9,30);
 assert.equal(formatDate(local.toISOString()),'28/10/2026');
 assert.equal(formatDate(local),'28/10/2026');
});

test('formatDate mengembalikan em dash untuk nilai kosong atau rusak',()=>{
 assert.equal(formatDate(''),'—');
 assert.equal(formatDate(null),'—');
 assert.equal(formatDate(undefined),'—');
 assert.equal(formatDate('bukan tanggal'),'—');
});

test('formatDate tidak memakai pemisah lain selain garis miring',()=>{
 for(const value of ['2026-10-28','2026-10-28T00:00:00Z']){
  const out=formatDate(value);
  assert.match(out,/^\d{2}\/\d{2}\/\d{4}$/);
  assert.ok(!out.includes('-'),`${out} masih memuat tanda hubung`);
 }
});

test('formatDateTime menambahkan jam HH:mm setelah tanggal',()=>{
 const local=new Date(2026,9,28,14,5);
 assert.equal(formatDateTime(local),'28/10/2026 14:05');
 assert.equal(formatDateTime(''),'—');
 assert.equal(formatDateTime('rusak'),'—');
});

test('formatDateForFilename memakai hari-dulu dengan tanda hubung',()=>{
 assert.equal(formatDateForFilename('2026-10-28'),'28-10-2026');
 assert.ok(!formatDateForFilename().includes('/'),'nama file tidak boleh memuat garis miring');
 assert.match(formatDateForFilename(),/^\d{2}-\d{2}-\d{4}$/);
});
