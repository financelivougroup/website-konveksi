import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('dashboard supplies a bounded dynamic viewport without changing sidebar primitives', () => {
  const app = source('src/App.tsx');
  assert.match(app, /<SidebarProvider\b[^>]*\bclassName=(?:"h-dvh min-h-0 overflow-hidden"|\{cn\('h-dvh min-h-0 overflow-hidden'[^>]*\})[^>]*>/);
  assert.match(app, /<SidebarInset data-workspace="" className="min-h-0 overflow-hidden">/);
  assert.match(app, /flex min-h-0(?: min-w-0)? flex-1 flex-col overflow-auto/);
});

test('fill height is opt-in, and workspace token has no viewport subtraction', () => {
  const grid = source('src/components/Table/DataTable.tsx');
  assert.match(grid, /fillHeight\?: boolean/);
  assert.match(grid, /fillHeight = false/);
  assert.match(grid, /fillHeight && 'flex-1 overflow-hidden'/);
  const styles = source('src/lib/tableStyles.ts');
  assert.match(styles, /T_FILL = '[^']*flex-1 min-h-0[^']*overflow-hidden'/);
  assert.doesNotMatch(styles, /100vh-250px/);
});

for (const name of ['PlanningProduksi', 'RegisterHarga', 'KategoriBiaya', 'Expense', 'Invoicing', 'ComplainPenalti', 'TargetJahit']) {
  test(`${name} workspace opts into remaining height`, () => {
    const page = source(`src/pages/${name}Page.tsx`);
    assert.match(page, /min-h-0 min-w-0 overflow-hidden/);
    // Template FINAL: wrapper template tanpa border + DataTable fillHeight/fillTemplate (urutan prop fleksibel).
    if (['RegisterHarga', 'KategoriBiaya'].includes(name)) {
      assert.match(page, /className=\{TABLE_TEMPLATE_WRAPPER\}/);
    }
    assert.match(page, /variant="plain"[^>]*fillHeight/);
    assert.match(page, /fillTemplate/);
    assert.doesNotMatch(page, /className=\{T_WRAP\}/);
  });
}
for (const name of ['Client', 'Karyawan', 'Vendor']) {
  test(`${name} contact list fills its tab`, () => {
    const tab = source(`src/components/Contact/${name}Tab.tsx`);
    // Template FINAL Contact: wrapper TABLE_TEMPLATE_WRAPPER (bukan T_FILL berborder); fillHeight tetap sebelum DataTable.
    assert.match(tab, /className=\{TABLE_TEMPLATE_WRAPPER\}/);
    assert.match(tab, /variant="plain"[^>]*fillHeight/);
    assert.match(tab, /fillTemplate/);
  });
}

test('production fills list and logs but not inline lifecycle details', () => {
  const production = source('src/pages/ProductionMonitoring.tsx');
  assert.match(production, /<LogTable\s+fillHeight/);
  // List ALL memakai wrapper polos tanpa border (outline dihapus atas
  // permintaan user), bukan T_FILL berborder; rantai fillHeight tetap.
  assert.match(production, /<div className="flex flex-1 min-h-0 flex-col overflow-hidden">\s*<DataTable\s+variant="plain"\s+fillHeight/);
  assert.doesNotMatch(production, /<div className=\{T_FILL\}>\s*<DataTable\s+variant="plain"\s+fillHeight\s+rowHeight="relaxed"/);
  assert.match(production, /<DataTable variant="plain" fillTemplate columns=\{CUTTING_COLUMNS\}/);
  assert.match(source('src/components/Production/LogTable.tsx'), /fillTemplate\s+fillHeight[\s\S]*rowHeight="relaxed"/);
});

test('material catalog fills while multi-section reports retain outer scrolling', () => {
  assert.match(source('src/pages/RegisterMaterialPage.tsx'), /flex-1 min-h-0 overflow-auto rounded-lg border-0/);
  for (const file of ['src/components/KPI/KpiTeamPage.tsx', 'src/components/KPI/KpiOrangPage.tsx', 'src/components/KPI/KpiSettingsPage.tsx', 'src/pages/StockMonitoringPage.tsx']) {
    assert.match(source(file), /min-h-full shrink-0/);
    assert.doesNotMatch(source(file), /\bfillHeight\b/);
  }
  assert.match(source('src/pages/TargetJahitPage.tsx'), /<DataTable\s+variant="plain"[^>]*columns=\{backlogDetailColumns\}/);
});

// Target Jahit: wrapper konten TIDAK overflow sendiri. Tiap tab standalone
// (Monthly/backlog/utang/benefit) memakai pola template final —
// TABLE_TEMPLATE_WRAPPER + DataTable fillHeight fillTemplate — sehingga
// tidak ada dua overflow container bersarang yang membuat roda mouse macet
// (bug scroll lama: wrapper konten overflow-y-auto menumpuk di atas scroll
// internal DataTable fillHeight, dan tabel Monthly plain tanpa fillHeight
// terjepit di dalamnya). Sisa overflow-y-auto di halaman hanya milik badan
// dialog detail overlay (bukan scroll halaman).
test('TargetJahit content wrapper does not nest a second vertical scroller', () => {
  const page = source('src/pages/TargetJahitPage.tsx');
  assert.match(page, /cn\('flex flex-col flex-1 min-h-0 overflow-hidden pt-4 pb-5', TABLE_TEMPLATE_EDGE_PAD\)/);
  assert.doesNotMatch(page, /cn\('flex flex-col flex-1 min-h-0 overflow-y-auto pt-4 pb-5'/);
  assert.match(page, /<div className=\{TABLE_TEMPLATE_WRAPPER\}>\s*<DataTable\s+variant="plain"\s+fillHeight\s+fillTemplate\s+columns=\{targetColumns\}/, 'Monthly standalone dalam TABLE_TEMPLATE_WRAPPER');
  assert.match(page, /overflow-y-auto pb-3" aria-label="Kartu Utang Staff"[\s\S]{0,120}<StaffDebtCard/);
  assert.doesNotMatch(page, /<h2[^>]*>Total Akumulasi per Penjahit<\/h2>/, 'blok Total Akumulasi di tab Target sudah dihapus');
  const scrollers = [...page.matchAll(/overflow-y-auto/g)].map((m) => page.slice(Math.max(0, m.index - 160), m.index + 40));
  for (const ctx of scrollers) {
    assert.match(ctx, /Dialog|px-6 py-5|debtPagination/, 'scroll vertikal hanya di dialog atau daftar kartu utang');
  }
});