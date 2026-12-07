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

const plans = [
  { variationId: 'v-black-m', color: 'Black', size: 'M', plannedQuantity: 20 },
  { variationId: 'v-black-l', color: 'Black', size: 'L', plannedQuantity: 38 },
  { variationId: 'v-ivory-m', color: 'Ivory', size: 'M', plannedQuantity: 40 },
];

test('output rows use pcs × metres/piece and metres × 1.0936, rounded to 2 decimals', () => {
  const rows = markerOutputRows(plans, 1.38125);
  assert.deepEqual(rows.map(row => [row.color, row.size, row.pcs, row.metres, row.yards]), [
    ['Black', 'M', 20, 27.63, 30.22],
    ['Black', 'L', 38, 52.49, 57.4],
    ['Ivory', 'M', 40, 55.25, 60.42],
  ]);
  // Yard diturunkan dari meter yang tampil, bukan dari nilai mentah.
  for (const row of rows) assert.equal(row.yards, roundTo2(row.metres * METRES_PER_YARD));
  assert.equal(METRES_PER_YARD, 1.0936);
});

test('footer totals sum pcs and the displayed metres', () => {
  const rows = markerOutputRows(plans, 1.38125);
  assert.deepEqual(markerOutputTotals(rows), { pcs: 98, metres: 135.37 });
  assert.deepEqual(markerOutputTotals([]), { pcs: 0, metres: 0 });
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
