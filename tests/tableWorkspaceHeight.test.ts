import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('dashboard supplies a bounded dynamic viewport without changing sidebar primitives', () => {
  const app = source('src/App.tsx');
  assert.match(app, /<SidebarProvider\b[^>]*\bclassName=(?:"h-dvh min-h-0 overflow-hidden"|\{cn\('h-dvh min-h-0 overflow-hidden'[^>]*\})[^>]*>/);
  assert.match(app, /<SidebarInset className="min-h-0 overflow-hidden">/);
  assert.match(app, /flex min-h-0 flex-1 flex-col overflow-auto/);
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
    assert.match(page, /variant="plain"\s+fillHeight/);
    assert.doesNotMatch(page, /className=\{T_WRAP\}/);
  });
}
for (const name of ['Client', 'Karyawan', 'Vendor']) {
  test(`${name} contact list fills its tab`, () => {
    const tab = source(`src/components/Contact/${name}Tab.tsx`);
    assert.match(tab, /className=\{T_FILL\}/);
    assert.match(tab, /variant="plain"\s+fillHeight/);
  });
}

test('production fills list and logs but not inline lifecycle details', () => {
  const production = source('src/pages/ProductionMonitoring.tsx');
  assert.match(production, /<LogTable\s+fillHeight/);
  assert.match(production, /className=\{T_FILL\}>\s*<DataTable\s+variant="plain"\s+fillHeight/);
  assert.match(production, /<DataTable variant="plain" columns=\{/);
  assert.match(source('src/components/Production/LogTable.tsx'), /fillHeight \? T_FILL : T_WRAP/);
});

test('material catalog fills while multi-section reports retain outer scrolling', () => {
  assert.match(source('src/pages/RegisterMaterialPage.tsx'), /flex-1 min-h-0 overflow-auto rounded-md border/);
  for (const file of ['src/components/KPI/KpiTeamPage.tsx', 'src/components/KPI/KpiOrangPage.tsx', 'src/components/KPI/KpiSettingsPage.tsx', 'src/pages/StockMonitoringPage.tsx']) {
    assert.match(source(file), /min-h-full shrink-0/);
    assert.doesNotMatch(source(file), /\bfillHeight\b/);
  }
  assert.match(source('src/pages/TargetJahitPage.tsx'), /<DataTable\s+variant="plain"\s+columns=\{backlogDetailColumns\}/);
});
