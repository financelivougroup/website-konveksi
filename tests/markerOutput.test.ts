import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  markerOutputRows,
  markerOutputTotals,
  remnantColors,
  roundTo2,
  METRES_PER_YARD,
} from '../src/lib/markerOutput.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const component = read('components/Production/MarkerOutput.tsx');
const panel = read('components/Production/PreparationPanel.tsx');
const photoCard = read('components/Production/MarkerPhotoCard.tsx');

const plans = [
  { variationId: 'v-black-m', color: 'Black', size: 'M', plannedQuantity: 20 },
  { variationId: 'v-black-l', color: 'Black', size: 'L', plannedQuantity: 38 },
  { variationId: 'v-ivory-m', color: 'Ivory', size: 'M', plannedQuantity: 40 },
];

test('output rows use pcs × metres/piece and metres × 1.0936, rounded to 2 decimals', () => {
  const rows = markerOutputRows(plans, 1.38125);
  assert.deepEqual(rows.map(row => [row.color, row.size, row.pcs, row.metresPerPiece, row.yardsPerPiece, row.metres, row.yards]), [
    ['Black', 'M', 20, 1.38, 1.51, 27.63, 30.22],
    ['Black', 'L', 38, 1.38, 1.51, 52.49, 57.4],
    ['Ivory', 'M', 40, 1.38, 1.51, 55.25, 60.42],
  ]);
  // Per-pcs mengikuti rantai pembulatan yang sama: meter dari rate yang
  // dibulatkan, yard dari meter per-pcs yang sudah dibulatkan.
  for (const row of rows) {
    assert.equal(row.metresPerPiece, roundTo2(1.38125));
    assert.equal(row.yardsPerPiece, roundTo2(row.metresPerPiece * METRES_PER_YARD));
  }
  // Yard diturunkan dari meter yang tampil, bukan dari nilai mentah.
  for (const row of rows) assert.equal(row.yards, roundTo2(row.metres * METRES_PER_YARD));
  assert.equal(METRES_PER_YARD, 1.0936);
});

test('footer totals sum pcs, the displayed metres, and yards', () => {
  const rows = markerOutputRows(plans, 1.38125);
  assert.deepEqual(markerOutputTotals(rows), { pcs: 98, metres: 135.37, yards: 148.04 });
  assert.deepEqual(markerOutputTotals([]), { pcs: 0, metres: 0, yards: 0 });
});

test('screenshot sanity: 94 pcs at the per-piece rate produces 117.97 m', () => {
  // Rate dari screenshot user: 117,97 m ÷ 94 pcs = 1,255 m/pcs.
  const rate = 117.97 / 94;
  const rows = markerOutputRows([
    { variationId: 'v-linen-white', color: 'Linen White', size: 'L', plannedQuantity: 94 },
    { variationId: 'v-midnight-black', color: 'Midnight Black', size: 'L', plannedQuantity: 174 },
  ], rate);
  assert.deepEqual(rows.map(row => [row.color, row.pcs, row.metres, row.yards]), [
    ['Linen White', 94, 117.97, 129.01],
    ['Midnight Black', 174, 218.37, 238.81],
  ]);
  for (const row of rows) {
    assert.equal(row.metresPerPiece, roundTo2(rate));
    assert.equal(row.yardsPerPiece, roundTo2(roundTo2(rate) * METRES_PER_YARD));
  }
  assert.deepEqual(markerOutputTotals(rows), { pcs: 268, metres: 336.34, yards: 367.82 });
});

test('rows without a usable marker or qty are not invented', () => {
  assert.deepEqual(markerOutputRows(plans, 0), []);
  assert.deepEqual(markerOutputRows(plans, Number.NaN), []);
  assert.deepEqual(markerOutputRows([{ ...plans[0], plannedQuantity: null }], 1.4), []);
  assert.deepEqual(markerOutputRows([{ ...plans[0], plannedQuantity: -1 }], 1.4), []);
  assert.equal(markerOutputRows(plans, 1.4).length, 3);
});

test('sisa kain lists each trimmed color once, in plan order', () => {
  assert.deepEqual(remnantColors([
    { variationId: 'a', color: ' Black ', size: 'M', plannedQuantity: 1 },
    { variationId: 'b', color: 'Black', size: 'L', plannedQuantity: 1 },
    { variationId: 'c', color: 'Ivory', size: 'M', plannedQuantity: 1 },
    { variationId: 'd', color: '  ', size: 'M', plannedQuantity: 1 },
    { variationId: 'e', color: null, size: 'M', plannedQuantity: 1 },
    { variationId: 'f', color: 'Ivory', size: 'L', plannedQuantity: 1 },
  ]), ['Black', 'Ivory']);
});

test('output table waits for a saved gelar while sisa kain stays available', () => {
  const body = component.split('export function MarkerOutput')[1];
  assert.match(body, /const hasGelar = typeof metresPerPiece === 'number' && Number\.isFinite\(metresPerPiece\) && metresPerPiece > 0/);
  // Guard hanya menahan render bila belum ada gelar DAN tidak ada warna rencana.
  assert.match(body, /if \(!hasGelar && colors\.length === 0\) return null;/);
  // Tanpa gelar tabel dibiarkan kosong: tidak ada angka palsu dan tidak ada
  // kartu/placeholder "belum ada gelar" (permintaan user).
  assert.doesNotMatch(body, /Belum ada gelar|Simpan gelar kain/);
  assert.doesNotMatch(body, />Gelar</, 'kartu GELAR dihapus dari Output per design');
  assert.match(body, /\{rows\.map\(row => <TableRow key=\{row\.variationId\}>/);
  assert.ok(body.indexOf('Output per design') < body.indexOf('Foto | Sisa kain'));
  // Kolom TTD dihapus dari output per design.
  assert.doesNotMatch(body, /<TableHead>TTD<\/TableHead>/);
  assert.doesNotMatch(body, /finalizedAt/);
});

test('output table shows per-piece consumption between Pcs and the totals, plus footer yards', () => {
  const body = component.split('export function MarkerOutput')[1];
  // Header per-pcs wajib ada, dan urutannya: Pcs -> per-pcs meter -> per-pcs yard -> total meter.
  assert.match(body, /<TableHead className="!text-right">Konsumsi kain \/ pcs \(meter\)<\/TableHead>/);
  assert.match(body, /<TableHead className="!text-right">Konsumsi kain \/ pcs \(yard\)<\/TableHead>/);
  const pcsHead = body.indexOf('>Pcs</TableHead>');
  const perPcsMeter = body.indexOf('Konsumsi kain / pcs (meter)</TableHead>');
  const perPcsYard = body.indexOf('Konsumsi kain / pcs (yard)</TableHead>');
  const totalMeter = body.indexOf('Konsumsi kain (meter)</TableHead>');
  assert.ok(pcsHead > 0 && pcsHead < perPcsMeter && perPcsMeter < perPcsYard && perPcsYard < totalMeter);
  // Baris membaca field per-pcs dari markerOutputRows, bukan hitung ulang di JSX.
  assert.match(body, /\{decimal\(row\.metresPerPiece\)\}/);
  assert.match(body, /\{decimal\(row\.yardsPerPiece\)\}/);
  // Footer menampilkan total yard di kolomnya sendiri (span kosong colSpan=2
  // hanya tersisa untuk dua kolom per-pcs yang tidak dijumlahkan).
  assert.match(body, /\{decimal\(totals\.yards\)\}/);
  const footerYardCell = body.indexOf('{decimal(totals.yards)}');
  const emptySpan = body.indexOf('<TableCell colSpan={2} />', body.indexOf('<tfoot>'));
  assert.ok(emptySpan > 0 && emptySpan < footerYardCell, 'span kosong footer hanya untuk kolom per-pcs');
});

test('remnant block is read only while the Prepare panel is locked', () => {
  assert.match(component, /disabled=\{locked \|\| busy \|\| loading\}/);
  assert.match(component, /disabled=\{locked \|\| busy \|\| loading \|\| uploadingColor !== null\}/);
  assert.match(component, /\{!locked && colors\.length > 0 && <div className="flex items-center gap-3">/);
  assert.match(component, /saveMarkerRemnants\(\{ orderId, rows: payload \}\)/);
  assert.match(component, /uploadMarkerRemnantPhoto\(orderId, color, file\)/);
});

test('Prepare mounts the marker output below the photos and above the BOM', () => {
  const gelar = panel.indexOf('<GelarKainCard');
  const output = panel.indexOf('<MarkerOutput');
  // BOM pada Prepare kini AccessoryBomCard (BOM aksesoris), bukan tabel kain.
  const bom = panel.indexOf('<AccessoryBomCard');
  assert.ok(gelar > 0 && output > gelar && bom > output);
  assert.match(panel, /metresPerPiece=\{metresPerPiece\} totalPanjang=\{savedTotals\.meter\} totalLembar=\{savedTotals\.lembar\}/);
  assert.match(panel, /locked=\{locked\} onSaved=\{onRemnantsSaved\}/);
  assert.doesNotMatch(panel, /MarkerEditor|marker=\{value\.marker\}/);
});

test('marker photo card shows the whole photo at natural size: max-w-full, no w-full, tall allowance', () => {
  const img = photoCard.match(/<img src=\{url\} alt=\{alt\} className="([^"]+)"/)?.[1] ?? '';
  assert.ok(img, 'MarkerPhotoCard harus me-render satu <img> foto');
  assert.doesNotMatch(img, /max-h-\[280px\]/, 'clamp 280px membuat foto potrait terlihat terpotong');
  assert.doesNotMatch(img, /max-h-\[520px\]/, 'pagu 520px diganti allowance viewport agar tidak mengecilkan foto portrait');
  assert.doesNotMatch(img, /(^|\s)w-full(\s|$)/, 'w-full memaksa lebar 100% lalu max-h mengecilkan foto portrait');
  assert.doesNotMatch(img, /object-cover/, 'object-cover meng-crop foto marker');
  assert.match(img, /object-contain/, 'object-contain wajib agar foto tidak di-crop');
  assert.match(img, /max-w-full/, 'max-w-full membatasi lebar kartu tanpa memaksa foto selebar kartu');
  assert.match(img, /h-auto/, 'tinggi mengikuti rasio alami foto');
  assert.match(img, /max-h-\[80vh\]/, 'allowance tinggi memakai viewport, bukan pagu piksel kecil');
  assert.doesNotMatch(photoCard, /overflow-hidden/, 'container tidak boleh meng-crop dengan overflow');
  assert.match(photoCard, /Belum ada foto/, 'empty state tetap ada');
  assert.match(photoCard, /<SamplingMediaField/, 'tombol upload tetap ada');
  assert.doesNotMatch(photoCard, /Tambah \/ ganti foto/, 'caption "Tambah / ganti foto" dihapus atas permintaan user');
});

test('remnant photo shows the whole photo at natural size: max-w-full, no w-full, no fixed aspect crop', () => {
  const img = component.match(/<img src=\{preview\} alt=\{`Sisa kain \$\{color\}`\} className="([^"]+)"/)?.[1] ?? '';
  assert.ok(img, 'MarkerOutput harus me-render <img> foto sisa kain');
  assert.doesNotMatch(component, /object-cover/, 'object-cover meng-crop foto sisa kain');
  assert.doesNotMatch(component, /aspect-\[4\/3\]/, 'kotak aspect-[4/3] tetap meng-crop foto sisa kain');
  assert.doesNotMatch(component, /overflow-hidden/, 'container sisa kain tidak boleh meng-crop dengan overflow');
  assert.doesNotMatch(img, /(^|\s)w-full(\s|$)/, 'w-full memaksa lebar kartu pada foto sisa kain');
  assert.doesNotMatch(img, /max-h-\[(280|320|520)px\]/, 'pagu piksel kecil pada foto sisa kain diganti allowance viewport');
  assert.match(img, /object-contain/, 'foto sisa kain harus object-contain agar tampil utuh');
  assert.match(img, /max-w-full/, 'foto sisa kain alami dibatasi max-w-full');
  assert.match(img, /h-auto/, 'foto sisa kain mengikuti rasio alami');
  assert.match(img, /max-h-\[80vh\]/, 'foto sisa kain memakai allowance viewport');
});
