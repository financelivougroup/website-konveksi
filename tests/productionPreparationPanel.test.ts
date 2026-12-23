import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const source = read('components/Production/PreparationPanel.tsx');
const gelarTable = read('components/Production/GelarKainCard.tsx');
const summaryCard = read('components/Production/MaterialClientSummaryCard.tsx');

test('Prepare follows the sheet order: marker photo → gelar → on-fabric → cut result → sisa/output → summary → BOM', () => {
  const marker = source.indexOf('title="Foto | Marker"');
  const gelar = source.indexOf('<GelarKainCard');
  const onFabric = source.indexOf('title="Foto | Marker di atas kain sudah gelar"');
  const cutResult = source.indexOf('title="Foto | Selesai potong"');
  const output = source.indexOf('<MarkerOutput');
  const summary = source.indexOf('<MaterialClientSummaryCard');
  const bom = source.indexOf('<AccessoryBomCard');
  for (const index of [marker, gelar, onFabric, cutResult, output, summary, bom]) assert.ok(index > 0);
  assert.ok(marker < gelar, 'foto marker harus di atas gelar kain');
  assert.ok(gelar < onFabric, 'gelar kain harus di atas foto marker di atas kain');
  assert.ok(onFabric < cutResult);
  assert.ok(cutResult < output, 'foto selesai potong harus di atas sisa kain/output');
  assert.ok(output < summary, 'ringkasan material client di bawah blok sisa kain');
  assert.ok(summary < bom, 'BOM adalah blok terakhir');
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

test('draft rows include shared read-only marker rows and own sharedWith from members', () => {
  assert.match(source, /function draftRows\(saved: readonly orders\.MarkerGelarRow\[\], colors: readonly string\[\], orderId: string\)/);
  assert.match(source, /isOwner: row\.isOwner/);
  assert.match(source, /ownerOrderId: row\.ownerOrderId/);
  assert.match(source, /sharedWith: row\.isOwner/);
  assert.match(source, /\.filter\(member => member\.orderId !== orderId\)/);
  assert.match(source, /\.map\(member => \(\{ orderId: member\.orderId, pcsPerGelar: String\(member\.pcsPerGelar\) \}\)\)/);
  assert.match(source, /setRows\(draftRows\(gelar\.rows, planColors\(plansRef\.current\), orderId\)\)/);
});

test('save sends only owner rows with markerId and optional pcsPerGelar/sharedWith, never sisaKain', () => {
  assert.match(source, /if \(!row\.isOwner\) continue;/);
  assert.match(source, /const payloadRow: orders\.MarkerGelarRowInput = \{/);
  assert.match(source, /markerId: row\.markerId,/);
  assert.match(source, /if \(shared\.length > 0\) \{\s*payloadRow\.pcsPerGelar = pcs;\s*payloadRow\.sharedWith = shared;\s*\}/);
  assert.doesNotMatch(source, /sisaKain/);
});

test('save validates numbers, header fields and shared marker pcs/gelar before calling the service', () => {
  assert.match(source, /Panjang 1 gelar \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Jumlah gelar \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Pcs\/gelar \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Order bersama \$\{row\.color\} wajib dipilih/);
  assert.match(source, /Pcs\/gelar order bersama \$\{row\.color\} harus lebih dari 0/);
  assert.match(source, /Pilih person in charge gelar\./);
  assert.match(source, /Isi tanggal gelar\./);
});

test('output numbers come from the saved marker rows, never from the draft', () => {
  assert.match(source, /const savedTotals = gelarTotals\(\(savedGelar\?\.rows \?\? \[\]\)/);
  assert.doesNotMatch(source, /gelarMetresPerPiece/);
  assert.match(source, /markerRows=\{savedGelar\?\.rows \?\? \[\]\} people=\{people\}/);
  assert.match(source, /totalPanjang=\{savedTotals\.meter\} totalLembar=\{savedTotals\.lembar\}/);
  assert.match(source, /onPendingChange=\{setRemnantsPending\}/);
  assert.match(source, /onSaved=\{savedRemnant => \{/);
  assert.match(source, /setSummaryVersion\(previous => previous \+ 1\);/);
  assert.match(source, /onRemnantsSaved\?\.\(savedRemnant\)/);
  assert.match(source, /<MaterialClientSummaryCard orderId=\{orderId\} refreshKey=\{summaryVersion\} \/>/);
  assert.match(source, /setSummaryVersion\(previous => previous \+ 1\);/);
  assert.doesNotMatch(source, /signedDate=/);
});

test('every block is read-only while Prepare is locked', () => {
  const cards = source.split('<MarkerPhotoCard').slice(1);
  assert.equal(cards.length, 3);
  for (const card of cards) assert.match(card, /locked=\{locked \|\| !!photoBusy\}/);
  assert.match(source, /<GelarKainCard orderId=\{orderId\} rows=\{rows\} picId=\{picId\} date=\{date\} people=\{people\} locked=\{locked\}/);
  assert.match(source, /const locked = readOnly \|\| !planComplete \|\| !\['owner', 'inventory'\]\.includes\(role\) \|\| loading \|\| !!loadError \|\| busy \|\| submitting;/);
});

test('Cutting is only submitted when gelar ready and no remnant/marker work is pending', () => {
  assert.match(source, /const \[remnantsPending, setRemnantsPending\] = useState\(true\);/);
  assert.ok(source.includes('!locked && gelarReady && !photoBusy && !remnantsPending && !accessoryBusy'));
  assert.ok(source.includes('!!savedGelar && !dirty && !!picId.trim() && !!date && colors.every'));
  assert.ok(source.includes('!!row.markerId && row.panjangPerGelar > 0 && row.jumlahGelar > 0'));
  assert.ok(source.includes('disabled={!canSubmit}'));
  assert.ok(source.includes('if (canSubmit) onSubmitCutting()'));
  // Disabled Submit must name the missing prerequisite instead of staying silent.
  for (const reason of [
    'Lengkapi Qty Planning setiap variasi.',
    'Simpan gelar kain terlebih dahulu.',
    'Simpan perubahan gelar kain terlebih dahulu.',
    'Pilih person in charge gelar.',
    'Isi tanggal gelar.',
    'Lengkapi baris gelar untuk setiap warna lalu simpan.',
    'Simpan sisa kain terlebih dahulu.',
  ]) assert.ok(source.includes(reason), `missing Prepare blocker: ${reason}`);
  assert.match(source, /\{!canSubmit && !submitting && <span role="status"/);
  assert.ok(read('pages/ProductionMonitoring.tsx').includes("onSubmitCutting={!readOnly && currentLifecycleStage === 'PREPARE' ? () => { void advanceSelectedStage('CUTTING'); } : undefined}"));
  for (const card of ['MarkerPhotoCard', 'MarkerOutput']) {
    assert.ok(read(`components/Production/${card}.tsx`).includes('useProductPhotoUrl(path)'));
  }
  assert.doesNotMatch(read('components/Production/AccessoryBomCard.tsx'), /useProductPhotoUrl|<TableHead[^>]*>\s*Foto/, 'BOM aksesoris tidak punya kolom foto');
});

test('gelar table has pcs/gelar instead of sisa kain, with owner/shared controls', () => {
  for (const header of [
    'No', 'Workcode kain', 'Warna kain', 'Panjang 1 gelar (meter)', 'Jumlah gelar (lembar)',
    'Pcs/gelar', 'Total panjang', 'Notes', 'Ttd',
  ]) assert.ok(gelarTable.includes(`>${header}<`), `header ${header} hilang`);
  assert.doesNotMatch(gelarTable, />Sisa kain \(meter\)</);
  assert.match(gelarTable, /Person in charge/);
  assert.match(gelarTable, /Tanggal gelar/);
  assert.match(gelarTable, /\{totals\.lembar\} lembar/);
  assert.match(gelarTable, /decimal\(totals\.meter\)\} meter/);
  assert.match(gelarTable, /const total = gelarRowTotal\(/);
  // Baris bersama read-only + badge pemilik.
  assert.match(gelarTable, /const rowLocked = locked \|\| !row\.isOwner;/);
  assert.match(gelarTable, /disabled=\{rowLocked\}/);
  assert.match(gelarTable, /Ikut marker \{ownerLabel\(row\)\}/);
  // Pcs/gelar menampilkan "own / total" bila berbeda.
  assert.match(gelarTable, /return `\$\{pcsNumber\(own\)\} \/ \$\{pcsNumber\(total\)\}`;/);
  assert.match(gelarTable, /const totalPcs = row\.isOwner \? gelarDraftTotalPcsPerGelar\(row\) : \(row\.totalPcsPerGelar \?\? ownPcs\);/);
  // Tombol ikon Users membuka dialog Bersama (draft-only, simpan lewat Simpan gelar).
  assert.match(gelarTable, /import \{[^}]*Users[^}]*\} from 'lucide-react'/);
  assert.match(gelarTable, /<Dialog open=\{shareIndex != null\}/);
  assert.match(gelarTable, /aria-label=\{`Bersama \$\{row\.color\}`\}/);
  assert.match(gelarTable, /Pcs\/gelar order ini/);
  assert.match(gelarTable, /orders\.fetchShareableOrders\(\)/);
  assert.match(gelarTable, /Tambah order/);
  assert.match(gelarTable, /<Button type="button" size="sm" onClick=\{\(\) => setShareIndex\(null\)\}>Selesai<\/Button>/);
  assert.match(gelarTable, /order\.id !== orderId/);
  assert.match(gelarTable, /onRowChange\(shareIndex, \{ sharedWith: next \}\)/);
});

test('Material Client summary card fetches the summary and refreshes on refreshKey', () => {
  assert.match(summaryCard, /orders\.fetchMaterialClientSummary\(id\)/);
  assert.match(summaryCard, /\}, \[orderId, refreshKey\]\);/);
  assert.match(summaryCard, /export function MaterialClientSummaryCard\(\{ orderId, refreshKey = 0 \}: Props\)/);
  assert.match(summaryCard, /Diterima \(m\)/);
  assert.match(summaryCard, /Sisa kain \(m\)/);
  assert.match(summaryCard, /Saldo \(m\)/);
});
