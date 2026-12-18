import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const FILES = {
  receive: 'src/pages/ReceiveBarangPage.tsx',
  registerHarga: 'src/pages/RegisterHargaPage.tsx',
  kategoriBiaya: 'src/pages/KategoriBiayaPage.tsx',
  client: 'src/components/Contact/ClientTab.tsx',
  karyawan: 'src/components/Contact/KaryawanTab.tsx',
  vendor: 'src/components/Contact/VendorTab.tsx',
} as const;

const src = Object.fromEntries(Object.entries(FILES).map(([k, p]) => [k, read(p)]));

/** Blok JSX satu `<DataTable …>` pertama (dari `<DataTable` sampai `/>` penutupnya). */
function dataTableBlock(code: string): string {
  const start = code.indexOf('<DataTable');
  assert.ok(start > -1, 'blok <DataTable> ditemukan');
  const end = code.indexOf('/>', start);
  assert.ok(end > start, 'penutup <DataTable /> ditemukan');
  return code.slice(start, end);
}

/** Wrapper konten yang mengapit tabel: kemunculan terakhir sebelum tabel. */
function wrappingDivBefore(code: string): string {
  const start = code.indexOf('<DataTable');
  const before = code.slice(0, start);
  const idx = before.lastIndexOf('<div className=');
  assert.ok(idx > -1, 'ada <div> pembungkus sebelum tabel');
  return before.slice(idx, idx + 220);
}

test('6 tabel utama Receive/Master mengeset fillTemplate (template FINAL)', () => {
  for (const [name, code] of Object.entries(src)) {
    const block = dataTableBlock(code);
    assert.match(block, /variant="plain"/, `${name}: variant plain dipertahankan`);
    assert.match(block, /(?<![\w-])fillTemplate(?=[\s/>])/, `${name}: fillTemplate aktif`);
    // Pagination Pancake dipertahankan apa adanya.
    assert.match(block, /totalCount=/, `${name}: totalCount pagination tetap`);
    assert.match(block, /onPageChange=/, `${name}: onPageChange pagination tetap`);
    assert.match(block, /pageSize=/, `${name}: pageSize pagination tetap`);
  }
});

test('wrapper tabel memakai TABLE_TEMPLATE_WRAPPER tanpa T_FILL berborder', () => {
  for (const [name, code] of Object.entries(src)) {
    assert.doesNotMatch(code, /T_FILL/, `${name}: T_FILL sudah tidak dipakai di berkas ini`);
    assert.match(code, /TABLE_TEMPLATE_WRAPPER/, `${name}: wrapper template terimpor/dipakai`);
    const wrap = wrappingDivBefore(code);
    assert.match(wrap, /TABLE_TEMPLATE_WRAPPER/, `${name}: div pengapit langsung memakai TABLE_TEMPLATE_WRAPPER`);
    assert.doesNotMatch(wrap, /border/, `${name}: wrapper tanpa outline luar/border terlihat`);
  }
});

test('jarak pinggir konten tabel px-3 (12px), header judul/tab tidak ikut dipotong', () => {
  // RegisterHarga & KategoriBiaya: div konten `px-6 pt-4 pb-5` -> `px-3 pt-4 pb-5`;
  // div judul `px-6 pt-3 pb-0` di atasnya TIDAK berubah.
  for (const name of ['registerHarga', 'kategoriBiaya'] as const) {
    const code = src[name];
    assert.match(code, /flex flex-col flex-1 min-h-0 px-3 pt-4 pb-5 overflow-hidden/, `${name}: wrapper konten tabel px-3`);
    assert.doesNotMatch(code, /flex flex-col flex-1 min-h-0 px-6 pt-4 pb-5/, `${name}: wrapper konten tidak lagi px-6`);
    assert.match(code, /<div className="px-6 pt-3 pb-0">/, `${name}: header judul tetap px-6 (bukan div pengapit tabel)`);
    // px-3 berada pada rantai yang sama dengan tabel (sebelum blok DataTable).
    assert.ok(code.indexOf('px-3 pt-4 pb-5') < code.indexOf('<DataTable'), `${name}: px-3 mendahului tabel`);
  }
  // Contact tabs: div konten `px-6 pt-2 pb-5` -> `px-3 pt-2 pb-5`; strip tab `px-6 pt-3` tidak berubah.
  for (const name of ['client', 'karyawan', 'vendor'] as const) {
    const code = src[name];
    assert.match(code, /flex flex-col flex-1 min-h-0 px-3 pt-2 pb-5 overflow-hidden/, `${name}: wrapper konten tabel px-3`);
    assert.doesNotMatch(code, /flex flex-col flex-1 min-h-0 px-6 pt-2 pb-5/, `${name}: wrapper konten tidak lagi px-6`);
    assert.match(code, /px-6 pt-3/, `${name}: strip tab/header tetap px-6`);
    assert.ok(code.indexOf('px-3 pt-2 pb-5') < code.indexOf('<DataTable'), `${name}: px-3 mendahului tabel`);
  }
  // ReceiveBarang: wrapper halaman px-4 md:px-6 dipertahankan (layout kartu lain),
  // jarak 12px dicapai pada CardContent yang mengapit DataTable antrean.
  const receive = src.receive;
  assert.match(receive, /min-h-full min-w-0 shrink-0 space-y-5 px-4 pb-6 pt-3 md:px-6/, 'receive: wrapper halaman dipertahankan');
  assert.match(receive, /<CardContent className="min-w-0 space-y-3 px-3">/, 'receive: CardContent pengapit antrean px-3');
  assert.ok(receive.indexOf('space-y-3 px-3') < receive.indexOf('<DataTable'), 'receive: px-3 mendahului tabel antrean');
});

test('ReceiveBarangPage tabel histori BOM native menerapkan template manual', () => {
  const code = src.receive;
  const nativeStart = code.indexOf('<Table ');
  assert.ok(nativeStart > -1, 'tabel native ui/table ditemukan');
  const native = code.slice(nativeStart);

  // Header: bg #F2F4F7, teks #101828, font-medium 12px, tinggi 40px (h-10), sticky.
  for (const label of ['Tanggal', 'Kode Produksi Konveksi', 'Client', 'Order', 'Material', 'Qty', 'Satuan', 'Bukti Foto', 'Diterima Oleh']) {
    assert.match(
      native,
      new RegExp(`<TableHead[^>]*bg-\\[#F2F4F7\\][^>]*>${label}</TableHead>`),
      `header ${label} bg #F2F4F7`,
    );
  }
  assert.match(native, /<TableHead[^>]*text-\[#101828\][^>]*>Tanggal<\/TableHead>/, 'teks header #101828');
  const headSample = native.match(/<TableHead[^>]*>Tanggal<\/TableHead>/)![0];
  assert.match(headSample, /font-medium/, 'header font-medium');
  assert.match(headSample, /text-\[12px\]/, 'header 12px');
  assert.match(headSample, /h-10/, 'header tinggi 40px (h-10)');
  assert.match(headSample, /sticky top-0/, 'header sticky dalam scroll container tabel');
  assert.match(headSample, /px-3 py-2/, 'sel header px-3 py-2');

  // Zebra HANYA horizontal: baris ke-2,4,… (index ganjil) #F9FAFA, lainnya #FFFFFF.
  assert.match(native, /index % 2 === 1 \? 'border-b border-\[#F0F0F0\] bg-\[#F9FAFA\]/, 'zebra genap visual #F9FAFA via index');
  assert.match(native, /: 'border-b border-\[#F0F0F0\] bg-\[#FFFFFF\]/, 'zebra ganjil visual #FFFFFF via index');
  assert.match(native, /hover:bg-\[#F2F4F7\]/, 'hover #F2F4F7');

  // Separator horizontal #F0F0F0 1px pada baris; TIDAK ada border vertikal baru.
  assert.match(native, /border-b border-\[#F0F0F0\]/, 'separator horizontal #F0F0F0 (border-b)');
  assert.doesNotMatch(native, /border-(l|r|e|s|x)\b/, 'tidak ada border vertikal pada tabel native');
  assert.doesNotMatch(native, /border-\[#F0F0F0\][^"]*\bborder-(l|r)\b/, 'separator tidak dipasangkan border vertikal');

  // Body: 12px font-normal text-neutral-950; tabular-nums angka & link Lihat dipertahankan.
  assert.match(native, /<TableCell className="px-3 py-2 text-\[12px\] font-normal text-neutral-950/, 'body 12px font-normal text-neutral-950, sel px-3 py-2');
  assert.match(native, /text-right text-\[12px\] font-normal text-neutral-950 tabular-nums/, 'qty tabular-nums dipertahankan');
  assert.match(native, /<ReceiveProof path=\{line.photoPath\}/);
  assert.doesNotMatch(code, /label: 'Link form'/);
  assert.match(code, /Salin link gudang/);

  // Wrapper luar tanpa border terlihat — rounded-lg overflow-hidden saja (clipping).
  // Div ini mengapit `<Table>`, jadi dicari di kode penuh (bukan irisan mulai `<Table`).
  assert.match(code, /<div className="rounded-lg overflow-hidden">\s*<Table /, 'wrapper luar rounded-lg overflow-hidden tanpa border');
  assert.doesNotMatch(native, /BOM_TABLE(_CARD|_CONTENT)?\b/, 'token BOM_TABLE lama sudah tidak mengapit histori ini');
  // BOM histori TIDAK ditambahi checkbox/selection.
  const nativeBlock = native.slice(0, native.indexOf('</Table>'));
  assert.doesNotMatch(nativeBlock, /checkbox|role="checkbox"|selectedRows/, 'BOM histori tanpa checkbox (tidak ditambahi)');
});

test('lebar kolom rawan dari teks nyata terpanjang DB lokal tidak terpotong', () => {
  // Basis ukur (SELECT docker lokal 2026-12-13, Inter 12px Canvas + pad sel 24px + aman):
  // - register_harga.production_code terpanjang 28 char "PDFF_DUMMY-QR-TEST_B-00_PRDN"
  //   = 212px Canvas / 220px DOM -> 244px (sama dengan PO_LIST_COLUMN_WIDTHS.productNote).
  // - register_harga.product terpanjang 21 char "Dummy QR Test Product" = 139px -> 175px (grid 5).
  // - register_harga.actor terpanjang 19 char "backfill-2026-12-18" ~130px -> 165px.
  // - register_penjahit.pic_penjahit terpanjang 21 char "Umul Munfaridah" ~120px;
  //   kolom lama 200px sudah muat, diselaraskan header "Nama Karyawan" -> 215px.
  // - vendors & expense_categories KOSONG di DB lokal (0 baris) -> lebar TIDAK diubah
  //   dari tebakan; cukup pengaman truncate pemain di semua tabel.
  assert.match(src.registerHarga, /key: 'productionCode', label: 'Kode Produksi Konveksi', width: '244px'/, 'Register Harga productionCode 244px dari kode nyata terpanjang 28 char');
  assert.match(src.receive, /key: 'productionCode', label: 'Kode Produksi', width: '244px'/, 'Receive productionCode 244px dari basis yang sama');
  assert.match(src.registerHarga, /key: 'product', label: 'Produk', width: '175px'/, 'Register Harga Produk 175px dari teks nyata 21 char');
  assert.match(src.registerHarga, /key: 'actor', label: 'Diinput Oleh', width: '165px'/, 'Register Harga actor 165px dari teks nyata terpanjang');
  assert.match(src.karyawan, /key: 'picPenjahit', label: 'Nama Karyawan', width: '215px'/, 'Karyawan picPenjahit 215px');
  // Pengaman truncate+title pada teks rawan kepotong (bukan pengganti lebar).
  assert.match(src.registerHarga, /block max-w-full truncate/, 'Register Harga clientProductionCode truncate pengaman');
  assert.match(src.kategoriBiaya, /block truncate/, 'Kategori Biaya sel teks truncate pengaman');
  assert.match(src.vendor, /block truncate/, 'Vendor kontak truncate pengaman');
  assert.match(src.client, /block truncate/, 'Client noHp truncate pengaman');
});
