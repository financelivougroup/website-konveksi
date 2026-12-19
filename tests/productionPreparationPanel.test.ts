import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const source = read('components/Production/PreparationPanel.tsx');
const gelarTable = read('components/Production/GelarKainCard.tsx');

test('Prepare follows the sheet order: marker photo → gelar → on-fabric → cut result → sisa/output → BOM', () => {
  const marker = source.indexOf('title="Foto | Marker"');
  const gelar = source.indexOf('<GelarKainCard');
  const onFabric = source.indexOf('title="Foto | Marker di atas kain sudah gelar"');
  const cutResult = source.indexOf('title="Foto | Selesai potong"');
  const output = source.indexOf('<MarkerOutput');
  const bom = source.indexOf('<AccessoryBomCard');
  for (const index of [marker, gelar, onFabric, cutResult, output, bom]) assert.ok(index > 0);
  assert.ok(marker < gelar, 'foto marker harus di atas gelar kain');
  assert.ok(gelar < onFabric, 'gelar kain harus di atas foto marker di atas kain');
  assert.ok(onFabric < cutResult);
  assert.ok(cutResult < output, 'foto selesai potong harus di atas sisa kain/output');
  assert.ok(output < bom, 'BOM adalah blok terakhir');
});

test('marker editor, readiness block and plan-vs-actual cutting are gone', () => {
  assert.doesNotMatch(source, /MarkerEditor/);
  assert.doesNotMatch(source, /value\.readiness|readiness\[|setReadiness/);
  assert.doesNotMatch(source, /Simpan kesiapan/);
  assert.doesNotMatch(source, /Marker final/);
  assert.doesNotMatch(source, /Actual Cutting/);
  assert.doesNotMatch(source, /markerToPayload/);
});

test('gelar is loaded and saved through the new service contract', () => {
  assert.match(source, /orders\.fetchMarkerGelar\(orderId\)/);
  assert.match(source, /saveMarkerGelar\(\{ orderId, picId, date, rows: payloadRows, photos \}\)/);
  assert.match(source, /uploadMarkerGelarPhoto\(orderId, kind, file\)/);
});

test('rows start as one empty row per unique plan color', () => {
  assert.match(source, /const \[rows, setRows\] = useState<GelarDraftRow\[\]>\(\(\) => colors\.map\(blankGelarRow\)\)/);
  assert.match(source, /function planColors\(plans: ProductionPreparation\['plans'\]\): string\[\]/);
  assert.match(source, /if \(!color \|\| seen\.has\(color\.toLowerCase\(\)\)\) continue;/);
});

test('save validates numbers and header fields before calling the service', () => {
  assert.match(source, /Panjang 1 gelar \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Jumlah gelar \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Sisa kain \$\{row\.color\} harus angka 0 atau lebih/);
  assert.match(source, /Pilih person in charge gelar\./);
  assert.match(source, /Isi tanggal gelar\./);
  assert.match(source, /sisaKain: sisa \?\? 0/);
});

test('output numbers come from the saved gelar only, never from the draft', () => {
  assert.match(source, /const savedTotals = gelarTotals\(\(savedGelar\?\.rows \?\? \[\]\)/);
  assert.match(source, /const metresPerPiece = savedGelar \? gelarMetresPerPiece\(savedGelar\.rows, totalPcs\) : null/);
  assert.match(source, /metresPerPiece=\{metresPerPiece\} totalPanjang=\{savedTotals\.meter\} totalLembar=\{savedTotals\.lembar\}/);
  assert.doesNotMatch(source, /signedDate=/);
});

test('every block is read-only while Prepare is locked', () => {
  const cards = source.split('<MarkerPhotoCard').slice(1);
  assert.equal(cards.length, 3);
  for (const card of cards) assert.match(card, /locked=\{locked \|\| !!photoBusy\}/);
  assert.match(source, /<GelarKainCard rows=\{rows\} picId=\{picId\} date=\{date\} people=\{people\} locked=\{locked\}/);
  assert.match(source, /const locked = readOnly \|\| !planComplete \|\| !\['owner', 'inventory'\]\.includes\(role\) \|\| loading \|\| !!loadError \|\| busy \|\| submitting;/);
});

test('Cutting is only submitted from current Prepare with saved gelar and no pending work', () => {
  assert.ok(source.includes('!locked && gelarReady && !photoBusy && !remnantsPending && !accessoryBusy'));
  assert.ok(source.includes('!!savedGelar && !dirty && !!picId.trim() && !!date && colors.every'));
  assert.ok(source.includes('disabled={!canSubmit}'));
  assert.ok(source.includes('if (canSubmit) onSubmitCutting()'));
  assert.ok(read('pages/ProductionMonitoring.tsx').includes("onSubmitCutting={!readOnly && currentLifecycleStage === 'PREPARE' ? () => { void advanceSelectedStage('CUTTING'); } : undefined}"));
  for (const card of ['AccessoryBomCard', 'MarkerPhotoCard', 'MarkerOutput']) {
    assert.ok(read(`components/Production/${card}.tsx`).includes('useProductPhotoUrl(path)'));
  }
});

test('gelar table has the sheet columns and an automatic footer', () => {
  for (const header of [
    'No', 'Workcode kain', 'Warna kain', 'Panjang 1 gelar (meter)', 'Jumlah gelar (lembar)',
    'Total panjang', 'Sisa kain (meter)', 'Notes', 'Ttd',
  ]) assert.ok(gelarTable.includes(`>${header}<`), `header ${header} hilang`);
  assert.match(gelarTable, /Person in charge/);
  assert.match(gelarTable, /Tanggal gelar/);
  assert.match(gelarTable, /\{totals\.lembar\} lembar/);
  assert.match(gelarTable, /decimal\(totals\.meter\)\} meter/);
  assert.match(gelarTable, /const total = gelarRowTotal\(/);
});