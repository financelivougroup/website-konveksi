import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  markerOutputRows,
  markerOutputRowsByColor,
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

test('output rows by color use each color marker m/pcs, not one blended rate', () => {
  const rows = markerOutputRowsByColor(plans, { black: 1.2, IVORY: 2 });
  assert.deepEqual(rows.map(row => [row.color, row.size, row.pcs, row.metresPerPiece, row.metres]), [
    ['Black', 'M', 20, 1.2, 24],
    ['Black', 'L', 38, 1.2, 45.6],
    ['Ivory', 'M', 40, 2, 80],
  ]);
  // Warna rencana tanpa marker (atau rate kosong) tidak ditampilkan.
  assert.deepEqual(markerOutputRowsByColor(plans, { Black: 1.2 }), markerOutputRows(plans.filter(p => p.color === 'Black'), 1.2));
  assert.deepEqual(markerOutputRowsByColor(plans, { Black: 1.2, Ivory: 0 }), markerOutputRows(plans.filter(p => p.color === 'Black'), 1.2));
  assert.deepEqual(markerOutputRowsByColor(plans, {}), []);
  assert.deepEqual(markerOutputRowsByColor([{ ...plans[0], color: null }], { black: 1.2 }), []);
  assert.deepEqual(markerOutputRowsByColor([{ ...plans[0], plannedQuantity: null }], { black: 1.2 }), []);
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

test('output table uses marker rows per color and waits for them instead of a blended rate', () => {
  const body = component.split('export function MarkerOutput')[1];
  assert.match(component, /markerRows: readonly orders\.MarkerGelarRow\[\];/);
  assert.match(component, /const rows = useMemo\(\(\) => markerOutputRowsByColor\(plans, mppByColor\), \[plans, mppByColor\]\);/);
  assert.doesNotMatch(body, /metresPerPiece=\{metresPerPiece\}/);
  assert.doesNotMatch(body, /Belum ada gelar|Simpan gelar kain/);
  assert.doesNotMatch(body, /<TableHead>TTD<\/TableHead>/);
  assert.doesNotMatch(body, /finalizedAt/);
  assert.match(body, /\{rows\.map\(row => \{/);
  assert.ok(body.indexOf('Output per design') < body.indexOf('aria-label="Sisa kain"'));
});

test('output table shows per-piece consumption between Pcs and the totals, plus footer yards', () => {
  const body = component.split('export function MarkerOutput')[1];
  assert.match(body, /<TableHead className="!text-right">Konsumsi kain \/ pcs \(meter\)<\/TableHead>/);
  assert.match(body, /<TableHead className="!text-right">Konsumsi kain \/ pcs \(yard\)<\/TableHead>/);
  const pcsHead = body.indexOf('>Pcs</TableHead>');
  const perPcsMeter = body.indexOf('Konsumsi kain / pcs (meter)</TableHead>');
  const perPcsYard = body.indexOf('Konsumsi kain / pcs (yard)</TableHead>');
  const totalMeter = body.indexOf('Konsumsi kain (meter)</TableHead>');
  assert.ok(pcsHead > 0 && pcsHead < perPcsMeter && perPcsMeter < perPcsYard && perPcsYard < totalMeter);
  assert.match(body, /\{decimal\(row\.metresPerPiece\)\}/);
  assert.match(body, /\{decimal\(row\.yardsPerPiece\)\}/);
  assert.match(body, /\{decimal\(totals\.yards\)\}/);
  const footerYardCell = body.indexOf('{decimal(totals.yards)}');
  const emptySpan = body.indexOf('<TableCell colSpan={2} />', body.indexOf('<tfoot>'));
  assert.ok(emptySpan > 0 && emptySpan < footerYardCell);
});

test('shared marker output rows show a Bersama badge when total pcs/gelar exceeds own pcs/gelar', () => {
  assert.match(component, /const shared = !!marker && \(marker\.totalPcsPerGelar \?\? 0\) > marker\.pcsPerGelar;/);
  assert.match(component, /\{shared && <Badge[^>]*>Bersama<\/Badge>\}/);
});

test('sisa kain block is one row per marker with quantity, status, PIC, date, notes and photo', () => {
  assert.match(component, /aria-label=\{`Sisa kain \$\{marker\.color\} \(meter\)`\}/);
  assert.match(component, /<SelectValue placeholder="Pilih status" \/>/);
  assert.match(component, /<SelectItem value="RETURNED">Dikembalikan ke client<\/SelectItem>/);
  assert.match(component, /<SelectItem value="KEPT">Disimpan di konveksi<\/SelectItem>/);
  assert.match(component, /<SelectValue placeholder="Pilih PIC" \/>/);
  assert.match(component, /\{people\.map\(person => <SelectItem/);
  assert.match(component, /aria-label=\{`Tanggal sisa kain \$\{marker\.color\}`\}/);
  assert.match(component, /aria-label=\{`Notes sisa kain \$\{marker\.color\}`\}/);
  assert.match(component, /uploadMarkerRemnantPhoto\(orderId, color, file\)/);
  assert.match(component, /aria-label=\{`Status sisa kain \$\{marker\.color\}`\}/);
  assert.match(component, /\{marker\.workCode && <span/);
});

test('sisa kain saves only own markers, requires RETURNED/KEPT, and validates quantityM >= 0', () => {
  assert.match(component, /if \(!marker\.isOwner\) continue;/);
  assert.match(component, /if \(!Number\.isFinite\(quantityM\) \|\| quantityM < 0\)/);
  assert.match(component, /Sisa kain \$\{marker\.color\} harus angka 0 atau lebih/);
  assert.match(component, /if \(entry\.status !== 'RETURNED' && entry\.status !== 'KEPT'\)/);
  assert.match(component, /Pilih status sisa kain \$\{marker\.color\}/);
  assert.match(component, /markerId: marker\.markerId,/);
  assert.match(component, /orders\.saveMarkerRemnants\(\{ orderId, rows: payload \}\)/);
  assert.match(component, /statusPending\.current = list\.some\(row => row\.isOwner && row\.status !== 'RETURNED' && row\.status !== 'KEPT'\);/);
});

test('sisa kain rows are read-only while locked or when the marker belongs to another order', () => {
  assert.match(component, /const formDisabled = locked \|\| busy \|\| loading;/);
  assert.match(component, /const rowDisabled = formDisabled \|\| uploadingId !== null \|\| !marker\.isOwner;/);
  assert.match(component, /Ikut marker \{ownerLabel\(marker, markerRows\)\}/);
  assert.match(component, /\{!locked && ownerRows\.length > 0 && <div className="flex items-center gap-3">/);
  assert.match(component, /disabled=\{busy \|\| loading \|\| uploadingId !== null\}/);
});

test('Prepare mounts the marker output with marker rows, then Material Client summary, then BOM', () => {
  const gelar = panel.indexOf('<GelarKainCard');
  const output = panel.indexOf('<MarkerOutput');
  const summary = panel.indexOf('<MaterialClientSummaryCard');
  const bom = panel.indexOf('<AccessoryBomCard');
  assert.ok(gelar > 0 && output > gelar && summary > output && bom > summary);
  assert.match(panel, /markerRows=\{savedGelar\?\.rows \?\? \[\]\} people=\{people\}/);
  assert.match(panel, /onPendingChange=\{setRemnantsPending\}/);
  assert.match(panel, /<MaterialClientSummaryCard orderId=\{orderId\} refreshKey=\{summaryVersion\} \/>/);
  assert.doesNotMatch(panel, /metresPerPiece=\{metresPerPiece\}/);
});

test('marker photo card shows the whole photo at natural size: max-w-full, no w-full, tall allowance', () => {
  const img = photoCard.match(/<img src=\{url\} alt=\{alt\} className="([^"]+)"/)?.[1] ?? '';
  assert.ok(img, 'MarkerPhotoCard harus me-render satu <img> foto');
  assert.doesNotMatch(img, /max-h-\[280px\]/);
  assert.doesNotMatch(img, /max-h-\[520px\]/);
  assert.doesNotMatch(img, /(^|\s)w-full(\s|$)/);
  assert.doesNotMatch(img, /object-cover/);
  assert.match(img, /object-contain/);
  assert.match(img, /max-w-full/);
  assert.match(img, /h-auto/);
  assert.match(img, /max-h-\[80vh\]/);
  assert.doesNotMatch(photoCard, /overflow-hidden/);
  assert.match(photoCard, /Belum ada foto/);
  assert.match(photoCard, /<SamplingMediaField/);
  assert.doesNotMatch(photoCard, /Tambah \/ ganti foto/);
});

test('remnant photo shows the whole photo at natural size: max-w-full, no fixed aspect crop', () => {
  const img = component.match(/<img src=\{preview\} alt=\{`Sisa kain \$\{color\}`\} className="([^"]+)"/)?.[1] ?? '';
  assert.ok(img, 'MarkerOutput harus me-render <img> foto sisa kain');
  assert.doesNotMatch(component, /object-cover/);
  assert.doesNotMatch(component, /aspect-\[4\/3\]/);
  assert.doesNotMatch(component, /overflow-hidden/);
  assert.doesNotMatch(img, /(^|\s)w-full(\s|$)/);
  assert.doesNotMatch(img, /max-h-\[(280|320|520)px\]/);
  assert.match(img, /object-contain/);
  assert.match(img, /max-w-full/);
  assert.match(img, /h-auto/);
  assert.match(img, /max-h-\[80vh\]/);
});
