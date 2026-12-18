import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';

// Tes implementasi (bukan perilaku): menjamin wiring spec 2026-12-12 tidak
// lepas diam-diam saat halaman diedit. Perilaku murni diuji di
// staffSalary/staffSettlement/targetCompute.test.ts.
const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');
const report = readFileSync(new URL('../src/components/Laporan/TargetJahitReportPage.tsx', import.meta.url), 'utf8');
const settlementSvc = readFileSync(new URL('../src/services/staffSettlement.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/2026-12-18-staff-settlement-penjahit-only.sql', import.meta.url), 'utf8');

describe('wiring Target Jahit spec 2026-12-12', () => {
  test('halaman memakai saringan penjahitOnly pada settlements', () => {
    assert.match(page, /import \{ isPenjahitPosisi, penjahitOnly \} from '@\/lib\/staffSettlement';/);
    assert.match(page, /penjahitOnly\(canSeeAllStaff \? result\.data/);
  });

  test('laporan memakai saringan penjahitOnly pada settlements', () => {
    assert.match(report, /penjahitOnly\(money\.data\)/);
  });

  test('settlements overlay tidak menimpa cost klien dengan NaN saat server kosong', () => {
    // Sebelumnya: `realisasiCostPosisi: month?.cost ?? Number.NaN` — bulan
    // yang tidak dikembalikan server menimpa angka klien menjadi NaN.
    assert.doesNotMatch(settlementSvc, /realisasiCostPosisi:month\?\.cost\?\?Number\.NaN/);
    assert.match(settlementSvc, /hasFiniteCost/);
  });

  test('migrasi menyempitkan daftar Utang Staff ke posisi penjahit', () => {
    assert.match(migration, /CREATE OR REPLACE FUNCTION public\.staff_settlement_read/);
    assert.match(migration, /lower\(coalesce\(r\.posisi, ''\)\) = 'penjahit'/);
    // ACL tidak boleh melonggar.
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.staff_settlement_read\(p_staff integer\) FROM PUBLIC, anon;/);
  });
});
