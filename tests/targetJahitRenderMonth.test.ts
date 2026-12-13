import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { formatMonthYearFromYm, monthKey } from '../src/lib/monthYear.ts';

// RENDER Target Jahit: kolom "Bulan Tahun" menampilkan label Indonesia
// kanonik untuk SEMUA format masukan `bulan_tahun` DB — teks Inggris
// ('November 2026'), kunci 'YYYY-MM' ('2026-11'), dan teks Indonesia
// ('Januari 2026') — lewat helper bersama `formatMonthYearFromYm` (yang kini
// menerima teks bulan via `monthKey`), BUKAN tabel bulan yang diduplikasi
// di halaman. Pencocokan settlement (RPC `month` = 'YYYY-MM') memakai
// `monthKey` di KEDUA sisi; `slice(0,7)` terhadap `bulan_tahun` mentah sudah
// hilang dari TargetJahitPage (teks Inggris tidak pernah cocok dengan
// 'YYYY-MM' lewat potongan 7 karakter pertama).
//
// Tes ini source-string (halaman mengimpor `@/lib/...` sehingga tidak bisa
// diimpor langsung oleh `node --test`), ditambah uji perilaku helper kanonik
// yang benar-benar dipakai halaman. Batas ubah render: `TargetJahitPage.tsx`,
// tabel Detail per Bulan `TargetJahitReportPage.tsx`, dan tes ini.

const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');
const reportPage = readFileSync(
  new URL('../src/components/Laporan/TargetJahitReportPage.tsx', import.meta.url),
  'utf8',
);

test('helper bersama: semua format bulan → label Indonesia kanonik + kunci YYYY-MM', () => {
  assert.equal(formatMonthYearFromYm('November 2026'), 'November 2026', 'teks Inggris tetap, dinormalisasi');
  assert.equal(formatMonthYearFromYm('2026-11'), 'November 2026', 'kunci YYYY-MM → label Indonesia');
  assert.equal(formatMonthYearFromYm('Januari 2026'), 'Januari 2026', 'teks Indonesia tetap');
  assert.equal(formatMonthYearFromYm('May 2026'), 'Mei 2026', 'nama Inggris yang beda ejaan → Indonesia');
  assert.equal(formatMonthYearFromYm(''), '');
  assert.equal(formatMonthYearFromYm('bulan-acak'), '');

  assert.equal(monthKey('November 2026'), '2026-11');
  assert.equal(monthKey('2026-11'), '2026-11');
  assert.equal(monthKey('Januari 2026'), '2026-01');
  assert.equal(monthKey('2026-11-30'), '2026-11');
  assert.equal(monthKey('2026-11-30T08:00:00Z'), '2026-11');
  assert.equal(monthKey('tidak-terbaca'), '');
});

test('renderCell Bulan Tahun: label dinormalisasi via formatMonthYearFromYm (helper bersama)', () => {
  assert.match(page, /import \{ formatMonthYearFromYm, monthKey \} from '@\/lib\/monthYear';/);
  const start = page.indexOf("if (col.key === 'bulanTahun')");
  const cell = page.slice(start, page.indexOf("if (col.key === 'targetCostPosisi')", start));
  assert.match(cell, /const s = String\(v \?\? ''\)\.trim\(\);/);
  assert.match(cell, /return s \? formatMonthYearFromYm\(s\) : <span className="text-gray-300">—<\/span>;/);
  // Halaman TIDAK menduplikasi tabel nama bulan — satu-satunya sumber label
  // adalah helper bersama, jadi 'November' dari sini tidak boleh muncul.
  assert.doesNotMatch(cell, /'Januari'|'Februari'|'Maret'/);
  assert.doesNotMatch(cell, /MONTHS_ID|MONTH_NAMES|MONTH_NUMBER_BY_NAME/);
});

test('pencocokan settlement di TargetJahitPage memakai monthKey di kedua sisi, tanpa slice(0,7) bulan mentah', () => {
  assert.match(page, /const srcMonthKey = monthKey\(src\.bulan_tahun\);/);
  assert.match(
    page,
    /months\.find\(m=>monthKey\(m\.month\)===srcMonthKey\)/,
    'settlement RPC YYYY-MM dicocokkan via monthKey kedua sisi',
  );
  assert.match(
    page,
    /enrichDetails\(myDetails, sewing, src\.nama, srcMonthKey, workOrderDesign\)/,
    'rincian desain memakai kunci yang sama',
  );
  // Tidak ada potongan 7 karakter terhadap bulan mentah yang tersisa:
  // bentuk lama `m.month.slice(0,7)===src.bulan_tahun` TIDAK boleh kembali,
  // dan tidak ada `=== ...bulan_tahun` / `bulan_tahun ===` mentah lain.
  assert.doesNotMatch(page, /\.month\.slice\(0,\s*7\)/);
  assert.doesNotMatch(page, /bulan_tahun\)\s*===|===\s*[\w.]*bulan_tahun/);
});

test('pencarian Target memakai label kanonik + monthKey, bukan teks bulan mentah', () => {
  assert.match(page, /formatMonthYearFromYm\(String\(d\.bulan_tahun \?\? ''\)\)/);
  assert.match(page, /monthKey\(String\(d\.bulan_tahun \?\? ''\)\)/);
  // Judul dialog detail juga label Indonesia kanonik (bukan teks DB mentah).
  assert.match(page, /\{formatMonthYearFromYm\(src\.bulan_tahun\)\}/);
});

test('laporan: tabel Detail per Bulan terbaru dulu (urutan lib), grafik kronologis menaik', () => {
  // Kontrak lib (`targetJahitReport.ts`): `buildPenjahitMonthRows` mengembalikan
  // TERBARU DULU. Halaman harus menampilkannya apa adanya di tabel, dan mengirim
  // salinan `kronologisMenaik` ke grafik — bukan membalik dua kali.
  assert.match(reportPage, /const chartPenjahitMonths = useMemo\(\(\) => kronologisMenaik\(penjahitMonths\), \[penjahitMonths\]\);/);
  assert.match(reportPage, /<TargetRealisasiChart months=\{chartPenjahitMonths\} mode=\{modePcs\}/);
  assert.match(reportPage, /<TargetRealisasiChart months=\{chartMonths\} mode=\{modePcs\}/);
  assert.match(reportPage, /<CostRealisasiChart months=\{chartMonths\} mode=\{modeCost\}/);
  // Sel tabel Detail per Bulan membaca `penjahitMonths` (urutan lib), bukan
  // salinan grafik. Titik awal = heading JSX-nya, bukan komentar di atas
  // `chartPenjahitMonths` yang juga menyebut frasa yang sama.
  const detailStart = reportPage.indexOf('Detail per Bulan{selectedPenjahit');
  assert.ok(detailStart > -1, 'seksi Detail per Bulan ada');
  const tbody = reportPage.slice(detailStart, detailStart + 4000);
  assert.match(tbody, /penjahitMonths\.map\(\(m, i\) =>/);
  assert.doesNotMatch(tbody, /chartPenjahitMonths\.map/);
  // Tidak ada definisi ulang lokal `penjahitMonthsTable`/`penjahitMonthsChart`
  // ([...].reverse()) yang bisa membalik lagi urutan lib.
  assert.doesNotMatch(reportPage, /penjahitMonthsTable|penjahitMonthsChart/);
  assert.doesNotMatch(reportPage, /\.\.\.penjahitMonths\]\.reverse\(\)|\[\.\.\.months\]\.reverse\(\)/);
});
