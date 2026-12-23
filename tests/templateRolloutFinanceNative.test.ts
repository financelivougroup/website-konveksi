import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Rollout TEMPLATE FINAL (persis Production Order List ALL) ke Keuangan
// (Invoicing, Expense), Customer Service (Complain & Penalti — tabel utama +
// summary agregat), dan tabel native ui/table (Register Product, Register
// Material, Pancake Stock In + Variants).
//
// DataTable: satu-satunya opt-in adalah `fillTemplate` — prop eksplisit caller
// selalu menang, dan fillTemplate TIDAK menambah kolom select (kolom itu tetap
// hanya bila caller mengoper selectedRows+onToggleRow atau rowActions).
// Wrapper standalone `{T_FILL}` (berborder) diganti TABLE_TEMPLATE_WRAPPER
// (tanpa outline luar) dan padding horizontal konten px-6 -> px-3 lewat
// TABLE_TEMPLATE_EDGE_PAD pada div pengapit isi halaman; header halaman
// (px-6 pt-3) dipertahankan persis seperti halaman saudara yang sudah
// dirollout (TargetJahit/PlanningProduksi).
//
// Native: template diterapkan manual TANPA mengubah komponen ui/table global
// — override scoped pada TableHeader/TableBody + zebra via index + wrapper
// rounded-lg border-0. Pagination Pancake (server + PageFooter) dipertahankan
// persis; Register Product/Material memang belum punya pagination sama sekali
// (tidak ditambah dalam tugas styling ini).

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const invoicing = read('src/pages/InvoicingPage.tsx');
const expense = read('src/pages/ExpensePage.tsx');
const complain = read('src/pages/ComplainPenaltiPage.tsx');
const registerProduct = read('src/pages/RegisterProductPage.tsx');
const registerMaterial = read('src/pages/RegisterMaterialPage.tsx');
const pancake = read('src/pages/PancakeStockPage.tsx');

// Blok satu <DataTable ...> dari posisinya sampai penutup pertamanya (`/>` pertama).
const dataTableBlock = (src: string, start: number): string => {
  assert.ok(start > -1, 'tag DataTable ditemukan');
  const end = src.indexOf('/>', start);
  assert.ok(end > start, 'blok DataTable tertutup');
  return src.slice(start, end);
};

// Jendela 4000 karakter setelah tag cukup untuk menjangkau prop-prop
// DataTable; pencocokan prop di dalam jendela.
const tagWindow = (src: string, start: number): string => src.slice(start, start + 4000);

const tagBefore = (src: string, marker: string): number => {
  const at = src.indexOf(marker);
  assert.ok(at > -1, `marker ditemukan: ${marker.slice(0, 60)}`);
  return src.slice(0, at).lastIndexOf('<DataTable');
};

const invoicingStart = tagBefore(invoicing, 'columns={invoiceColumns}');
const expenseStart = tagBefore(expense, 'columns={expenseColumns}');
const complainStart = tagBefore(complain, 'columns={complainColumns}');
const summaryStart = tagBefore(complain, 'columns={summaryColumns}');

const invoicingTag = dataTableBlock(invoicing, invoicingStart);
const expenseTag = dataTableBlock(expense, expenseStart);
const complainUtag = dataTableBlock(complain, complainStart);
const complainSummaryTag = dataTableBlock(complain, summaryStart);

// ---------------------------------------------------------------- DataTable

test('Invoicing: fillTemplate pada satu-satunya DataTable, wrapper tanpa T_FILL, konten px-3', () => {
  assert.match(invoicingTag, /fillTemplate/, 'Invoicing mengeset fillTemplate');
  assert.match(invoicingTag, /variant="plain"/, 'variant plain dipertahankan');
  assert.match(invoicingTag, /fillHeight/, 'fillHeight dipertahankan');
  assert.doesNotMatch(invoicing, /T_FILL/, 'tidak ada T_FILL lagi di Invoicing');
  assert.match(invoicing, /className=\{TABLE_TEMPLATE_WRAPPER\}/, 'pembungkus standalone = TABLE_TEMPLATE_WRAPPER');
  assert.equal((invoicing.match(/TABLE_TEMPLATE_WRAPPER/g) ?? []).length, 2, 'import + pemakaian wrapper');
  assert.match(
    invoicing,
    /cn\('flex flex-col flex-1 min-h-0 pt-4 pb-5 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/,
    'wrapper konten px-6 -> px-3 (TABLE_TEMPLATE_EDGE_PAD)',
  );
  assert.doesNotMatch(invoicing, /px-6 pt-4/, 'tidak ada lagi px-6 pada wrapper konten');
  assert.match(invoicing, /<div className="px-6 pt-3 pb-0">/, 'header halaman tetap px-6 (seperti saudara yang sudah dirollout)');
  // Selection & pagination tidak berubah.
  assert.match(invoicingTag, /selectedRows=\{selectedRows\}/, 'selection terkontrol dipertahankan');
  assert.match(invoicingTag, /onToggleRow=\{handleSelectRow\}/, 'toggle handler dipertahankan');
  assert.match(invoicingTag, /onPageChange=\{setPage\}/, 'pagination halaman dipertahankan');
});

test('Expense: fillTemplate pada ledger saja; urutan terbaru-di-atas & lompat halaman pertama utuh', () => {
  assert.match(expenseTag, /fillTemplate/, 'Expense mengeset fillTemplate');
  assert.match(expenseTag, /variant="plain"/, 'variant plain dipertahankan');
  assert.match(expenseTag, /fillHeight/, 'fillHeight dipertahankan');
  assert.doesNotMatch(expense, /T_FILL/, 'tidak ada T_FILL lagi di Expense');
  assert.match(expense, /className=\{TABLE_TEMPLATE_WRAPPER\}/, 'pembungkus standalone = TABLE_TEMPLATE_WRAPPER');
  assert.equal((expense.match(/TABLE_TEMPLATE_WRAPPER/g) ?? []).length, 2, 'import + pemakaian wrapper');
  assert.match(
    expense,
    /cn\('flex flex-col flex-1 min-h-0 pt-4 pb-5 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/,
    'wrapper konten px-6 -> px-3 (TABLE_TEMPLATE_EDGE_PAD)',
  );
  assert.doesNotMatch(expense, /px-6 pt-4/, 'tidak ada lagi px-6 pada wrapper konten');
  assert.match(expense, /<div className="px-6 pt-3 pb-0">/, 'header halaman tetap px-6');
  // Perilaku bisnis yang disengaja TIDAK disentuh oleh styling ini: entri baru
  // di save -> halaman 1 (tabel terbaru-di-atas), bukan LAST_PAGE lama.
  assert.match(expense, /onPosted=\{\(\) => \{ setPage\(1\);/, 'entri baru tetap melompat ke halaman pertama (terbaru-di-atas)');
  assert.doesNotMatch(expense, /LAST_PAGE/, 'tidak ada perilaku LAST_PAGE/scroll-to-bottom yang dihidupkan kembali');
  assert.match(expenseTag, /selectedRows=\{selectedRows\}/, 'selection dipertahankan');
  assert.match(tagWindow(expense, expenseStart), /onPageChange=\{setPage\}/, 'pagination halaman dipertahankan');
});

test('Complain utama: fillTemplate + wrapper template + konten px-3; selection dipertahankan', () => {
  assert.match(complainUtag, /fillTemplate/, 'tabel utama complain mengeset fillTemplate');
  assert.match(complainUtag, /variant="plain"/, 'variant plain dipertahankan');
  assert.match(complainUtag, /fillHeight/, 'fillHeight dipertahankan');
  assert.doesNotMatch(complain, /T_FILL/, 'tidak ada T_FILL lagi di ComplainPenalti');
  assert.equal((complain.match(/className=\{TABLE_TEMPLATE_WRAPPER\}/g) ?? []).length, 2, 'kedua tabel dibungkus TABLE_TEMPLATE_WRAPPER');
  assert.equal((complain.match(/TABLE_TEMPLATE_WRAPPER/g) ?? []).length, 3, 'import + dua pemakaian wrapper');
  assert.match(
    complain,
    /cn\('flex flex-col flex-1 min-h-0 pt-4 pb-5 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/,
    'wrapper konten px-6 -> px-3 (TABLE_TEMPLATE_EDGE_PAD)',
  );
  assert.doesNotMatch(complain, /px-6 pt-4/, 'tidak ada lagi px-6 pada wrapper konten');
  assert.match(complainUtag, /selectedRows=\{selectedRows\}/, 'selection tabel utama dipertahankan');
  assert.match(complainUtag, /onToggleRow=\{handleToggleRow\}/, 'toggle handler tabel utama dipertahankan');
  assert.match(complainUtag, /onPageChange=\{pagination\.setPage\}/, 'pagination tabel utama dipertahankan');
});

test('Complain summary: fillTemplate TANPA selection — tidak ada kolom checkbox baru', () => {
  assert.match(complainSummaryTag, /fillTemplate/, 'tabel summary ikut template (cat saja)');
  assert.match(complainSummaryTag, /variant="plain"/, 'variant plain dipertahankan');
  assert.match(complainSummaryTag, /fillHeight/, 'fillHeight dipertahankan');
  // fillTemplate TIDAK menambah kolom select (kontrak DataTable): kolom itu
  // hanya muncul bila caller mengoper selectedRows+onToggleRow atau rowActions.
  // Summary tidak mengoper keduanya — jadi hasSelection tetap false di sana.
  assert.doesNotMatch(complainSummaryTag, /selectedRows/, 'summary tanpa selectedRows');
  assert.doesNotMatch(complainSummaryTag, /onToggleRow/, 'summary tanpa onToggleRow');
  assert.doesNotMatch(complainSummaryTag, /rowActions/, 'summary tanpa rowActions');
  assert.doesNotMatch(complainSummaryTag, /onViewDetail|onEditDetail|onDeleteRow/, 'summary tanpa aksi baris (sumber hasRowActions)');
  assert.match(complainSummaryTag, /onPageChange=\{summaryPagination\.setPage\}/, 'pagination summary dipertahankan');
});

// ------------------------------------------------------------------- native

const NATIVE_PAGES: Array<[string, string]> = [
  ['RegisterProductPage', registerProduct],
  ['RegisterMaterialPage', registerMaterial],
];

for (const [name, src] of NATIVE_PAGES) {
  test(`${name}: header #F2F4F7/#101828 sticky + zebra genap #F9FAFA + separator #F0F0F0 manual`, () => {
    assert.match(src, /<TableHeader[^>]*sticky top-0/, 'TableHeader sticky baris atas');
    assert.match(src, /<TableHeader[^>]*bg-\[#F2F4F7\]/, 'header bg #F2F4F7');
    assert.match(src, /\[&_th\]:text-\[#101828\]/, 'teks header #101828');
    assert.match(src, /\[&_th\]:font-medium/, 'header font-medium');
    assert.match(src, /\[&_th\]:text-\[12px\]/, 'header 12px');
    assert.match(src, /\[&_th\]:h-10/, 'header h-10 (40px)');
    assert.match(src, /\[&_th\]:px-3/, 'sel header px-3');
    // Zebra via index baris terlihat: ganjil #FFFFFF, genap (index 1,3,...) #F9FAFA.
    assert.match(src, /index % 2 === 1 \? 'bg-\[#F9FAFA\] dark:bg-muted\/40' : 'bg-\[#FFFFFF\] dark:bg-card'/, 'zebra genap #F9FAFA / ganjil #FFFFFF via index');
    assert.match(src, /hover:bg-\[#F2F4F7\]/, 'hover baris #F2F4F7');
    assert.match(src, /border-b-\[#F0F0F0\]/, 'separator horizontal #F0F0F0');
    assert.doesNotMatch(src, /border-(e|s|l|r)(-|"| |`)/, 'tidak ada garis vertikal antar kolom');
    // Body template.
    assert.match(src, /\[&_td\]:px-3 \[&_td\]:py-2/, 'sel body px-3 py-2 (baris tinggi 37px pada isi satu baris)');
    assert.match(src, /\[&_td\]:text-\[12px\] \[&_td\]:font-normal \[&_td\]:text-neutral-950/, 'body Inter 12px font-normal neutral-950');
    // Wrapper tabel: outline luar hilang.
    assert.match(src, /overflow-auto rounded-lg border-0/, 'wrapper tabel rounded-lg border-0 (outline hilang)');
    assert.doesNotMatch(src, /overflow-auto rounded-md border/, 'wrapper lama rounded-md border hilang');
    // Padding horizontal halaman: p-4 -> px-3 (12px), vertikal tetap 16px.
    assert.match(src, /flex min-h-0 flex-1 flex-col gap-4 px-3 py-4/, 'padding halaman px-3 py-4 (tepi konten ke tabel 12px)');
    // Tidak ada pagination baru dalam tugas styling ini.
    assert.doesNotMatch(src, /PageFooter/, 'tidak menambah pagination di halaman native ini');
  });
}

test('RegisterProduct: kode tetap mono, tanggal tabular, kedua tampilan membuka foto dan editor', () => {
  assert.match(registerProduct, /<span className="font-mono text-xs font-normal">\{row\.kodeProduk\}<\/span>/);
  assert.match(registerProduct, /<TableCell className="tabular-nums">/);
  assert.match(registerProduct, /<TableCell>\{row\.sampleCode\}<\/TableCell>/);
  assert.equal(registerProduct.match(/<DesignCover row=/g)?.length, 2);
  assert.match(registerProduct, /<ProductViewer/);
  assert.match(registerProduct, /<strong>\{row\.product\}<\/strong>/);
});

test('RegisterMaterial: ledger pembelian tanpa Material ID, tombol edit, atau filter nonaktif', () => {
  assert.doesNotMatch(registerMaterial, /^Material ID/, 'kolom Material ID dihapus');
  assert.doesNotMatch(registerMaterial, /row\.active \? 'Aktif' : 'Nonaktif'/, 'badge status katalog tidak dipakai lagi');
  assert.doesNotMatch(registerMaterial, /aria-label=\{`Edit \$\{row\.materialId\}`\}/, 'tombol edit katalog dihapus');
  assert.doesNotMatch(registerMaterial, /Tambah Material/, 'tombol tambah manual dihapus');
  assert.match(registerMaterial, /Terpakai Qty/, 'kolom terpakai ditampilkan');
  assert.match(registerMaterial, /Sisa Nilai/, 'kolom sisa ditampilkan');
});

test('Pancake: kedua tabel native template FINAL manual, PageFooter server pagination utuh', () => {
  assert.equal((pancake.match(/data-testid="table-scroll"/g) ?? []).length, 2, 'dua tabel (Stock In & Produk)');
  // Header: #F2F4F7 + #101828 hidup di TABLE_TH lokal (per-th, sticky) dan
  // pada kedua TableHeader; zebra genap #F9FAFA via index baris terlihat.
  assert.match(pancake, /const TABLE_TH = '[^']*sticky top-0/, 'TABLE_TH sticky');
  assert.match(pancake, /const TABLE_TH = '[^']*bg-\[#F2F4F7\]/, 'TABLE_TH bg #F2F4F7');
  assert.match(pancake, /const TABLE_TH = '[^']*text-\[#101828\]/, 'TABLE_TH teks #101828');
  assert.match(pancake, /const TABLE_TH = '[^']*font-medium/, 'TABLE_TH font-medium');
  assert.match(pancake, /const TABLE_TH = '[^']*h-10/, 'TABLE_TH h-10 (40px)');
  assert.match(pancake, /const TABLE_TH = '[^']*border-b-\[#F0F0F0\]/, 'TABLE_TH separator #F0F0F0');
  assert.equal((pancake.match(/<TableHeader className="[^"]*bg-\[#F2F4F7\][^"]*"/g) ?? []).length, 2, 'kedua TableHeader ber-bg #F2F4F7');
  assert.equal((pancake.match(/index % 2 === 1 \? 'bg-\[#F9FAFA\] dark:bg-muted\/40' : 'bg-\[#FFFFFF\] dark:bg-card'/g) ?? []).length, 2, 'zebra genap #F9FAFA via index pada kedua tabel');
  assert.equal((pancake.match(/border-b-\[#F0F0F0\] hover:bg-\[#F2F4F7\] dark:hover:bg-muted\/40/g) ?? []).length, 2, 'kedua baris data: separator #F0F0F0 + hover #F2F4F7');
  // Body: TABLE_TD px-3 py-2 dipertahankan persis (terpin pancakeVariants);
  // warna/weight template dari scoped [&_td] di TableBody (terakhir di cn).
  assert.match(pancake, /const TABLE_TD = 'px-3 py-2 align-middle text-\[12px\] whitespace-nowrap'/, 'TABLE_TD px-3 py-2 12px nowrap dipertahankan persis');
  assert.equal((pancake.match(/<TableBody className="[^"]*\[&_td\]:font-normal \[&_td\]:text-neutral-950/g) ?? []).length, 2, 'body kedua tabel font-normal neutral-950 via TableBody');
  assert.doesNotMatch(pancake, /tabular-nums/, 'angka Pancake tetap TANPA tabular-nums (pin pancakeVariants melarang; lihat deviations)');
  // Wrapper: border terlihat dihapus, rounded-t-md + border-b-0 hilang.
  assert.equal((pancake.match(/overflow-auto rounded-lg border-0 \[&>div\]:overflow-visible/g) ?? []).length, 2, 'kedua wrapper rounded-lg border-0 dan benar-benar overflow-auto');
  assert.doesNotMatch(pancake, /overflow-auto rounded-lg border-0 overflow-hidden/, 'overflow-hidden tidak boleh menimpa overflow-auto (mematiikan scroll vertikal)');
  assert.doesNotMatch(pancake, /rounded-t-md border border-b-0/, 'wrapper lama rounded-t-md border-b-0 hilang');
  assert.doesNotMatch(pancake, /border-b-0/, 'tidak ada lagi border-b-0');
  // Padding konten halaman ke tabel 12px; kartu ringkasan di atas tetap utuh.
  assert.match(pancake, /flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden px-3 py-4 pb-0/, 'padding halaman px-3 (12px)');
  // MonoId tetap mono penuh + title.
  assert.match(pancake, /function MonoId/, 'MonoId dipertahankan');
  assert.doesNotMatch(pancake, /text-right/, 'tidak ada rata kanan baru (kolom rata kiri dipertahankan)');
  // Penekanan warna per-kolom VARIANT_HEAD_CLASS/STOCK_IN_HEAD_CLASS dipertahankan.
  assert.match(pancake, /'\w[^']*': 'w-\[1%\] whitespace-nowrap'/, 'penekanan lebar per-kolom tetap ada');
  assert.equal((pancake.match(/TABLE_TH\} \$\{(STOCK_IN_HEAD_CLASS|VARIANT_HEAD_CLASS)\[/g) ?? []).length, 2, 'kedua header tetap memakai kelas per-kolom');
  // Pagination server Pancake + PageFooter persis.
  assert.equal((pancake.match(/<PageFooter/g) ?? []).length, 2, 'PageFooter Stock In & Produk tetap ada');
  assert.match(pancake, /unit="item"/, 'footer Stock In tetap unit item');
  assert.match(pancake, /unit="varian"/, 'footer Produk tetap unit varian');
  assert.match(pancake, /pageSizes=\{PANCAKE_PAGE_SIZES\}/, 'ukuran halaman Pancake dipertahankan');
});