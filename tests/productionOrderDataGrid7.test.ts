import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cn } from '../src/lib/utils.ts';
import { brandTone } from '../src/lib/brandTone.ts';
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = read('src/pages/ProductionMonitoring.tsx');
const table = read('src/components/Table/DataTable.tsx');
const brandBadge = read('src/components/BrandBadge.tsx');
const checkboxUi = read('src/components/ui/checkbox.tsx');

// PO_LIST_COLUMN_WIDTHS tidak di-import langsung: tableStyles memakai alias
// '@/lib/utils' yang tidak dikenal runner node --test. Angkanya diparsing
// dari file sumbernya — yang juga menagih agar konstanta & halaman sinkron.
const PO_LIST_COLUMN_WIDTHS: Record<string, number> = (() => {
  const src = read('src/lib/tableStyles.ts');
  const m = src.match(/export const PO_LIST_COLUMN_WIDTHS = \{([\s\S]*?)\} as const;/);
  assert.ok(m, 'PO_LIST_COLUMN_WIDTHS ditemukan di tableStyles');
  const out: Record<string, number> = {};
  for (const [, key, val] of m[1].matchAll(/(\w+):\s*(\d+),/g)) out[key] = Number(val);
  return out;
})();


const rawColumnsBlock = () => {
  const start = page.indexOf('const rawColumns = useMemo');
  const end = page.indexOf('const handleImport', start);
  assert.ok(start > -1 && end > start, 'blok rawColumns ditemukan');
  return page.slice(start, end);
};

const listGridBlock = () => {
  const marker = page.indexOf("activeTab === 'all' && allView === 'list'");
  assert.ok(marker > -1, 'blok List ALL ditemukan');
  return page.slice(marker, marker + 5000);
};

test('surface grid Production Order List putih eksplisit dan scoped hanya di halaman ini', () => {
  const grid = listGridBlock();
  assert.match(grid, /surfaceClassName="[^"]*\bbg-white\b[^"]*dark:bg-card/, 'surface bg-white light / dark:bg-card');
  assert.match(grid, /surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"/, 'outline luar DIHAPUS: rounded-lg border-0 bg-white dark:bg-card shadow-none (tanpa garis terlihat)');
  // Default global DataTable/plain TIDAK berubah: tanpa prop surface tetap
  // rounded-none border-0, dan prop-nya opsional (tidak ada pemakai lain).
  assert.match(table, /isPlain && 'rounded-none border-0 shadow-none'/, 'default plain card tetap lama');
  assert.match(table, /surfaceClassName\?: string;/, 'prop surface opsional');
  assert.match(table, /'rounded-none border-0 shadow-none', fillTemplate && isPlain && 'rounded-lg border-0 bg-white dark:bg-card shadow-none', surfaceClassName\)/, 'surface eksplisit di-merge TERAKHIR lewat cn sehingga menang atas default plain maupun template');
  assert.match(table, /fillTemplate\?: boolean;/, 'prop fillTemplate opsional (template FINAL satu opt-in)');
  // Outline ganda dihapus: cabang List ALL tidak lagi memakai T_FILL
  // berborder (`bg-card border border-border`) — diganti flex wrapper
  // polos agar rantai tinggi fillHeight tetap jalan. Pemakai T_FILL lain
  // (Expense/Invoicing/dst.) tidak disentuh.
  assert.doesNotMatch(grid, /<div className=\{T_FILL\}>/, 'cabang List ALL tidak memakai T_FILL berborder lagi');
  assert.match(grid, /<div className="flex flex-1 min-h-0 flex-col overflow-hidden">[\s\S]*?<DataTable\s+variant="plain"\s+fillHeight/, 'wrapper polos tanpa border + fillHeight tetap');
  assert.doesNotMatch(page, /<div className=\{T_FILL\}>/, 'halaman ini tidak lagi memakai T_FILL di mana pun');
  // Jarak pinggir: wrapper konten cabang List ALL px-3 (12px), turun dari
  // px-6 lama (24px). Cabang lain (two-panel & scroll) tetap px-6.
  assert.match(page, /\(activeTab === 'all' && allView === 'list'\) \? 'px-3 pb-5 flex flex-col overflow-hidden'/, 'padding horizontal List ALL = px-3 (12px), dari px-6 (24px)');
  assert.match(page, /isTwoPanel \|\| \(activeTab === 'all' && allView === 'board'\) \? 'px-6 pb-5 flex flex-col overflow-hidden' : 'px-6 pb-5 overflow-auto'/, 'tab lain tetap px-6');
});

test('teks data utama hitam pekat font-normal tanpa bold; placeholder tetap muted', () => {
  const raw = rawColumnsBlock();
  assert.doesNotMatch(raw, /text-gray-700/, 'tidak ada text-gray-700 lagi di rawColumns');
  assert.doesNotMatch(raw, /font-semibold|font-bold/, 'sel data tidak di-bold');
  assert.match(raw, /font-normal text-neutral-950 dark:text-foreground/, 'sel utama hitam pekat font-normal');
  assert.match(raw, /text-gray-300/, 'placeholder em-dash tetap muted');
  const grid = listGridBlock();
  assert.match(grid, /bodyTextClass="text-\[12px\] font-normal text-neutral-950 dark:text-foreground"/, 'bodyTextClass hitam font-normal');
  assert.match(grid, /headerRowClassName="\[&>th\]:font-medium \[&>th\]:text-neutral-950 dark:\[&>th\]:text-foreground"/, 'header font-medium text-neutral-950 TANPA border vertikal antar kolom');
  // Semantik warna angka dipertahankan.
  assert.match(raw, /text-emerald-600/, 'angka tercapai tetap emerald');
  assert.match(raw, /text-red-600/, 'angka belum tercapai tetap merah');
});

test('TIDAK ada garis vertikal header di List ALL — hanya garis horizontal', () => {
  const grid = listGridBlock();
  // User menolak garis vertikal antar kolom di header (referensi c7 tanpa
  // border-e). headerRowClassName List ALL hanya font-medium + warna teks.
  assert.doesNotMatch(grid, /\[&>th\]:border-(e|s|l|r)\b/, 'tidak ada border vertikal pada th header List ALL');
  assert.doesNotMatch(table, /cellBorder:\s*true/, 'DataTable tidak mengaktifkan cellBorder global');
  assert.doesNotMatch(grid, /cellBorder/, 'halaman tidak mengoper cellBorder');
  // Header hanya garis bawah horizontal bawaan (headerBorder) + pemisah
  // baris body horizontal; tidak ada border vertikal di mana pun.
  assert.match(table, /headerBorder: true/, 'headerBorder horizontal tetap');
  assert.match(table, /ROW_SEPARATOR/, 'pemisah baris body horizontal tetap');
  assert.doesNotMatch(table, /\[&_td\]:border-e|\[&>td\]:border-e/, 'tidak ada border-e pada body cell');
});

test('resize kolom MATI khusus List ALL; default DataTable tetap resizable', () => {
  const grid = listGridBlock();
  assert.match(grid, /columnsResizable=\{false\}/, 'List ALL mematikan column resize');
  assert.equal((page.match(/columnsResizable=\{false\}/g) ?? []).length, 1, 'hanya satu grid yang mematikan resize');
  assert.match(table, /columnsResizable\?: boolean;/, 'prop opsional di DataTable');
  assert.match(table, /const effectiveColumnsResizable = columnsResizable \?\? \(fillTemplate \? false : true\);/, 'default true bila fillTemplate tidak aktif: grid lain tetap bisa resize seperti sebelumnya');
  assert.match(table, /columnsResizable: effectiveColumnsResizable,/, 'prop efektif diteruskan ke tableLayout.columnsResizable');
  assert.match(table, /columnsResizeMode: effectiveColumnsResizable \? 'onEnd' : undefined/, 'resize mode hanya aktif saat resizable');
  assert.match(table, /enableResizing: effectiveColumnsResizable && sizingColumns\[index\]\.enabled/, 'enableResizing kolom data false saat prop false');
  assert.match(table, /if \(!effectiveColumnsResizable\) return;/, 'handler sizing no-op saat resize mati');
  assert.match(table, /effectiveColumnsResizable \? localWidths : \{\}/, 'override lebar drag lama diabaikan saat resize mati');
  // Jalur plain (grid ini): handle resize tidak ter-render saat prop false.
  // Guard eksplisit `columnsResizable &&` selain getCanResize() — yang juga
  // sudah false karena enableResizing false (TanStack: getCanResize =
  // columnDef.enableResizing && table enableColumnResizing).
  assert.match(table, /effectiveColumnsResizable && header\.column\.getCanResize\(\) && <DataGridTableHeadRowCellResize header=\{header\} \/>/, 'plain header tidak merender handle resize saat false');
  // Yang TIDAK dimatikan: scroll horizontal viewport, kolom beku, header
  // sticky, observer viewport untuk sizing responsif stretchPlain.
  assert.match(table, /DataGridScrollArea/, 'scroll area tetap ada');
  assert.match(table, /columnsPinnable: hasFrozen/, 'pinning/frozen kolom tidak berubah');
  assert.match(table, /headerSticky: headerFrozen/, 'header sticky tidak berubah');
  assert.match(table, /new ResizeObserver\(measure\)/, 'observer viewport responsif tetap jalan');
  // Drag-reorder kolom plain memang tidak aktif di grid ini: halaman tidak
  // mengoper onReorderColumn, dan plain header tidak memasang dndRef.
  assert.doesNotMatch(grid, /onReorderColumn/, 'List ALL tidak mengoper onReorderColumn');
  assert.match(table, /if \(onReorderColumn === undefined\) return;/, 'drag-end plain selalu no-op tanpa handler halaman');
});

test('checkbox select-all + baris tegas ala c-data-grid-7, terpusat khusus grid ini', () => {
  const grid = listGridBlock();
  // Grid ini saja yang memilih versi terpusat; prop opsional default false.
  assert.match(grid, /selectColumnCentered(?=[\s/>])/, 'List ALL mengeset selectColumnCentered');
  assert.equal((page.match(/selectColumnCentered/g) ?? []).length, 1, 'hanya satu grid yang memakainya');
  assert.match(table, /selectColumnCentered\?: boolean;/, 'prop opsional di DataTable');
  assert.match(table, /SELECT_COLUMN_WIDTH_CENTERED = 40/, 'lebar kolom centered 40px (12 + 16 + 12 — inset padding sel)');
  assert.match(table, /size: effectiveSelectColumnCentered \? SELECT_COLUMN_WIDTH_CENTERED : SELECT_COLUMN_WIDTH/, 'ukuran kolom mengikuti prop efektif (eksplisit ?? fillTemplate)');
  assert.match(table, /headerClassName: 'text-center align-middle pe-0', cellClassName: 'text-center align-middle'/, 'checkbox header+body ditengahkan; header pe-0 meniadakan [^:has([role=checkbox])] di ReUI agar inset simetris');
  assert.match(table, /hasSelection \? \(effectiveSelectColumnCentered \? SELECT_COLUMN_WIDTH_CENTERED : SELECT_COLUMN_WIDTH\) : 0/, 'sizing tetap memesan lebar select 40px walau resize mati');
  assert.match(table, /: \{ headerClassName: 'pe-0', cellClassName: 'pe-0' \}/, 'default lama rata-kiri tetap utuh');
  // Kotak ala c7 SCOPED ke grid ini lewat selectCheckboxSquare (prop lama string kelas, sudah dihapus): radius
  // agak melengkung 4px (bukan kotak tajam 2px, bukan bulat penuh), ukuran final 16px, outline
  // unchecked LEMBUT neutral-300 — BUKAN border-primary pekat. State
  // checked/indeterminate tetap bg+border primary dengan glyph putih.
  assert.match(grid, /(?<![\w-])selectCheckboxSquare(?=[\s/>])/, 'List ALL mengeset selectCheckboxSquare');
  assert.doesNotMatch(grid, /selectCheckboxSquare (prop lama string kelas, sudah dihapus)/, 'halaman tidak lagi mengoper string kelas checkbox (runtime-joined class tidak ter-generate Tailwind)');
  assert.match(table, /\[&_button\[role=checkbox\]\]:rounded-\[4px\]/, 'radius checkbox c7 final = 4px (agak melengkung dikit)');
  assert.match(table, /\[&_button\[role=checkbox\]\]:border-neutral-300/, 'outline unchecked lembut neutral-300, bukan border-primary pekat');
  assert.match(table, /\[&_button\[role=checkbox\]\]:bg-white/, 'isi unchecked putih');
  assert.match(table, /\[&_button\[role=checkbox\]\]:h-\[16px\]/, 'tinggi checkbox final 16px');
  assert.match(table, /\[&_button\[role=checkbox\]\]:w-\[16px\]/, 'lebar checkbox final 16px');
  assert.match(table, /\[&_button\[role=checkbox\]\]:data-\[state=checked\]:bg-primary[^']*\[&_button\[role=checkbox\]\]:data-\[state=checked\]:border-primary/, 'tercentang: bg+border primary');
  assert.match(table, /\[&_button\[role=checkbox\]\]:data-\[state=indeterminate\]:bg-primary[^']*\[&_button\[role=checkbox\]\]:data-\[state=indeterminate\]:border-primary/, 'indeterminate: bg+border primary');
  assert.doesNotMatch(table, /\[&_button\[role=checkbox\]\]:(?!data-|dark:)[a-z-]*border-primary/, 'border-primary hanya untuk state checked/indeterminate, tidak untuk outline unchecked');
  // MECHANISM VISUAL CHECKED (bug screenshot user: semua kotak putih kosong
  // padahal Import (50) + baris terpilih). Terukur di render nyata SEBELUM fix:
  // state Radix checked sempurna (51/51, aria-checked true, Indicator+svg
  // Check 16px block rgb(250 250 250) rendered), TETAPI computed
  // backgroundColor tombol tetap rgb(255 255 255) dan border tetap
  // neutral-300. Akarnya: aturan turunan
  // `[&_button[role=checkbox]]:data-[state=checked]:bg-primary` turun
  // menjadi `.wrapper [data-state=checked] button[role=checkbox]`
  // (0,1,0) — kandas, TIDAK PERNAH match tombol yang membawa
  // data-state-nya sendiri; yang match hanyalah bg-white unchecked
  // turunan (0,2,0) sehingga kotak checked tetap putih dan glyph putih
  // tak terlihat di atas putih. Perbaikan: selektor yang menempel
  // PADA tombol itu sendiri (`button[role=checkbox][data-state=checked]`
  // di dalam wrapper scoped, specificity (0,3,0) menang atas bg-white
  // (0,2,0)) + text-primary-foreground scoped agar glyph Check/Minus
  // putih tegas. Ketiga pasangannya wajib literal di KEDUA wrapper.
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=checked\]\]:bg-primary/, 'checked bg-primary menempel pada tombol (selector [data-state] di tombol, bukan turunan kandas)');
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=checked\]\]:border-primary/, 'checked border-primary menempel pada tombol');
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=indeterminate\]\]:bg-primary/, 'indeterminate bg-primary menempel pada tombol');
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=indeterminate\]\]:border-primary/, 'indeterminate border-primary menempel pada tombol');
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=checked\]\]:text-primary-foreground/, 'glyph Check putih tegas saat checked (text scoped)');
  assert.match(table, /\[&_button\[role=checkbox\]\[data-state=indeterminate\]\]:text-primary-foreground/, 'glyph Minus putih tegas saat indeterminate (text scoped)');
  assert.match(table, /SELECT_CHECKBOX_SQUARE_CLASS[\s\S]{0,2600}\[&_button\[role=checkbox\]\[data-state=checked\]\]:text-primary-foreground/, 'mekanisme checked-at-tombol hidup di SELECT_CHECKBOX_SQUARE_CLASS literal (wrapper body)');
  assert.match(table, /SELECT_CHECKBOX_SQUARE_HEADER_CLASS[\s\S]{0,2600}\[&_button\[role=checkbox\]\[data-state=checked\]\]:text-primary-foreground/, 'mekanisme checked-at-tombol hidup juga di wrapper HEADER literal');
  assert.equal((table.match(/\[&_button\[role=checkbox\]\[data-state=checked\]\]:bg-primary/g) ?? []).length, 2, 'checked-at-tombol bg-primary ada di KEDUA wrapper literal (body + header)');
  assert.equal((table.match(/\[&_button\[role=checkbox\]\[data-state=indeterminate\]\]:text-primary-foreground/g) ?? []).length, 2, 'indeterminate text scoped ada di KEDUA wrapper literal (body + header)');
  // Lingkupnya HANYA grid ini: prop opsional DataTable diteruskan lewat
  // selector scoped `[&_button[role=checkbox]]:` ke tombol Radix ReUI.
  // role (bukan data-slot): Radix checkbox tidak menaruh data-slot, hanya
  // role="checkbox" — selector data-slot tidak akan pernah match.
  // ui/checkbox global utuh.
  //
  // Prop-nya boolean + daftar kelas LITERAL sekali di DataTable, bukan
  // string kelas dari halaman: Tailwind tidak menghasilkan CSS untuk kelas
  // yang dirangkai runtime (prefix + prop) — terverifikasi via CSS build.
  assert.match(table, /SELECT_CHECKBOX_SQUARE_CLASS\s*=\s*'block h-full w-full [^']*\[&_button\[role=checkbox\]\]:rounded-\[4px\][^']*\[&_button\[role=checkbox\]\]:border-neutral-300[^']*\[&_button\[role=checkbox\]\]:h-\[16px\][^']*'/, 'daftar kelas checkbox c7 literal di DataTable (terlihat scanner Tailwind)');
  assert.match(table, /<span className=\{SELECT_CHECKBOX_SQUARE_CLASS\}>/, 'wrapper select memakai konstanta literal');
  assert.doesNotMatch(table, /\$\{selectCheckbox/, 'tidak ada kelas Tailwind yang dirangkai runtime dari prop');
  assert.equal((page.match(/selectCheckboxSquare(?=[\s/>])/g) ?? []).length, 1, 'hanya List ALL yang mengeset selectCheckboxSquare');
  assert.match(table, /selectCheckboxSquare\?: boolean;/, 'prop selectCheckboxSquare opsional di DataTable');
  assert.match(table, /const effectiveSelectCheckboxSquare = selectCheckboxSquare \?\? fillTemplate \?\? false;/, 'default false tanpa fillTemplate: grid lain tetap kotak global');
  // ALIGNMENT header↔body — DIPERBARUI untuk bug vertikal header:
  // wrapper body tetap `SELECT_CHECKBOX_SQUARE_CLASS` (block h-full
  // w-full, TANPA flex vertikal baru — posisi body tidak bergerak sama
  // sekali); wrapper HEADER kini konstanta TERPISAH
  // `SELECT_CHECKBOX_SQUARE_HEADER_CLASS` = daftar scoped yang sama
  // persis ditambah `flex items-center` (centering VERTIKAL saja,
  // TANPA justify-center). Terukur render nyata: sebelum fix pusat
  // vertikal checkbox header −11px dari pusat baris header/teks Status
  // (menempel tepi atas); sesudah fix delta −0.5px vs th (0px vs span
  // teks Status) — dalam ambang <=2px. Sumbu horizontal TIDAK berubah:
  // delta x header↔baris tetap 0px (inset 12px, kolom 40px, box 16px)
  // karena `justify-center` sengaja tidak dipakai (pernah +6px). Body
  // tetap dicentang dari cellDef `flex items-center justify-center`.
  assert.match(table, /const SELECT_CHECKBOX_SQUARE_HEADER_CLASS\s*=/, 'konstanta wrapper header khusus ada');
  assert.match(table, /'flex h-full w-full items-center \[&_button\[role=checkbox\]\]:rounded-\[4px\]/, 'wrapper HEADER: flex items-center (centering vertikal saja) + scoped literal utuh');
  assert.doesNotMatch(table, /SELECT_CHECKBOX_SQUARE_HEADER_CLASS[\s\S]{0,400}justify-center/, 'wrapper header TANPA justify-center (horizontal tidak disentuh; justify pernah +6px)');
  assert.match(table, /'block h-full w-full \[&_button\[role=checkbox\]\]:rounded-\[4px\][^']*\[&_button\[role=checkbox\]\](?!\[data-state)[^']*data-\[state=checked\]/, 'wrapper BODY tetap block h-full w-full tanpa flex header (posisi body tidak bergerak)');
  assert.doesNotMatch(table, /SELECT_CHECKBOX_SQUARE_CLASS\s*=\s*'[^']*items-center/, 'wrapper body TANPA items-center baru (hanya header yang diturunkan)');
  assert.equal((table.match(/<span className=\{SELECT_CHECKBOX_SQUARE_CLASS\}>/g) ?? []).length, 1, 'wrapper body memakai SELECT_CHECKBOX_SQUARE_CLASS tepat 1x');
  assert.equal((table.match(/<span className=\{SELECT_CHECKBOX_SQUARE_HEADER_CLASS\}>/g) ?? []).length, 1, 'wrapper header memakai SELECT_CHECKBOX_SQUARE_HEADER_CLASS tepat 1x');
  assert.match(table, /className="flex items-center justify-center"/, 'cellDef body select memakai flex centering identik header');
  assert.match(checkboxUi, /h-4 w-4 shrink-0 rounded-sm border border-primary/, 'ui checkbox GLOBAL tetap default lama (tidak diubah grid ini)');
  assert.match(checkboxUi, /data-\[state=checked\]:bg-primary/, 'tercentang primary global');
  assert.match(checkboxUi, /group-data-\[state=indeterminate\]\/checkbox:hidden/, 'indeterminate memakai Minus');
  // `rounded-full` di DataTable hanya milik badge status generik (baris
  // ~749, bukan jalur checkbox); jalur select tidak meng-override radius.
  assert.doesNotMatch(table, /DataGridTableRowSelect[^>]*rounded-full|rounded-full[^>]*DataGridTableRowSelect/, 'tidak ada override rounded-full pada chip checkbox select');
  // Fungsi dipertahankan: komponen ReUI yang sama dengan c7 + stopPropagation.
  assert.match(table, /<DataGridTableRowSelectAll \/>/, 'select-all header (DataGridTableRowSelectAll)');
  assert.match(table, /<DataGridTableRowSelect row=\{row\} \/>/, 'checkbox per baris (DataGridTableRowSelect)');
  assert.match(table, /onClick=\{\(e\) => e\.stopPropagation\(\)\}/, 'klik checkbox tidak memicu row click');
});

test('Client per-nama-brand: HANYA Jojocara hijau, Cassca ungu, Livou biru', () => {
  // Pemetaan per nama (case-insensitive) — sumber kebenaran brandTone.
  assert.equal(brandTone('Jojocara'), 'green');
  assert.equal(brandTone('JOJOCARA'), 'green');
  assert.equal(brandTone(' jojocara '), 'green');
  assert.equal(brandTone('Cassca'), 'purple');
  assert.equal(brandTone('Livou'), 'blue');
  assert.equal(brandTone('Lainnya'), 'neutral');
  // Kelas hasil akhir tiap tone lewat cn yang sama dengan komponen.
  const toneFor = (brand: string) =>
    cn(
      'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium',
      brandTone(brand) === 'purple'
        ? 'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300'
        : brandTone(brand) === 'blue'
          ? 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300'
          : brandTone(brand) === 'green'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-300'
            : 'border-border bg-muted text-muted-foreground',
    );
  assert.match(toneFor('Cassca'), /bg-purple-50/);
  assert.match(toneFor('Cassca'), /text-purple-700/);
  assert.match(toneFor('Livou'), /bg-blue-50/);
  assert.match(toneFor('Livou'), /text-blue-700/);
  assert.match(toneFor('Jojocara'), /bg-emerald-50/);
  assert.match(toneFor('Jojocara'), /text-emerald-700/);
  assert.match(toneFor('Jojocara'), /border-emerald-200/);
  // Implementasi lama yang SALAH (semua client hijau) sudah hilang.
  assert.doesNotMatch(page, /tone="green"/, 'tidak ada tone green paksa di halaman');
  assert.doesNotMatch(brandBadge, /\btone\??:/, 'prop tone dihapus dari BrandBadge');
  assert.doesNotMatch(read('src/lib/brandTone.ts'), /BRAND_BADGE_GREEN_TONE/, 'konstanta paksa lama dihapus');
  assert.match(brandBadge, /green:\s*\n?\s*'border-emerald-200 bg-emerald-50 text-emerald-700/, 'TONES.green emerald di BrandBadge');
  assert.match(brandBadge, /TONES\[brandTone\(label\)\]/, 'BrandBadge membaca pemetaan per-nama');
});

test('row selection ala c-data-grid-7 tetap lewat state halaman, footer Pancake dipertahankan', () => {
  const grid = listGridBlock();
  assert.match(grid, /selectedRows=\{selectedRows\}/, 'selectedRows milik halaman');
  assert.match(grid, /onToggleRow=\{handleToggleRow\}/, 'handler toggle milik halaman');
  assert.doesNotMatch(grid, /selectedIds|DataGridPagination/, 'tidak ada state duplikat ala demo maupun footer Inggris ReUI');
  assert.match(grid, /<PageFooter/, 'footer Pancake eksternal tetap dipakai');
  assert.match(grid, /unit="work orders"/, 'unit footer tetap work orders');
  assert.match(table, /hasControlledSelection \? selectedRows/, 'selection terkontrol dari halaman');
});

test('lebar kolom List ALL dihitung dari teks nyata terukur — tidak ada sel mengecat ke tetangga', () => {
  // Metrik font Inter 12px terukur (Canvas measureText, browser harness):
  // lebar kolom = teks terpanjang + padding sel 24px (px-3) + jarak aman 10px.
  // padding sel ReUI default = px-3 (12px kiri + 12px kanan).
  const PAD = 24;
  const SAFE = 10;
  const measured = [
    // [key, teks terpanjang yang benar-benar tampil, lebar teks px]
    ['derivedStatus', 'Progress', 52], // badge: +20px padding badge +2px border → isi 74
    ['productNote', 'PDFF_DUMMY-QR-TEST_B-00_PRDN', 212], // teks nyata terpanjang: 28 char (Canvas 212px; DOM 220px)
    ['clientProductionCode', 'PO/02-CSC/2611/P028/B31/G0034/2026', 232],
    ['createdAt', '13/12/2026', 63], // header "Date Created" 76px yang menentukan
    ['brand', 'JOJOCARA', 66], // badge @10px medium uppercase: +16px padding +2px border → isi 84
    ['product', 'Dummy QR Test Product', 139], // produk nyata terpanjang di DB lokal: 21 char (Canvas/DOM 139px)
    ['productId', 'PROD-2026-000123', 116],
    ['variationId', 'CSC-TOP-17_B-03-XXL', 132],
    ['warna', 'Smoked Espresso', 102],
    ['size', 'One Size', 51],
  ] as const;
  const badgeExtra: Record<string, number> = { derivedStatus: 22, brand: 18, photo: 0 };
  // productNote diukur Canvas 212px tetapi DOM 220px (selera glyph T_CODE);
  // kolomnya membawa margin aman khusus 8px (bukan 10) — selisihnya
  // ditutup oleh ruang dalam 220px yang sudah hidup di kolom 244px.
  const safeExtra: Record<string, number> = { productNote: 8 };
  for (const [key, sample, w] of measured) {
    const col = PO_LIST_COLUMN_WIDTHS[key];
    assert.ok(col, `kolom ${key} ada di PO_LIST_COLUMN_WIDTHS`);
    const need = w + (badgeExtra[key] ?? 0) + PAD + (safeExtra[key] ?? SAFE);
    assert.ok(col >= need, `${key} "${sample}" ${w}px (+badge ${badgeExtra[key] ?? 0}) + pad ${PAD} + aman ${safeExtra[key] ?? SAFE} = ${need}px <= kolom ${col}px`);
  }
  // Header juga harus muat (font-medium 12px): "Kode Produksi Konveksi" 139px.
  assert.ok(PO_LIST_COLUMN_WIDTHS.productNote >= 139 + PAD + SAFE, 'header Kode Produksi Konveksi 139px muat di kolom productNote');
  assert.ok(PO_LIST_COLUMN_WIDTHS.createdAt >= 76 + PAD + SAFE, 'header Date Created 76px muat di kolom createdAt');
  assert.ok(PO_LIST_COLUMN_WIDTHS.variationId >= 66 + PAD + SAFE, 'header Variation ID muat');
  // Koreksi screenshot user: nilai 25 char `PDFF_CSC-TOP-17_B-03_PRDN`
  // (178px) sebelumnya terpotong ellipsis di kolom 212px; teks terpanjang
  // nyata 28 char (210px) wajib muat: 210 + pad 24 + aman 10 = 244px.
  assert.ok(PO_LIST_COLUMN_WIDTHS.productNote >= 212 + PAD + 8, 'kode 28 char terpanjang (212px Canvas) tampil PENUH tanpa ellipsis');
  assert.equal(PO_LIST_COLUMN_WIDTHS.productNote, 244, 'productNote = 244px (212 + 24 + 8; ruang dalam 220px vs DOM 220px — margin aman kecil, truncateCells jadi pengaman outlier)');
  assert.ok(PO_LIST_COLUMN_WIDTHS.productNote - PAD >= 220, 'ruang dalam productNote >= lebar DOM 220px teks 28 char');
  // Product menyusut dari 245px (contoh karangan 211px) ke teks produk
  // nyata terpanjang: 139 + 24 + 10 = 173, dibulatkan ke grid 5 = 180px. Jarak Product → Product ID
  // untuk baris tipikal kini sebanding Product ID → Variation ID.
  assert.equal(PO_LIST_COLUMN_WIDTHS.product, 180, 'product = 180px dari teks nyata terpanjang 139px, bukan 245px karangan');
  assert.ok(PO_LIST_COLUMN_WIDTHS.product >= 139 + PAD + SAFE, 'produk nyata terpanjang 21 char tampil penuh');
  assert.ok(PO_LIST_COLUMN_WIDTHS.product <= 190, 'Product tidak menyisakan ruang kosong ratusan px (ambang 190px)');
  // Foto: hanya em-dash (atau gambar 32px) — kolom ramping 66px cukup.
  assert.equal(PO_LIST_COLUMN_WIDTHS.photo, 66, 'kolom Foto ramping 66px (em-dash / foto 32px)');
  assert.ok(PO_LIST_COLUMN_WIDTHS.photo >= 32 + PAD, 'foto 32px muat di kolom Foto');

  // Total visible List ALL (termasuk kolom select 40px centered) — jujur
  // bertambah dari ~1446px lama karena teks yang sebelumnya meluber kini
  // dapat ruangnya sendiri; viewport menyerpih horizontal.
  const total = Object.values(PO_LIST_COLUMN_WIDTHS).reduce((a, b) => a + b, 0) + 40;
  assert.equal(total, 1669, 'total visible List ALL = 1669px (column select 36→40; sebelumnya ~1446px, versi pertama 1698px, koreksi lebar 1665px)');

  // Halaman benar-benar memakai angka konstanta itu di rawColumns.
  const raw = rawColumnsBlock();
  for (const key of Object.keys(PO_LIST_COLUMN_WIDTHS)) {
    assert.match(raw, new RegExp(`PO_W\\.${key}`), `rawColumns memakai PO_W.${key}`);
  }
  // Kolom di luar view List ALL TIDAK berubah perilakunya.
  for (const [key, w] of [['cuttingTotal', 90], ['sewingTotal', 90], ['kancingTotal', 90], ['finishingTotal', 90], ['sisa', 100], ['quantity', 150], ['variasiStatusLabel', 190], ['createdBy', 130]] as const) {
    assert.match(raw, new RegExp(`key: '${key}'[^}]*width: '${w}px'`), `${key} tetap ${w}px (di luar List ALL)`);
  }
});

test('perilaku selection: select-all ↔ kosong ↔ satu baris (replay updater ReUI)', () => {
  // ReUI menulis SELURUH RowSelectionState lewat
  // `onRowSelectionChange(updater)`. DataTable me-replay selisihnya
  // terhadap `rowSelection` terakhir (state halaman diformat ulang
  // sebagai map) lewat `toggleSelection` per id ke handler halaman
  // yang functional (`setSelectedRows(prev => toggle)`). Terverifikasi
  // render nyata (browser harness, dev :5173): select-all dari kosong
  // mencentang 50/50 baris + header checked + Import (50); select-all
  // kedua mengosongkan; satu baris → header indeterminate; baris yang
  // sama lagi → kosong. Karena replay terbukti bekerja, TIDAK perlu
  // prop set-page atomik baru — state halaman tetap sumber kebenaran.
  assert.match(table, /\(updater as \(old: RowSelectionState\) => RowSelectionState\)\(rowSelection\)/, 'updater function di-replay terhadap rowSelection terakhir');
  assert.match(table, /for \(const key of nextIds\) \{\s*if \(!current\.has\(asId\(key\)\)\) toggleSelection\(asId\(key\)\);/, 'ids baru di-toggle masuk');
  assert.match(table, /for \(const id of current\) \{\s*if \(!nextIds\.has\(String\(id\)\)\) toggleSelection\(id\);/, 'ids yang hilang di-toggle keluar');
  assert.match(table, /const rowSelection = useMemo<RowSelectionState>/, 'rowSelection dibentuk dari effectiveSelection halaman');
  assert.match(page, /const handleToggleRow = \(woId: string\) => setSelectedRows\(prev =>/, 'handler halaman functional prev=>toggle (replay berantai aman)');
  assert.doesNotMatch(table, /onSelectRows/, 'tidak ada prop set-page atomik (replay terbukti bekerja; state halaman tetap sumber kebenaran)');
});

test('palet hex List ALL scoped: header #F2F4F7/#101828, zebra #FFFFFF/#F9FAFA, pemisah #F0F0F0', () => {
  const grid = listGridBlock();
  assert.match(grid, /(?<![\w-])hexPalette(?=[\s/>])/, 'List ALL mengeset hexPalette');
  assert.equal((page.match(/hexPalette/g) ?? []).length, 1, 'hanya List ALL yang memakai palet hex');
  assert.match(table, /hexPalette\?: boolean;/, 'prop hexPalette opsional di DataTable');
  assert.match(table, /const effectiveHexPalette = hexPalette \?\? fillTemplate \?\? false;/, 'default false tanpa hexPalette/fillTemplate: grid lain tetap token lama');
  // Nilai hex PERSIS dari referensi user, ditulis literal sekali di DataTable.
  assert.match(table, /HEX_PALETTE_HEADER_STICKY = 'sticky top-0 z-40 bg-\[#F2F4F7\] dark:bg-card'/, 'header bg #F2F4F7 (sticky tetap menimpa), dark tetap token');
  assert.match(table, /HEX_PALETTE_HEADER_TEXT = '\[&>th\]:text-\[#101828\] dark:\[&>th\]:text-foreground'/, 'teks header #101828 (dark token foreground)');
  assert.match(table, /HEX_PALETTE_SEPARATOR = '\[&:not\(:last-child\)>td\]:shadow-\[inset_0_-1px_0_0_#F0F0F0\]'/, 'pemisah antar baris #F0F0F0 (shadow inset, bukan border vertikal)');
  assert.match(table, /HEX_PALETTE_ROW_ODD = 'bg-\[#FFFFFF\] dark:bg-card'/, 'baris ganjil #FFFFFF');
  assert.match(table, /HEX_PALETTE_ROW_EVEN = 'bg-\[#F9FAFA\] dark:bg-muted\/40'/, 'baris genap #F9FAFA');
  assert.match(table, /effectiveHexPalette \? HEX_PALETTE_HEADER_STICKY : 'sticky top-0 z-40 bg-white dark:bg-card'/, 'headerSticky default grid lain tetap bg-white');
  assert.match(table, /effectiveHexPalette \? HEX_PALETTE_SEPARATOR : ROW_SEPARATOR/, 'separator default tetap token border');
  assert.match(table, /rows\.indexOf\(row\) % 2 === 1 \? HEX_PALETTE_ROW_EVEN : HEX_PALETTE_ROW_ODD/, 'zebra genap/ganjil hanya jalur hex');
  // Baris terpilih tetap terbaca sebagai terpilih di atas zebra.
  assert.match(table, /HEX_PALETTE_ROW_SELECTED = 'bg-\[#EAF0FE\] dark:bg-accent\/70'/, 'selected #EAF0FE jelas di atas zebra');
  assert.match(table, /HEX_PALETTE_ROW_HOVER = 'hover:bg-\[#F2F4F7\] dark:hover:bg-muted'/, 'hover halus #F2F4F7');
  // Teks header halaman kini mengalir ke #101828 lewat palet (font-medium
  // dari headerRowClassName halaman dipertahankan, tanpa bold).
  assert.match(grid, /headerRowClassName="\[&>th\]:font-medium/, 'header tetap font-medium bukan bold');
});

test('pengaman clipping truncateCells opt-in hanya untuk List ALL; default DataTable false', () => {
  const grid = listGridBlock();
  assert.match(grid, /(?<![\w-])truncateCells(?=[\s/>])/, 'List ALL mengaktifkan truncateCells');
  assert.equal((page.match(/truncateCells/g) ?? []).length, 1, 'hanya satu grid yang mengaktifkannya');
  assert.match(table, /truncateCells\?: boolean;/, 'prop truncateCells opsional di DataTable');
  assert.match(table, /const effectiveTruncateCells = truncateCells \?\? fillTemplate \?\? false;/, 'default false tanpa truncateCells/fillTemplate: perilaku grid lain tidak berubah');
  assert.match(table, /effectiveTruncateCells[\s\S]{0,60}<span title=\{text\} className="block max-w-full truncate">/, 'sel teks polos dibungkus block max-w-full truncate dengan title teks penuh');
  assert.match(table, /: <span title=\{text\}>\{text\}<\/span>;/, 'jalur lama tanpa truncate tetap span polos');
  // Cakupan List ALL: delapan sel teks mentah yang memakai `render` kini
  // membawa truncate + title sendiri (span kode & teks polos), bukan hanya
  // mengandalkan jalur polos DataTable — karena SEMUA sel List ALL memakai
  // `render`, jalur polos saja tidak akan melindungi kode produksinya.
  const textSpans = rawColumnsBlock().match(/<span[^>]*><\{v\}|<span[^>]*>\{[^}]*\}<\/span>/g) ?? [];
  for (const key of ['productNote', 'clientProductionCode', 'createdAt', 'product', 'productId', 'variationId', 'warna', 'size']) {
    assert.match(rawColumnsBlock(), new RegExp(`key: '${key}'[\\s\\S]{0,400}truncate`), `${key} (render teks) membawa truncate sendiri`);
    assert.match(rawColumnsBlock(), new RegExp(`key: '${key}'[\\s\\S]{0,400}title=`), `${key} (render teks) membawa title tooltip`);
  }
  assert.ok(textSpans.length >= 8, `delapan sel teks List ALL terdeteksi (${textSpans.length})`);
  // Kolom Client di rawColumns memakai lebar terukur 118px; kolom brand di
  // cuttingQueueColumns TIDAK ikut berubah (tetap 130px).
  assert.match(rawColumnsBlock(), /key: 'brand', label: 'Client', width: `\$\{PO_W\.brand\}px`/, 'rawColumns Client = lebar terukur PO_W.brand (118px)');
  const cuttingBlock = page.slice(page.indexOf('cuttingQueueColumns'), page.indexOf('cuttingHistoryColumns'));
  assert.match(cuttingBlock, /key: 'brand', label: 'Client', width: '130px'/, 'kolom Client cuttingQueueColumns tetap 130px (bukan List ALL)');
  // Badge & render kustom TIDAK dibungkus: mereka mengendalikan tampilan sendiri.
  const cellBlock = table.slice(table.indexOf('cell: (ctx) =>'), table.indexOf('enableSorting: false,', table.indexOf('cell: (ctx) =>')));
  assert.match(cellBlock, /if \(col\.render\) return col\.render\(ctx\.row\.original\);/, 'render kustom menang sebelum jalur truncate');
  assert.match(cellBlock, /if \(col\.badge\)/, 'jalur badge tetap sebelum jalur truncate');
});
