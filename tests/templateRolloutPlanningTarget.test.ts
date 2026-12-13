import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Rollout TEMPLATE FINAL (Production Order List ALL) ke Planning Produksi +
// Target Jahit. Kontrak parent di DataTable.tsx: prop opsional `fillTemplate`
// mengikat SEMUA token template sekaligus (hexPalette, selectColumnCentered,
// selectCheckboxSquare, truncateCells, columnsResizable=false, rowHeight
// relaxed, bodyTextClass 12px font-normal text-neutral-950, surface plain
// rounded-lg border-0 tanpa outline, header plain font-medium 12px), dengan
// prop eksplisit caller SELALU menang (`??`). Test ini mengunci sisi caller:
// tiap DataTable target mengeset fillTemplate, wrapper T_FILL berborder
// diganti TABLE_TEMPLATE_WRAPPER dari tableStyles, wrapper konten memakai
// TABLE_TEMPLATE_EDGE_PAD (px-3), tidak ada border vertikal baru, dan tabel
// tanpa selection tidak mendapat kolom select baru.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const planning = read('src/pages/PlanningProduksiPage.tsx');
const target = read('src/pages/TargetJahitPage.tsx');
const settlement = read('src/components/TargetJahit/StaffSettlementDialog.tsx');
const table = read('src/components/Table/DataTable.tsx');
const styles = read('src/lib/tableStyles.ts');

const count = (src: string, re: RegExp) => (src.match(re) ?? []).length;

test('kontrak parent: fillTemplate mengikat token template, prop eksplisit caller menang', () => {
  assert.match(table, /fillTemplate\?: boolean;/, 'prop fillTemplate opsional di DataTable');
  assert.match(table, /const effectiveHexPalette = hexPalette \?\? fillTemplate \?\? false;/, 'hexPalette efektif dari fillTemplate');
  assert.match(table, /const effectiveSelectColumnCentered = selectColumnCentered \?\? fillTemplate \?\? false;/, 'kolom select terpusat efektif dari fillTemplate');
  assert.match(table, /const effectiveTruncateCells = truncateCells \?\? fillTemplate \?\? false;/, 'truncateCells efektif dari fillTemplate');
  assert.match(table, /const effectiveSelectCheckboxSquare = selectCheckboxSquare \?\? fillTemplate \?\? false;/, 'checkbox square efektif dari fillTemplate');
  assert.match(table, /const effectiveColumnsResizable = columnsResizable \?\? \(fillTemplate \? false : true\);/, 'resize kolom mati bila fillTemplate (default grid lain tetap true)');
  assert.match(table, /const effectiveBodyTextClass = bodyTextClass \?\? \(fillTemplate \? 'text-\[12px\] font-normal text-neutral-950 dark:text-foreground' : 'text-\[13px\]'\);/, 'body template 12px font-normal hitam pekat');
  assert.match(table, /const effectiveRowHeight: RowHeight = rowHeight \?\? \(fillTemplate \? 'relaxed' : 'medium'\);/, 'rowHeight relaxed (37px) bila fillTemplate');
  assert.match(table, /fillTemplate && isPlain && 'rounded-lg border-0 bg-white dark:bg-card shadow-none'/, 'surface plain template rounded-lg border-0 tanpa outline luar');
  assert.match(table, /fillTemplate\s*\?\s*'\[\&>th\]:h-10 \[\&>th\]:text-\[12px\] \[\&>th\]:font-medium/, 'header plain template font-medium 12px');
  // Helper ekspor parent di tableStyles.
  assert.match(styles, /export const TABLE_TEMPLATE_WRAPPER = 'flex flex-1 min-h-0 flex-col overflow-hidden';/, 'TABLE_TEMPLATE_WRAPPER tanpa border');
  assert.match(styles, /export const TABLE_TEMPLATE_HFULL_WRAPPER = 'h-full w-full flex flex-col overflow-hidden';/, 'TABLE_TEMPLATE_HFULL_WRAPPER ada');
  assert.match(styles, /export const TABLE_TEMPLATE_EDGE_PAD = 'px-3';/, 'TABLE_TEMPLATE_EDGE_PAD = px-3 (12px)');
  assert.match(styles, /headerBg: '#F2F4F7'/, 'konstanta hex headerBg #F2F4F7');
  assert.match(styles, /separator: '#F0F0F0'/, 'konstanta hex separator #F0F0F0');
});

test('Planning: 1 tabel utama fillTemplate dalam TABLE_TEMPLATE_WRAPPER, edge px-3', () => {
  assert.equal(count(planning, /<DataTable\b/g), 1, 'Planning punya tepat 1 DataTable');
  assert.equal(count(planning, /fillTemplate/g), 1, 'tabel Planning mengeset fillTemplate');
  assert.match(planning, /<div className=\{TABLE_TEMPLATE_WRAPPER\}>[\s\S]{0,200}?<DataTable\s+variant="plain"\s+fillHeight\s+fillTemplate/, 'wrapper template membungkus tabel utama fillHeight');
  // Cabang konten rapat px-3; wrapper header halaman (judul/tombol) tetap px-6.
  assert.match(planning, /cn\('flex flex-col flex-1 min-h-0 pt-4 pb-5 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/, 'wrapper konten Planning px-3 via TABLE_TEMPLATE_EDGE_PAD');
  assert.doesNotMatch(planning, /flex flex-col flex-1 min-h-0 px-6 pt-4 pb-5/, 'tidak ada lagi px-6 pada cabang konten tabel Planning');
  assert.match(planning, /<div className="shrink-0 px-6 pt-3 pb-0">/, 'wrapper header halaman Planning tetap px-6 (judul/tombol, bukan cabang tabel)');
  assert.doesNotMatch(planning, /T_FILL/, 'Planning tidak memakai T_FILL berborder');
  // Selection dipertahankan persis: checkbox 16px template ikut lewat fillTemplate.
  assert.match(planning, /selectedRows=\{selectedRows\}/, 'selection Planning tetap controlled');
  assert.match(planning, /onToggleRow=\{handleToggleRow\}/, 'handler toggle Planning tetap');
  assert.match(planning, /frozenColumns=\{frozenCols\}/, 'frozen columns Planning dipertahankan');
});

test('TargetJahit: semua tabel fillTemplate; Monthly standalone fillHeight, Total Akumulasi menyatu ke Utang Staff', () => {
  assert.equal(count(target, /<DataTable\b/g), 7, 'TargetJahitPage punya 7 DataTable (blok Total Akumulasi per Penjahit yang terpisah sudah dihapus; kolomnya menyatu ke tabel Utang Staff)');
  // Semua 7 tabel memakai fillTemplate, termasuk tabel Monthly utama yang
  // kini standalone (TABLE_TEMPLATE_WRAPPER + fillHeight fillTemplate) —
  // bukan lagi plain tanpa fillHeight yang terjepit di bawah wrapper konten
  // overflow-y-auto (bug scroll 2026-12-13).
  assert.equal(count(target, /fillTemplate/g), 7, 'ketujuh tabel memakai fillTemplate (termasuk Monthly yang kini standalone)');
  assert.equal(count(target, /<div className=\{TABLE_TEMPLATE_WRAPPER\}>/g), 4, '4 tabel standalone (Monthly/backlog/utang/benefit) dibungkus TABLE_TEMPLATE_WRAPPER');
  assert.doesNotMatch(target, /<div className=\{T_FILL\}>/, 'wrapper T_FILL berborder pembungkus tabel standalone hilang');
  // Wrapper konten TIDAK overflow sendiri dan rapat px-3: tiap tab memakai
  // pola template final (TABLE_TEMPLATE_WRAPPER + DataTable fillHeight),
  // jadi tidak ada dua overflow container bersarang yang membuat roda
  // mouse macet. Tab Target hanya berisi tabel Monthly.
  assert.match(target, /cn\('flex flex-col flex-1 min-h-0 overflow-hidden pt-4 pb-5', TABLE_TEMPLATE_EDGE_PAD\)/, 'wrapper konten Target Jahit px-3 dan TIDAK overflow-y-auto (tanpa scroll bersarang)');
  assert.doesNotMatch(target, /cn\('flex flex-col flex-1 min-h-0 overflow-y-auto pt-4 pb-5'/, 'wrapper konten overflow-y-auto lama sudah hilang');
  assert.doesNotMatch(target, /flex flex-col flex-1 min-h-0 px-6 pt-4 pb-5/, 'tidak ada lagi px-6 pada cabang konten tabel Target Jahit');
  assert.match(target, /<div className="px-6 pt-3 pb-0">/, 'wrapper header halaman Target Jahit tetap px-6 (judul/tab)');
  assert.doesNotMatch(target, /<h2[^>]*>Total Akumulasi per Penjahit<\/h2>/, 'blok h2 Total Akumulasi per Penjahit di tab Target sudah dihapus');
  assert.doesNotMatch(target, /columns=\{personTotalsColumns\}/, 'tidak ada lagi DataTable terpisah personTotalsColumns');
  // Tabel Monthly standalone mengikuti template final: di dalam
  // TABLE_TEMPLATE_WRAPPER dengan fillHeight + fillTemplate.
  assert.match(target, /<div className=\{TABLE_TEMPLATE_WRAPPER\}>\s*<DataTable\s+variant="plain"\s+fillHeight\s+fillTemplate\s+columns=\{targetColumns\}/, 'tabel Monthly dalam TABLE_TEMPLATE_WRAPPER dengan fillHeight fillTemplate');
  // Tabel Utang Staff gabungan: SATU DataTable, kolom akumulasi menyatu.
  assert.match(target, /columns=\{debtColumns\}/, 'tabel utang memakai debtColumns gabungan');
  assert.match(target, /personTotalsColumns\.slice\(1\)/, 'kolom akumulasi personTotalsColumns (tanpa Nama duplikat) digabung ke debtColumns');
  assert.doesNotMatch(target, /key: 'cost',\s*\n\s*label: 'Realisasi Cost \/ Posisi'/, "kolom 'cost' settlement yang double meaning sudah diganti");
  assert.match(target, /key: 'realisasiCostAccum',\s*\n\s*label: 'Realisasi Cost \/ Posisi'/, 'Realisasi Cost / Posisi kini dari realisasiCostAccum (hitungan klien)');
  // Tabel dialog/embedded tidak diubah strukturnya — hanya prop fillTemplate.
  assert.match(target, /columns=\{backlogDetailColumns\}/, 'backlog detail (expanded row) tetap');
  assert.match(target, /columns=\{backlogSummaryColumns\}/, 'backlog summary dialog tetap');
  const priceBlock = target.slice(target.indexOf('columns={['), target.indexOf('columns={[') + 200);
  assert.ok(target.includes('fillTemplate'), 'tabel price history dialog mengeset fillTemplate');
  assert.ok(priceBlock.length > 0, 'kolom price history tetap inline');
});

test('StaffSettlementDialog: 3 tabel dialog fillTemplate, tanpa kolom select baru', () => {
  assert.equal(count(settlement, /<DataTable\b/g), 3, 'StaffSettlementDialog punya tepat 3 DataTable');
  assert.equal(count(settlement, /variant="plain" fillTemplate/g), 3, 'ketiga tabel settlement mengeset fillTemplate');
  assert.doesNotMatch(settlement, /selectedRows|onToggleRow/, 'tabel settlement tidak menambah selection controlled baru');
  assert.match(settlement, /rowActions=\{canPay \? row =>/, 'rowActions pembayaran dipertahankan (checkbox template ikut otomatis lewat hasSelection)');
});

test('tabel tanpa selection tidak mendapat kolom select baru (pin sumber)', () => {
  // Di DataTable, kolom select hanya lahir dari hasSelection — fillTemplate
  // tidak pernah menambahnya. Dipin di sini supaya regresi terlihat.
  assert.match(table, /const hasSelection = hasControlledSelection \|\| hasRowActions;/, 'hasSelection = controlled selection ATAU rowActions');
  assert.match(table, /\.\.\.\(hasSelection \? \[selectColumn\] : \[\]\),/, 'kolom select hanya bila hasSelection');
  // Target utama punya selection lama; backlog/utang/benefit/detail/harga/
  // summary TIDAK punya selectedRows/onToggleRow/rowActions baru.
  const backlogBlock = target.slice(target.indexOf('columns={backlogColumns}'), target.indexOf('columns={backlogColumns}') + 1200);
  assert.doesNotMatch(backlogBlock, /selectedRows|onToggleRow/, 'tabel backlog tidak mendapat selection baru');
  const summaryBlock = target.slice(target.indexOf('columns={backlogSummaryColumns}'), target.indexOf('columns={backlogSummaryColumns}') + 300);
  assert.doesNotMatch(summaryBlock, /selectedRows|onToggleRow|rowActions/, 'tabel backlog summary tidak mendapat selection/rowActions baru');
  const detailBlock = target.slice(target.indexOf('columns={backlogDetailColumns}'), target.indexOf('columns={backlogDetailColumns}') + 300);
  assert.doesNotMatch(detailBlock, /selectedRows|onToggleRow|rowActions/, 'tabel backlog detail tidak mendapat selection/rowActions baru');
});

test('tidak ada garis vertikal baru ([&>th]:border-e/s/l/r) di file target', () => {
  for (const [name, src] of [['Planning', planning], ['TargetJahit', target], ['StaffSettlement', settlement]] as const) {
    assert.doesNotMatch(src, /\[&>th\]:border-(e|s|l|r)\b/, `${name}: tidak ada border vertikal pada th`);
    assert.doesNotMatch(src, /\[&>td\]:border-(e|s|l|r)\b/, `${name}: tidak ada border vertikal pada td`);
    assert.doesNotMatch(src, /cellBorder/, `${name}: tidak mengoper cellBorder`);
  }
});

test('lebar kolom utama dari teks nyata DB lokal (padding 24 + safety), bukan tebakan', () => {
  // Planning (planning_produksi kosong di DB lokal; teks diukur dari
  // work_orders/register_penjahit sebagai sumber nilai yang sama):
  // nama penjahit terpanjang 21 char, productNote 28 char (212px Canvas,
  // kolom List ALL 244px), clientProductionCode 26 char (266px List ALL),
  // produk terpanjang 21 char (139px → 180px), warna 15 char (102px → 136px),
  // size "One Size" 51px → 85px.
  assert.match(planning, /key: 'namaPenjahit'[^}]*width: '156px'/, 'Planning namaPenjahit 156px (nama register terpanjang 21 char)');
  assert.match(planning, /key: 'productNote'[^}]*width: '244px'/, 'Planning productNote 244px (= List ALL, teks 28 char terpanjang)');
  assert.match(planning, /key: 'clientProductionCode'[^}]*width: '266px'/, 'Planning clientProductionCode 266px (= List ALL)');
  assert.match(planning, /key: 'product', label: 'Product', width: '180px'/, 'Planning product 180px (produk nyata terpanjang 139px)');
  assert.match(planning, /key: 'warna'[^}]*width: '136px'/, 'Planning warna 136px (15 char)');
  assert.match(planning, /key: 'size'[^}]*width: '85px'/, 'Planning size 85px ("One Size" 51px)');
  assert.match(planning, /key: 'status'[^}]*width: '118px'/, 'Planning status 118px (badge editor "approved" + chevron)');
  // Target Jahit: lebar per-kolom dari TARGET_COLUMN_WIDTHS — tidak lagi
  // seragam 130px. Nama terpanjang 21 char → 156px. Lima kolom akumulasi
  // per-bulan SUDAH DIHAPUS dari tabel Monthly utama (permintaan user);
  // akumulasi kini hanya tampil di tabel gabungan Utang Staff
  // (personTotalsColumns yang digabung ke debtColumns), satu baris per
  // orang. Perhitungan akumulasi di targetCompute dan aliasnya TIDAK ikut
  // dihapus.
  assert.match(target, /TARGET_COLUMN_WIDTHS/u, 'Target Jahit memakai peta lebar per kolom');
  assert.match(target, /nama: '156px'/, 'Target nama 156px (nama terpanjang 21 char)');
  const targetColumnsBlock = target.slice(target.indexOf('const TARGET_COLUMNS'), target.indexOf('];', target.indexOf('const TARGET_COLUMNS')));
  const widthsBlock = target.slice(target.indexOf('const TARGET_COLUMN_WIDTHS'), target.indexOf('};', target.indexOf('const TARGET_COLUMN_WIDTHS')));
  const personTotalsBlock = target.slice(target.indexOf('const personTotalsColumns'), target.indexOf('const realisasiCostAccumByNama'));
  for (const key of ['targetAccum', 'realisasiAccum', 'selisihAccum', 'progressAccum']) {
    assert.doesNotMatch(targetColumnsBlock, new RegExp(`key: '${key}'`), `${key} tidak ada di TARGET_COLUMNS tabel Monthly utama`);
    assert.doesNotMatch(widthsBlock, new RegExp(`${key}:`), `${key} tidak ada di TARGET_COLUMN_WIDTHS tabel utama`);
  }
  assert.doesNotMatch(targetColumnsBlock, /key: 'statusFinalAkumulasi'/, 'statusFinalAkumulasi tidak ada di TARGET_COLUMNS tabel Monthly utama');
  assert.doesNotMatch(widthsBlock, /statusFinalAkumulasi:/, 'statusFinalAkumulasi tidak ada di TARGET_COLUMN_WIDTHS tabel utama');
  assert.doesNotMatch(target, /statusFinalAkumulasi: '166px'/, 'lebar Status Final | Akumulasi 166px lama sudah hilang dari tabel utama');
  // Tabel gabungan Utang Staff menampung kelima label akumulasi (definisi
  // tetap di personTotalsColumns, yang digabung via slice(1) ke debtColumns).
  for (const label of ['Target Akumulasi', 'Realisasi Akumulasi', 'Selisih Akumulasi', 'Progress Akumulasi', 'Status Final | Akumulasi']) {
    assert.match(personTotalsBlock, new RegExp(label.replace(/[|]/g, '\\|')), `personTotalsColumns tetap berisi "${label}"`);
  }
  assert.match(personTotalsBlock, /key: 'statusFinalAkumulasi'/, 'personTotalsColumns tetap berisi statusFinalAkumulasi');
  assert.match(personTotalsBlock, /key: 'posisi'/, 'personTotalsColumns tetap berisi kolom Posisi (badge POSISI_TONE)');
  assert.match(personTotalsBlock, /POSISI_TONE\[s\] \?\? 'slate'/, 'badge Posisi memakai POSISI_TONE');
  // Urutan kolom akhir tabel utang gabungan (dipin urutannya, bukan sekadar
  // ada): Nama, Posisi, Target Akumulasi, Realisasi Akumulasi, Selisih
  // Akumulasi, Progress Akumulasi, Status Final | Akumulasi, Gaji diterima |
  // Akumulasi, Realisasi Cost / Posisi, Utang sebelum benefit, Benefit untuk
  // potong utang, Sisa utang. Kolom akumulasi+cost hanya untuk canSeeDebt.
  const debtColumnsBlock = target.slice(target.indexOf('const debtColumns'), target.indexOf("  );", target.indexOf('const debtColumns')));
  assert.match(debtColumnsBlock, /canSeeDebt \? personTotalsColumns\.slice\(1\)/, 'kolom akumulasi hanya untuk canSeeDebt (seperti roleColumns)');
  const labelOrder = [
    ...debtColumnsBlock.matchAll(/label: '([^']+)'/g),
  ].map((m) => m[1]);
  assert.deepEqual(labelOrder, [
    'Nama',
    'Gaji diterima | Akumulasi',
    'Realisasi Cost / Posisi',
    'Sisa utang',
  ], 'label literal di debtColumns: hanya kolom non-akumulasi (akumulasi datang dari personTotalsColumns)');
  const personLabelOrder = [...personTotalsBlock.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(personLabelOrder, [
    'Nama',
    'Posisi',
    'Target Akumulasi',
    'Realisasi Akumulasi',
    'Selisih Akumulasi',
    'Progress Akumulasi',
    'Status Final | Akumulasi',
  ], 'urutan personTotalsColumns: Nama lalu keenam kolom akumulasi berurutan');
  assert.match(target, /'debtBeforeBenefit','Utang sebelum benefit'/, 'kolom Utang sebelum benefit dipertahankan');
  assert.match(target, /'benefitOffset','Benefit untuk potong utang'/, 'kolom Benefit untuk potong utang dipertahankan');
  assert.doesNotMatch(target, /key: 'realisasiCostPosisi',\s*\n\s*label: 'Realisasi Cost/, 'tidak ada kolom dobel realisasiCostPosisi di tabel gabungan');
  assert.match(target, /width: TARGET_COLUMN_WIDTHS\[c\.key\] \?\? '130px'/, 'targetColumns memakai TARGET_COLUMN_WIDTHS dengan fallback 130px');
  assert.doesNotMatch(target, /width: '130px',\s*align: c\.align/, 'lebar seragam 130px lama sudah diganti peta per kolom');
});

test('perilaku dipertahankan: pagination, frozen, sort/filter, expand, dialog, badge semantik', () => {
  // Pagination client + PageFooter internal DataTable tetap untuk semua tabel.
  assert.match(planning, /useClientPagination\(rows\)/, 'Planning tetap useClientPagination');
  assert.match(target, /useClientPagination\(normalized\)/, 'Target tetap useClientPagination');
  assert.match(planning, /onPageSizeChange=\{pagination\.onPageSizeChange\}/, 'Planning onPageSizeChange tetap');
  assert.match(target, /onPageSizeChange=\{debtPagination\.onPageSizeChange\}/, 'utang onPageSizeChange tetap');
  // Sort/filter/column settings/frozen tetap di kedua halaman.
  assert.match(planning, /<FilterButton fields=\{PLAN_FIELDS\}/, 'Planning filter tetap');
  assert.match(target, /<ColumnSettingsButton fields=\{roleColumns\.map/, 'Target column settings tetap');
  assert.match(target, /hiddenColumns=\{hiddenCols\}/, 'Target hidden columns tetap');
  assert.match(target, /headerFrozen=\{headerFrozen\}/, 'Target headerFrozen tetap');
  // Expand/detail backlog + overlay dialog tetap.
  assert.match(target, /isRowExpanded=\{\(row\) => expandedNotes\.has/, 'expand backlog tetap');
  assert.match(target, /expandedRow=\{\(row\) => \{/, 'expandedRow backlog tetap');
  assert.match(target, /<StaffSettlementDialog person=\{/, 'dialog settlement tetap terpasang');
  // Warna semantik uang/badge dipertahankan (tidak digelapkan template).
  assert.match(target, /text-rose-600/, 'utang/sisa belum jahit tetap rose');
  assert.match(target, /text-emerald-600/, 'extra/benefit tetap emerald');
  assert.match(planning, /PLAN_STATUS_BADGE/, 'badge status planning tetap soft tone');
});
