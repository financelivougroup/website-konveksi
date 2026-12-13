import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Rollout TEMPLATE FINAL parsial untuk blok DataTable generik App.tsx
// (variant app) yang melayani view production-data: register-jahit,
// daftar-libur, register-penjahit. register-client ('Client') dan register-
// penjahit ('Penjahit') juga hidup sebagai tab di dalam ContactPage; tab
// tersebut memakai DataTable plain milik ContactPage, BUKAN blok ini, jadi
// blok ini tidak mengklaim view tersebut. Kontrak parent
// (fillTemplate/TABLE_TEMPLATE_*) belum tersedia di DataTable.tsx saat
// rollout ini ditulis (terverifikasi: mtime DataTable.tsx tidak berubah
// selama polling), jadi cat diterapkan lewat prop eksplisit yang sudah ada
// ada dan terverifikasi: hexPalette + selectCheckboxSquare +
// selectColumnCentered + truncateCells. Kontrak fillTemplate parent
// ditaratkan di pertengahan sesi: fillTemplate mematikan resize HANYA
// bila columnsResizable tidak ditulis eksplisit, dan prop eksplisit
// tabel selalu menang atas fillTemplate (fillTemplate tidak dioper blok
// ini). Blok tidak memakai fillTemplate agar bodyTextClass/rowHeight
// settings tidak tertimpa default template. columnsResizable={true}
// eksplisit dikunci agar resize persisten tidak bisa mati diam-diam bila
// parent kelak menyambungkan effectiveColumnsResizable ke body.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const table = read('src/components/Table/DataTable.tsx');

// Blok DataTable generik: satu-satunya <DataTable di App.tsx.
const genericBlock = (() => {
  const start = app.indexOf('<DataTable');
  assert.ok(start > -1, 'blok DataTable generik ditemukan di App.tsx');
  assert.equal(app.indexOf('<DataTable', start + 1), -1, 'hanya ada satu blok DataTable generik di App.tsx');
  const end = app.indexOf('/>', start);
  assert.ok(end > start, 'blok DataTable generik tertutup');
  return app.slice(start, end + 2);
})();

const viewExclusion = app.match(/!\[([\s\S]*?)\]\.includes\(currentView\)/);
assert.ok(viewExclusion, 'daftar pengecualian view blok generik ditemukan');

test('prop cat template final terpasang pada blok generik App (variant app)', () => {
  assert.match(
    genericBlock,
    /(?<![\w-])hexPalette(?=[\s/>])/,
    'hexPalette dipasang: header #F2F4F7/#101828, zebra #FFFFFF/#F9FAFA, hover #F2F4F7, selected #EAF0FE, pemisah #F0F0F0',
  );
  assert.match(genericBlock, /(?<![\w-])selectCheckboxSquare(?=[\s/>])/, 'selectCheckboxSquare dipasang: kotak 16px radius 4');
  assert.match(genericBlock, /(?<![\w-])selectColumnCentered(?=[\s/>])/, 'selectColumnCentered dipasang: kolom select 40px inset 12');
  assert.match(genericBlock, /(?<![\w-])truncateCells(?=[\s/>])/, 'truncateCells dipasang: teks outlier terpotong di batas kolomnya sendiri');
  assert.match(
    genericBlock,
    /surfaceClassName="rounded-none border-0 bg-white dark:bg-card shadow-none"/,
    'surface tanpa outline terlihat (rounded-none border-0 shadow-none, bg-white)',
  );
  assert.match(
    genericBlock,
    /headerRowClassName="\[&>th\]:font-medium"/,
    'headerRowClassName hanya font-medium (12px medium template final); ukuran/uppercase/weight dasar app dipertahankan',
  );
  // Nilai hex hidup sekali sebagai konstanta literal di DataTable.tsx.
  assert.match(table, /HEX_PALETTE_HEADER_STICKY = 'sticky top-0 z-40 bg-\[#F2F4F7\] dark:bg-card'/, 'header bg #F2F4F7');
  assert.match(table, /HEX_PALETTE_HEADER_TEXT = '\[&>th\]:text-\[#101828\] dark:\[&>th\]:text-foreground'/, 'teks header #101828');
  assert.match(table, /HEX_PALETTE_ROW_ODD = 'bg-\[#FFFFFF\] dark:bg-card'/, 'baris ganjil #FFFFFF');
  assert.match(table, /HEX_PALETTE_ROW_EVEN = 'bg-\[#F9FAFA\] dark:bg-muted\/40'/, 'baris genap #F9FAFA');
  assert.match(table, /HEX_PALETTE_ROW_HOVER = 'hover:bg-\[#F2F4F7\] dark:hover:bg-muted'/, 'hover #F2F4F7');
  assert.match(table, /HEX_PALETTE_ROW_SELECTED = 'bg-\[#EAF0FE\] dark:bg-accent\/70'/, 'selected #EAF0FE');
  assert.match(table, /HEX_PALETTE_SEPARATOR = '\[&:not\(:last-child\)>td\]:shadow-\[inset_0_-1px_0_0_#F0F0F0\]'/, 'pemisah horizontal #F0F0F0 (shadow inset)');
  assert.match(table, /SELECT_COLUMN_WIDTH_CENTERED = 40/, 'kolom select centered 40px');
  assert.match(table, /\[&_button\[role=checkbox\]\]:rounded-\[4px\]/, 'radius checkbox 4px');
  assert.match(table, /\[&_button\[role=checkbox\]\]:h-\[16px\]/, 'tinggi checkbox 16px');
});

test('resize/reorder varian app TIDAK dimatikan pada blok generik', () => {
  assert.match(genericBlock, /columnsResizable=\{true\}/, 'columnsResizable={true} eksplisit dikunci pada blok generik (mengunci resize persisten app)');
  assert.doesNotMatch(genericBlock, /columnsResizable=\{false\}/, 'columnsResizable={false} dilarang pada blok generik');
  assert.doesNotMatch(genericBlock, /fillTemplate/, 'fillTemplate TIDAK dipakai: akan menimpa bodyTextClass/rowHeight settings dan, bila prop eksplisit diganggu parent, berisiko mematikan resize');
  assert.match(genericBlock, /onResizeColumn=/, 'onResizeColumn tetap ada (resize persisten)');
  assert.match(genericBlock, /onReorderColumn=/, 'onReorderColumn tetap ada (reorder persisten)');
  // Kontrak parent final: effectiveColumnsResizable menang atas
  // columnsResizable mentah, dan columnsResizable={true} eksplisit selalu
  // menang atas fillTemplate (fillTemplate tidak dioper blok ini).
  assert.match(table, /const effectiveColumnsResizable = columnsResizable \?\? \(fillTemplate \? false : true\);/, 'columnsResizable={true} eksplisit mengunci effectiveColumnsResizable=true');
  assert.match(genericBlock, /onRenameColumn=/, 'onRenameColumn tetap ada');
  assert.match(genericBlock, /onUpdateNote=/, 'onUpdateNote tetap ada');
  assert.match(genericBlock, /onSetSource=/, 'onSetSource tetap ada');
  assert.match(genericBlock, /onSortColumn=/, 'onSortColumn tetap ada');
  assert.match(genericBlock, /condColors=\{settings\.condColors\}/, 'condColors dari settings tetap');
  assert.match(genericBlock, /rowHeight=\{settings\.rowHeight\}/, 'rowHeight dari settings tetap');
  assert.match(genericBlock, /editable=\{config\.editable\}/, 'editable dari config tetap');
  assert.match(genericBlock, /sorts=\{settings\.sorts\}/, 'sorts dari settings tetap');
});

test('rantai routing: blok generik melayani production-data (register-jahit/daftar-libur/register-penjahit)', () => {
  const excluded = viewExclusion[1];
  for (const view of ['production-data', 'register-jahit', 'daftar-libur']) {
    assert.doesNotMatch(excluded, new RegExp(`'${view}'`), `'${view}' tidak ada di daftar pengecualian → masuk blok generik`);
  }
  // currentView diturunkan dari state; effectiveModule = activeSubModule
  // bila combined view, selain itu currentView apa adanya.
  assert.match(app, /const isCombinedView = !isPipelineView && currentView === 'production-data';/, 'isCombinedView = production-data');
  assert.match(app, /const effectiveModule = isPipelineView \? 'production-monitoring' : \(isCombinedView \? activeSubModule : currentView\);/, 'effectiveModule memilih sub-tab saat combined view');
  assert.match(
    app,
    /subTabs=\{isCombinedView \? \[\{ id: 'register-jahit'[^\]]*\{ id: 'daftar-libur'[^\]]*\{ id: 'register-penjahit'/,
    'sub-tab combined view: register-jahit, daftar-libur, register-penjahit',
  );
  assert.match(app, /useState<ModuleId>\('register-jahit'\);/, 'default activeSubModule register-jahit');
  assert.match(app, /if \(view === 'production-data'\) setActiveSubModule\('register-jahit'\);/, 'pindah ke production-data menyemai register-jahit');
  // register-penjahit sebagai currentView top-level dikecualikan (halaman
  // ContactPage), tetapi sebagai sub-tab production-data tetap lewat blok
  // generik karena yang diuji daftar pengecualian adalah currentView.
  assert.match(excluded, /'register-penjahit'/, 'register-penjahit top-level ada di daftar pengecualian (ContactPage)');
  assert.match(excluded, /'register-client'/, 'register-client top-level ada di daftar pengecualian (ContactPage)');
  assert.match(excluded, /'vendor'/, 'vendor top-level ada di daftar pengecualian (ContactPage)');
  assert.match(app, /case 'register-jahit':/, 'data register-jahit dimuat untuk effectiveModule');
  assert.match(app, /case 'daftar-libur':/, 'data daftar-libur dimuat untuk effectiveModule');
  assert.match(app, /case 'register-penjahit':/, 'data register-penjahit dimuat untuk effectiveModule');
});

test('tidak ada border vertikal baru pada blok generik', () => {
  assert.doesNotMatch(genericBlock, /border-(e|s|l|r)(?![\w-])/, 'tidak ada border-e/s/l/r baru pada blok generik');
  assert.doesNotMatch(genericBlock, /\[&>t[dh]\]:border-(e|s|l|r)/, 'tidak ada border vertikal pada th/td blok generik');
  assert.doesNotMatch(genericBlock, /cellBorder/, 'cellBorder tidak dioper');
  assert.doesNotMatch(genericBlock, /divide-x/, 'divide-x tidak dipakai');
  assert.match(
    genericBlock,
    /headerRowClassName="\[&>th\]:font-medium"/,
    'headerRowClassName blok generik hanya font-medium (tanpa border vertikal)',
  );
});

test('bodyTextClass lama dipertahankan (default DataTable text-[13px]) — tidak menabrak rowHeight/condColors settings', () => {
  // Kontrak parent final: fillTemplate mengikat resize mati HANYA bila
  // caller tidak menulis columnsResizable eksplisit
  // (`columnsResizable ?? (fillTemplate ? false : true)`), dan prop
  // eksplisit selalu menang. Blok ini menulis columnsResizable={true}
  // eksplisit agar resize persisten varian app tetap hidup; fillTemplate
  // tidak dipakai karena akan menimpa bodyTextClass/rowHeight bila
  // caller tidak menulisnya — keduanya dipertahankan dari settings.
  assert.match(table, /const effectiveColumnsResizable = columnsResizable \?\? \(fillTemplate \? false : true\);/, 'kontrak parent: fillTemplate hanya mematikan resize bila columnsResizable tidak ditulis eksplisit');
  assert.match(table, /const effectiveBodyTextClass = bodyTextClass \?\? \(fillTemplate \? 'text-\[12px\] font-normal text-neutral-950 dark:text-foreground' : 'text-\[13px\]'\);/, 'kontrak parent: bodyTextClass eksplisit selalu menang atas fillTemplate');
  assert.ok((table.match(/effectiveColumnsResizable/g) ?? []).length > 1, 'effectiveColumnsResizable sudah tersambung ke body DataTable (enableResizing, sizing handler, resize handle)');
  assert.doesNotMatch(genericBlock, /bodyTextClass/, 'blok generik tidak mengoper bodyTextClass');
  assert.match(table, /base: effectiveBodyTextClass,/, 'base tabel memakai effectiveBodyTextClass (default text-[13px] bila bodyTextClass tidak dioper)');
});

test('wrapper px-6 bersama tidak diubah; tidak ada px-3 khusus blok generik', () => {
  // Di App.tsx tidak ada pembungkus px-6 khusus blok generik: struktur
  // TopBar/ViewTabs/Toolbar/SearchBar/DataTable telanjang di dalam
  // <SidebarInset>, dan padding px-6 melekat pada container varian app di
  // DataTable.tsx (containerClass) serta komponen layout bersama — ketiganya
  // di luar berkas yang boleh disentuh rollout ini.
  assert.doesNotMatch(app, /px-3/, 'App.tsx tidak memasang px-3 khusus untuk blok generik');
  assert.match(
    table,
    /: 'flex-1 min-h-0 min-w-0 flex flex-col px-6 pb-4 relative';/,
    'px-6 container varian app tetap di DataTable.tsx (tidak disentuh rollout ini)',
  );
});
