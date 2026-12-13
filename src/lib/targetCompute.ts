// Modul yang diuji lewat tests/targetCompute.test.ts dengan `node --test` TANPA
// transform alias: import path-nya harus relatif agar resolver ESM Node
// menemukannya. `import type` dihapus oleh Node (erasableSyntaxOnly); import
// VALUEnya relatif. JANGAN kembalikan ke alias `@/` — itu membuat test tidak
// bisa jalan (sebelumnya modul ini hanya diuji lewat tes source-string).
import type { SewingRecord } from '../types/pipeline';
import type { TargetJahitRow } from '../services/targetJahit';
import type { TargetJahitDetailRow } from '../services/targetJahitDetail';
import type { PriceMap } from '../services/staffDebt';
import { calculateDesignBenefits, effectiveDetailRate, productionCodePriceKey } from './targetBenefit.ts';
import { getNationalHolidaysInMonth } from '../data/nationalHolidays.ts';
import { monthKey } from './monthYear.ts';
import { emptySalaryLookup, type SalaryLookup } from './staffSalary.ts';
import {
  calculateDetailRealizations,
  type DetailRealization,
  type WorkOrderDesignIdentity,
} from './targetDetailIdentity.ts';

// ===== Workdays: Mon–Sat minus daftar_libur =====

/** 'YYYY-MM' (atau teks bulan apa pun yang terbaca) -> { year, month (1-12) } or null. Defensive against non-string input. */
export function parseYm(ym: string): { year: number; month: number } | null {
  const key = monthKey(ym);
  if (!key) return null;
  const m = key.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) };
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** Total Mon–Sat days of the month, minus holidays including auto-detected national holidays. */
export function countWorkdays(ym: string, manualHolidays?: string[]): number {
  const p = parseYm(ym);
  if (!p) return 0;
  const canonicalYm = monthKey(ym);

  const holidaySet = new Set<string>();

  // Add national holidays (auto-detected)
  const national = getNationalHolidaysInMonth(canonicalYm);
  national.forEach(h => holidaySet.add(h));

  // Add manual holidays from daftar_libur
  manualHolidays?.forEach(h => holidaySet.add(h));

  let n = 0;
  for (let d = 1; d <= daysInMonth(p.year, p.month); d++) {
    const dow = new Date(p.year, p.month - 1, d).getDay(); // 0 = Sunday
    if (dow === 0) continue;
    if (holidaySet.has(dateKey(p.year, p.month, d))) continue;
    n++;
  }
  return n;
}

export function monthIsCurrent(ym: string, today: Date): boolean {
  return monthKey(ym) === `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

export function monthIsPast(ym: string, today: Date): boolean {
  const p = parseYm(ym);
  if (!p) return false;
  return p.year < today.getFullYear() || (p.year === today.getFullYear() && p.month < today.getMonth() + 1);
}

export function elapsedWorkdays(ym: string, manualHolidays?: string[], today: Date = new Date()): number {
  const p = parseYm(ym);
  if (!p) return 0;
  const canonicalYm = monthKey(ym);

  // Check month boundaries
  if (monthIsPast(ym, today)) return countWorkdays(ym, manualHolidays);
  if (!monthIsCurrent(ym, today)) return 0; // future month

  const holidaySet = new Set<string>();

  // Add national holidays for this month
  const national = getNationalHolidaysInMonth(canonicalYm);
  national.forEach(h => holidaySet.add(h));

  // Add manual holidays
  manualHolidays?.forEach(h => holidaySet.add(h));

  let n = 0;
  for (let d = 1; d <= today.getDate(); d++) {
    const dow = new Date(p.year, p.month - 1, d).getDay();
    if (dow === 0) continue;
    if (holidaySet.has(dateKey(p.year, p.month, d))) continue;
    n++;
  }
  return n;
}

export function finalStatus(realisasi: number, target: number, isCurrent: boolean, isPast: boolean): string {
  if (isCurrent || (!isPast && !isCurrent)) {
    // current or future months are still 'Berjalan'
    return 'Berjalan';
  }
  return realisasi >= target && target > 0 ? 'Tercapai' : 'Tidak Tercapai';
}

// ===== Urutan tampil & badge Posisi (dipakai Target Jahit) =====
//
// Helper di sini (modul murni tanpa React/alias) supaya bisa diuji
// `node --test` langsung — pola yang sama dengan fungsi enrichment di atas.
// Halaman memakainya untuk urutan default dan warna badge Posisi.

/**
 * Peta warna badge Posisi — HARUS sama persis dengan `POSISI_BADGE` di
 * `src/components/Contact/KaryawanTab.tsx:59-63` (Leader=blue, Penjahit=amber,
 * Finishing=violet) supaya satu posisi selalu tampil dengan warna yang sama di
 * kedua halaman. Tone `amber` di `softBadgeClass` adalah kuning-oranye
 * (`bg-amber-50`/`text-amber-700`), BUKAN hijau; tone `violet` adalah ungu muda
 * (`bg-violet-50`/`text-violet-700`), BUKAN biru. Posisi tak dikenal jatuh ke
 * `slate` (sama seperti `softBadgeClass` untuk tone tak dikenal).
 */
export const POSISI_TONE: Readonly<Record<string, string>> = {
  Leader: 'blue',
  Penjahit: 'amber',
  Finishing: 'violet',
};

/** Tone badge untuk satu nilai Posisi; tak dikenal/kosong → `slate`. */
export function posisiTone(posisi: unknown): string {
  return POSISI_TONE[String(posisi ?? '').trim()] ?? 'slate';
}

/**
 * Urutan tampilan default: Bulan Tahun TERBARU (Desember 2026) paling atas →
 * ... → Januari 2025 paling bawah, kronologis berdasarkan `monthKey(...)`
 * ('YYYY-MM'), BUKAN alfabet nama bulan maupun localeCompare teks mentah
 * (yang menaruh 'November 2026' sebelum 'April 2026' secara waktu yang
 * salah, dan '2026-01' di urutan tak tentu terhadap teks bulan).
 * `enrichTargetRows` tetap mengurutkan ascending secara internal untuk
 * akumulasi per orang; helper ini dipanggil SETELAH enrichment (dan setelah
 * settlement overlay) di halaman, sebelum `applyFilters`/`applySorts`,
 * sehingga nilai akumulasi per baris TIDAK berubah — baris Januari 2025
 * tetap akumulasi kecil, Desember 2026 tetap akumulasi terbesar, hanya
 * posisinya di layar yang dibalik. Seri bulan yang sama (monthKey sama,
 * termasuk lintas format) diurutkan nama alfabet supaya stabil; baris
 * dengan bulan tak dikenal ('') tenggelam ke bawah. SortButton user tetap
 * bisa mengubah urutan ini.
 */
export function sortTargetRowsDescendingByMonth<T extends { bulan_tahun: string | null | undefined; nama: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const byMonth = monthKey(b.bulan_tahun ?? '').localeCompare(monthKey(a.bulan_tahun ?? ''));
    if (byMonth !== 0) return byMonth;
    return String(a.nama ?? '').localeCompare(String(b.nama ?? ''));
  });
}

// ===== Enrichment =====

// --- Guard overlay settlement (dipakai `applySettlementMonths`) -------------
//
// Ditaruh di sini (modul murni) supaya bisa diuji `node --test` — service
// `staffSettlement.ts` mengimpor `@/lib/supabase` sehingga tidak bisa diimpor
// langsung oleh Node. Pola yang sama dengan sisa modul ini.
export interface SettlementMonthOverlay {
  actual?: number | null;
  cost?: number | null;
  extra?: number | null;
  benefit?: number | null;
}

export interface GuardMonthly {
  realisasiMonthly: number;
  realisasiCostPosisi: number;
  extraProduction: number;
  benefitAmount: number;
}

/**
 * Putuskan nilai hasil overlay settlement untuk satu baris.
 *
 * Server (RPC `staff_settlement_read`) menang HANYA bila nilainya berasal
 * dari bulan settlement yang cocok DAN positif. `0`/`null`/`NaN` dari RPC
 * TIDAK boleh menimpa hitungan klien yang valid — itulah akar screenshot
 * live: semua baris Realisasi Monthly 0 padahal laporan sewing ada, karena
 * `month.actual` ditimpa apa adanya (termasuk 0 dari bulan snapshot yang
 * kosong), sementara hitungan klien (Σ `qtySelesai` per `picPenjahit` +
 * bulan `tanggalLaporan`) sudah > 0. Tanpa bulan yang cocok sama sekali
 * (`monthMonth` undefined) baris klien dipertahankan apa adanya.
 *
 * `extra`/`benefit`: pakai nilai RPC bila ada (termasuk 0 yang sah dari
 * bulan yang cocok), selain itu nilai klien.
 */
export function guardSettlementMonth(row: GuardMonthly, monthMonth: SettlementMonthOverlay | undefined): GuardMonthly {
  const hasFiniteCost = monthMonth != null && monthMonth.cost != null && Number.isFinite(Number(monthMonth.cost));
  const hasPositiveCost = hasFiniteCost && Number(monthMonth.cost) > 0;
  const hasRealActual = monthMonth != null && Number.isFinite(Number(monthMonth.actual)) && Number(monthMonth.actual) > 0;
  return {
    realisasiMonthly: hasRealActual
      ? Number(monthMonth.actual)
      : row.realisasiMonthly !== 0
        ? row.realisasiMonthly
        : monthMonth
          ? Number(monthMonth.actual) || 0
          : row.realisasiMonthly,
    realisasiCostPosisi: hasPositiveCost
      ? Number(monthMonth.cost)
      : hasFiniteCost && row.realisasiCostPosisi === 0
        ? Number(monthMonth.cost)
        : row.realisasiCostPosisi,
    extraProduction: monthMonth?.extra ?? row.extraProduction,
    benefitAmount: monthMonth?.benefit ?? row.benefitAmount,
  };
}

export interface EnrichedTargetRow extends TargetJahitRow {
  totalHariKerja: number;
  hariKerjaHariIni: number;
  sisaHari: number;
  targetDaily: number;
  targetNgebutHari: number;
  realisasiMonthly: number;
  sisaTargetMonthly: number;
  progressMonthly: number; // 0..1
  realisasiCostPosisi: number;
  /**
   * Selisih Cost / Posisi bulan ini = Target Cost / Posisi (gaji) −
   * Realisasi Cost / Posisi. `null` bila gaji bulan itu belum diinput
   * (`salaryAmount == null`) — selisih terhadap gaji yang belum ada tidak
   * bermakna, jadi halaman menampilkan "—", bukan angka.
   */
  selisihCostPosisi: number | null;
  targetAccum: number;
  realisasiAccum: number;
  selisihAccum: number;
  targetNgebutHariAkumulasi: number;
  progressAccum: number; // 0..1
  statusFinal: string;
  statusFinalAkumulasi: string;
  /** Jumlah kelebihan per desain (hanya desain yang melebihi targetnya). */
  extraProduction: number;
  /** Total benefit bulanan = Σ (extra desain × tarif desain). */
  benefitAmount: number;
  /**
   * GAJI bulan itu, dibaca dari `expense_entries` (MANPOWER › SALARY).
   *
   * `null` berarti gajinya BELUM DIINPUT — dibedakan dari 0 supaya halaman bisa
   * menampilkan "—" dan badge, bukan "Rp 0" yang terbaca seolah gajinya nol.
   */
  salaryAmount: number | null;
}

function monthlyRealisasi(sewing: SewingRecord[], person: string, ym: string): number {
  let n = 0;
  if (!ym) return n;
  const ymKey = monthKey(ym);
  if (!ymKey) return n;
  for (const s of sewing) {
    if (s.picPenjahit !== person) continue;
    if (!String(s.tanggalLaporan ?? '').startsWith(ymKey)) continue;
    n += Number(s.qtySelesai) || 0;
  }
  return n;
}

/**
 * Tarif jahit+obras per Work Order id — peta yang sama dengan
 * `fetchSewingRatesByProductionOrder`, tetapi di-key oleh `work_order_id`
 * (sumber produksi) bukan `production_order_id`, supaya record sewing bisa
 * langsung menunjuk tarifnya tanpa memutar lewat order.
 */
export type SewingRateByWorkOrder = ReadonlyMap<string, number | { jahit?: number; obras?: number; total?: number }>;

/** Ekstrak tarif total (jahit+obras) dari satu entri rate apa pun bentuknya. */
export function sewingRateTotal(
  rate: number | { jahit?: number; obras?: number; total?: number } | undefined | null,
): number {
  if (rate == null) return 0;
  if (typeof rate === 'number') return Number.isFinite(rate) ? rate : 0;
  if (typeof rate.total === 'number' && Number.isFinite(rate.total)) return rate.total;
  const jahit = Number(rate.jahit) || 0;
  const obras = Number(rate.obras) || 0;
  return jahit + obras;
}

/**
 * Realisasi Cost / Posisi LANGSUNG dari laporan sewing — dipakai bila baris
 * tidak punya rincian desain (`target_jahit_detail` kosong di live DB):
 * Σ qtySelesai(record penjahit, bulan itu) × tarif(record.workOrderId).
 *
 * Tarif dicoba urut: (1) peta per-work-order bila pemanggil menyediakannya,
 * (2) PriceMap lewat productNote dari `workOrderDesign`. Record tanpa tarif
 * yang dikenal menyumbang 0 (bukan NaN) — pieces tetap terhitung di
 * `realisasiMonthly`, hanya uangnya yang belum tersedia.
 */
export function sewingDirectRealisasiCost(
  sewing: SewingRecord[],
  person: string,
  ym: string,
  workOrderDesign: Map<string, WorkOrderDesignIdentity>,
  prices: PriceMap,
  rateByWorkOrder?: SewingRateByWorkOrder | null,
): number {
  if (!ym) return 0;
  const ymKey = monthKey(ym);
  if (!ymKey) return 0;
  let total = 0;
  for (const s of sewing) {
    if (s.picPenjahit !== person) continue;
    if (!String(s.tanggalLaporan ?? '').startsWith(ymKey)) continue;
    const qty = Number(s.qtySelesai) || 0;
    if (qty <= 0) continue;
    let rate = rateByWorkOrder ? sewingRateTotal(rateByWorkOrder.get(s.workOrderId)) : 0;
    if (rate <= 0) {
      const identity = workOrderDesign.get(s.workOrderId);
      const byNote = identity ? prices[productionCodePriceKey(identity.productNote)] : undefined;
      rate = byNote ? (Number(byNote.jahit) || 0) + (Number(byNote.obras) || 0) : 0;
    }
    total += qty * rate;
  }
  return total;
}

export function enrichDetails(
  details: TargetJahitDetailRow[],
  sewing: SewingRecord[],
  person: string,
  ym: string,
  workOrderDesign: Map<string, WorkOrderDesignIdentity>,
): DetailRealization[] {
  const ymKey = monthKey(ym);
  return calculateDetailRealizations(
    details,
    sewing,
    person,
    ymKey,
    workOrderDesign,
  );
}

/**
 * Enrich all rows of ONE person at a time is handled internally: this function
 * processes every row, computing accumulation across that person's months
 * (rows sorted by `monthKey(bulan_tahun)` ascending for accumulation ordering
 * — teks bulan Inggris/Indonesia menumpuk pada urutan waktunya yang benar,
 * bukan urutan abjad).
 *
 * `salaries` adalah pencarian gaji per (nama, bulan). Parameter ini OPSIONAL
 * supaya pemanggil lama (dan tes) tetap bisa memanggil tanpa data gaji — nilai
 * default-nya adalah pencarian kosong, yang berarti setiap baris tampil sebagai
 * "belum diinput", bukan error.
 */
export function enrichTargetRows(
  rows: TargetJahitRow[],
  sewing: SewingRecord[],
  workOrderDesign: Map<string, WorkOrderDesignIdentity>,
  prices: PriceMap,
  details: TargetJahitDetailRow[],
  holidays: string[],
  today: Date,
  salaries: SalaryLookup = emptySalaryLookup(),
  rateByWorkOrder?: SewingRateByWorkOrder | null,
): EnrichedTargetRow[] {
  const sorted = [...rows].sort((a, b) => monthKey(a.bulan_tahun ?? '').localeCompare(monthKey(b.bulan_tahun ?? '')));
  const accumByPerson = new Map<string, { target: number; realisasi: number }>();

  return sorted.map((row) => {
    const ym = monthKey(row.bulan_tahun ?? '') || String(row.bulan_tahun ?? '');
    const person = row.nama;
    // Count full month workdays (Mon-Sat minus all holidays)
    const totalHariKerja = countWorkdays(ym, holidays);

    // Count workdays from start of month up to TODAY (inclusive)
    const hariKerjaHariIni = elapsedWorkdays(ym, holidays, today);

    // SISA HARI = Workdays remaining FROM TOMORROW until END OF MONTH
    let sisaHari: number;
    if (monthIsCurrent(ym, today)) {
      // Calculate workdays from tomorrow onwards
      const p = parseYm(ym);
      if (!p) {
        sisaHari = 0;
      } else {
        const holidaySet = new Set<string>();
        const national = getNationalHolidaysInMonth(monthKey(ym) || ym);
        national.forEach(h => holidaySet.add(h));
        holidays?.forEach(h => holidaySet.add(h));

        sisaHari = 0;
        const totalDaysInMonth = daysInMonth(p.year, p.month);
        for (let d = today.getDate() + 1; d <= totalDaysInMonth; d++) {
          const dow = new Date(p.year, p.month - 1, d).getDay();
          if (dow === 0) continue; // Skip Sunday
          if (holidaySet.has(dateKey(p.year, p.month, d))) continue; // Skip holiday
          sisaHari++;
        }
      }
    } else {
      // Past or future month: 0 remaining
      sisaHari = 0;
    }
    const targetMonthly = Number(row.target_monthly) || 0;
    // GAJI bulan ini = `Target Cost / Posisi` (dibaca di bawah; dihitung di
    // sini hanya supaya Target Daily bisa memakainya). Lihat catatan di
    // penimpaan `target_cost_posisi` pada return.
    const salaryAmount = salaries.amountFor(person, monthKey(ym) || ym) ?? null;
    // Spec user: Target Daily = gaji bulan itu ÷ hari kerja efektif bulan itu
    // (Mon–Sat minus libur nasional + daftar_libur; jumlahnya berubah tiap
    // bulan). Bukan lagi targetMonthly ÷ hari kerja. 0 bila gaji belum
    // diinput atau hari kerjanya 0.
    const targetDaily = salaryAmount != null && totalHariKerja > 0 ? Math.round(salaryAmount / totalHariKerja) : 0;

    const realisasiMonthly = monthlyRealisasi(sewing, person, ym);
    const sisaTargetMonthly = Math.max(0, targetMonthly - realisasiMonthly);
    const progressMonthly = targetMonthly > 0 ? realisasiMonthly / targetMonthly : 0;
    const targetNgebutHari = sisaHari > 0 ? Math.ceil(sisaTargetMonthly / sisaHari) : 0;

    // Realization cost & benefit share one rate per design (`effectiveDetailRate`),
    // so the money shown for a design never disagrees between the two.
    //
    // SATU sumber per baris, tidak pernah dijumlahkan dua-duanya: bila baris
    // punya rincian desain, jalur per-desain yang dipakai (perilaku lama).
    // Bila TIDAK ada rincian (keadaan live: `target_jahit_detail` kosong),
    // cost dihitung LANGSUNG dari laporan sewing × tarif work order-nya —
    // tanpa ini Realisasi Cost selalu 0 walau penjahit sudah menjahit.
    const myDetails = details.filter((d) => d.targetJahitId === row.id);
    const enrichedDetails = enrichDetails(myDetails, sewing, person, ym, workOrderDesign);
    let realisasiCostPosisi = 0;
    if (myDetails.length > 0) {
      enrichedDetails.forEach((e, i) => {
        realisasiCostPosisi += e.qtyRealisasi * effectiveDetailRate(myDetails[i], prices);
      });
    } else {
      realisasiCostPosisi = sewingDirectRealisasiCost(
        sewing, person, ym, workOrderDesign, prices, rateByWorkOrder,
      );
    }

    const selisihCostPosisi = salaryAmount == null ? null : salaryAmount - realisasiCostPosisi;

    const isCurrent = monthIsCurrent(ym, today);
    const isPast = monthIsPast(ym, today);
    const statusFinal = finalStatus(realisasiMonthly, targetMonthly, isCurrent, isPast);

    // Accumulation across this person's months up to this row.
    const acc = accumByPerson.get(person) ?? { target: 0, realisasi: 0 };
    acc.target += targetMonthly;
    acc.realisasi += realisasiMonthly;
    accumByPerson.set(person, acc);
    const targetAccum = acc.target;
    const realisasiAccum = acc.realisasi;
    const selisihAccum = realisasiAccum - targetAccum;
    const progressAccum = targetAccum > 0 ? realisasiAccum / targetAccum : 0;
    const statusFinalAkumulasi = finalStatus(realisasiAccum, targetAccum, isCurrent, isPast);
    // 'Ngebut' for the accumulation only makes sense in the current month.
    const targetNgebutHariAkumulasi = isCurrent && sisaHari > 0 ? Math.ceil(Math.max(0, targetAccum - realisasiAccum) / sisaHari) : 0;

    // Benefit is per design, not per month: rates differ by production code, so
    // each design's surplus is multiplied by its own rate. `extraProduction` is
    // the summed surplus across designs that actually beat their own target.
    const designBenefits = calculateDesignBenefits(
      myDetails,
      enrichedDetails.map((e) => e.qtyRealisasi),
      prices,
    );
    const extraProduction = designBenefits.reduce((sum, b) => sum + b.extraProduction, 0);
    const benefitAmount = designBenefits.reduce((sum, b) => sum + b.benefitAmount, 0);

    // GAJI bulan ini = `Target Cost / Posisi`. Dibaca dari expense_entries,
    // bukan dari kolom `target_cost_posisi` (kolom itu tidak lagi ditulis).
    //
    // Inilah SATU-SATUNYA titik suntiknya: seluruh pembaca hilir — tabel Target
    // Jahit, Laporan, kedua chart biaya, dan Sisa Uang — membaca
    // `target_cost_posisi` dari baris HASIL fungsi ini, jadi menimpanya di sini
    // sudah cukup. Yang perlu diubah terpisah hanya `computeDebt` dan
    // `generateTargetsFromPlanning`, karena keduanya menyentuh DB langsung.
    // (`salaryAmount` sudah dibaca di atas untuk Target Daily.)
    return {
      ...row,
      // Ditimpa dengan gaji; `null` (belum diinput) menjadi 0 supaya seluruh
      // perhitungan uang di hilir tetap menerima angka, bukan null.
      target_cost_posisi: salaryAmount ?? 0,
      salaryAmount,
      totalHariKerja,
      hariKerjaHariIni,
      sisaHari,
      targetDaily,
      targetNgebutHari,
      realisasiMonthly,
      sisaTargetMonthly,
      progressMonthly,
      realisasiCostPosisi,
      selisihCostPosisi,
      targetAccum,
      realisasiAccum,
      selisihAccum,
      targetNgebutHariAkumulasi,
      progressAccum,
      statusFinal,
      statusFinalAkumulasi,
      extraProduction,
      benefitAmount,
    };
  });
}

// ===== Total akumulasi per penjahit (bukan per bulan) =====

export interface PersonAccumTotal {
  nama: string;
  posisi: string;
  /** Akumulasi akhir orang itu (nilai baris bulan terakhirnya). */
  totalTarget: number;
  totalRealisasi: number;
  /** totalRealisasi − totalTarget (sama dengan definisi `selisihAccum`). */
  selisih: number;
  /** 0..1 — `totalTarget > 0 ? totalRealisasi / totalTarget : 0`. */
  progress: number;
  statusFinalAkumulasi: string;
}

/**
 * Ringkas baris ter-enrich menjadi SATU baris total per penjahit.
 *
 * Nilai akumulasi per baris (`targetAccum`/`realisasiAccum`) adalah jumlah
 * kumulatif dari awal sampai bulan baris itu sendiri, jadi total seseorang
 * adalah nilai pada baris bulannya yang TERAKHIR — bukan jumlah semua
 * baris bulanan (menjumlahkannya lagi akan dobel hitung: baris Juli sudah
 * memuat Juni).
 *
 * Pengelompokan memakai `nama` saja (satu orang bisa tercatat dengan posisi
 * berbeda antar-bulan); `posisi` yang dipakai adalah posisi baris terakhir
 * orang itu. Bulan terakhir ditentukan dengan `monthKey(bulan_tahun)`
 * terbesar — bukan posisi di array maupun nilai akumulasi terbesar — supaya
 * fungsi ini tetap benar walau inputnya sudah diurutkan menurun untuk
 * tampilan. Hasil diurutkan mengikuti URUTAN KEMUNCULAN nama di input
 * (input halaman sudah menurun per bulan): tanpa pengurutan alfabet ulang.
 *
 * Status final mengikuti `finalStatus` dengan bulan terakhir orang itu:
 * bulan berjalan / mendatang → 'Berjalan'; sudah lewat → 'Tercapai' bila
 * realisasi ≥ target (target > 0), selain itu 'Tidak Tercapai'.
 */
export function buildPersonAccumTotals(rows: EnrichedTargetRow[], today: Date = new Date()): PersonAccumTotal[] {
  const order: string[] = [];
  const lastByName = new Map<string, { key: string; row: EnrichedTargetRow }>();
  for (const row of rows) {
    const nama = String(row.nama ?? '');
    if (!lastByName.has(nama)) order.push(nama);
    const key = monthKey(row.bulan_tahun ?? '');
    const prev = lastByName.get(nama);
    if (!prev || key >= prev.key) lastByName.set(nama, { key, row });
  }
  const totals: PersonAccumTotal[] = [];
  for (const nama of order) {
    const { row } = lastByName.get(nama)!;
    const totalTarget = Number(row.targetAccum) || 0;
    const totalRealisasi = Number(row.realisasiAccum) || 0;
    totals.push({
      nama,
      posisi: String(row.posisi ?? ''),
      totalTarget,
      totalRealisasi,
      selisih: totalRealisasi - totalTarget,
      progress: totalTarget > 0 ? totalRealisasi / totalTarget : 0,
      statusFinalAkumulasi: finalStatus(totalRealisasi, totalTarget, monthIsCurrent(row.bulan_tahun ?? '', today), monthIsPast(row.bulan_tahun ?? '', today)),
    });
  }
  return totals;
}
