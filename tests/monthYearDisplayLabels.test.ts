import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Label Bulan Tahun yang TAMPIL harus Bahasa Indonesia penuh di semua titik
// yang dulu mentah/Inggris. Kunci internal ('YYYY-MM' sebagai value) tidak
// berubah — yang dipin di sini hanya lapisan tampilan pada source.
//
// Titik lain dari paket yang sama (label `monthOptions` Profit & Loss dan
// kolom Bulan Invoicing) dipin di tests/profitLoss.test.ts dan
// tests/invoicingColumnWidths.test.ts.

// Chart: axis + tooltip memakai locale id-ID, bukan lagi en-US.
const chartSrc = readFileSync(
  new URL('../src/components/chart-area-interactive.tsx', import.meta.url),
  'utf8',
);

test('chart-area-interactive tidak lagi mengandung en-US (axis + tooltip id-ID)', () => {
  assert.equal(chartSrc.includes('en-US'), false, 'tidak ada locale en-US yang tersisa');
  assert.equal(
    (chartSrc.match(/toLocaleDateString\("id-ID"/g) ?? []).length,
    2,
    'axis dan tooltip keduanya id-ID',
  );
});

// DetailPanel: tiga defaultValue bulanTahun dibungkus formatMonthYearFromYm
// dengan fallback ke nilai mentah lama bila hasil format kosong.
const detailPanelSrc = readFileSync(
  new URL('../src/components/Panel/DetailPanel.tsx', import.meta.url),
  'utf8',
);

test('DetailPanel membungkus tiga defaultValue bulanTahun dengan formatMonthYearFromYm + fallback mentah', () => {
  assert.ok(
    detailPanelSrc.includes("import { formatMonthYearFromYm } from '@/lib/monthYear';"),
    'helper diimpor dari @/lib/monthYear',
  );
  assert.equal(
    (
      detailPanelSrc.match(
        /formatMonthYearFromYm\(String\(row\?\.bulanTahun \?\? ''\)\) \|\| \(row\?\.bulanTahun as string \|\| ''\)/g,
      ) ?? []
    ).length,
    3,
    'ketiga titik (Selesai Jahit, Target Jahit, Register Jahit) memakai pola yang sama',
  );
});

// PlanningProduksi: sel Bulan Target pada ekspor CSV memakai label Indonesia.
const planningSrc = readFileSync(
  new URL('../src/pages/PlanningProduksiPage.tsx', import.meta.url),
  'utf8',
);

test('ekspor CSV PlanningProduksi menulis label bulan Indonesia, bukan YYYY-MM mentah', () => {
  assert.ok(
    planningSrc.includes('formatMonthYearFromYm(r.bulanTarget) || r.bulanTarget'),
    'sel Bulan Target CSV: formatMonthYearFromYm(r.bulanTarget) || r.bulanTarget',
  );
});
