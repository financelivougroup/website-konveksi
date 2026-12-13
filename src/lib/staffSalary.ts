// Modul murni: TANPA import apa pun, supaya bisa diuji `node --test` tanpa
// database dan tanpa alias `@/`. Pola yang sama dengan `targetBenefit.ts`,
// `targetGeneration.ts`, dan `targetDetailIdentity.ts`.
//
// Normalisasi bulan ('YYYY-MM') direplikasi lokal di bawah (bukan import
// dari `monthYear.ts`) agar modul ini tetap tanpa import dan bisa diuji
// langsung oleh Node. `monthYear.ts` tidak mengimpornya pun, jadi tidak ada
// cycle; replikasi eksplisit ini mengikuti pola file-file murni lain.
//
// Permintaan user (verbatim):
//   "saya pengen di Target Jahit, bagian Target Cost / Posisi itu adalah salary
//    mereka di bulan itu. ... yg bisa lihat si Expense Salary ini cuma si USER
//    yang punya nama tsb, finance dan juga owner."
//
// Keputusan user:
//   1. Gaji diinput lewat Expense, kategori MANPOWER > SALARY.
//   2. Bulan gaji diambil dari `entry_date` (bukan kolom bulan tersendiri).
//   3. Satu orang = satu baris gaji per bulan.

/** Nama Main Category tempat gaji berada — disalin ke baris saat dicatat. */
export const SALARY_MAIN_CATEGORY = 'MANPOWER'

/**
 * Nama Sub Category gaji — disalin ke baris saat dicatat.
 *
 * Dipakai juga oleh partial unique index `expense_entries_salary_unique` di
 * database. Kalau nama kategori ini diganti di halaman Kategori Biaya, baris
 * BARU berhenti terdeteksi sebagai gaji; baris lama tetap terbaca karena
 * namanya tersalin. Keterbatasan yang diketahui, bukan kelalaian.
 */
export const SALARY_SUB_CATEGORY = 'SALARY'

/** Nama bulan (huruf kecil) -> nomor bulan 1-12, Inggris + Indonesia. */
const SALARY_MONTH_NUMBER_BY_NAME: Readonly<Record<string, number>> = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2,
  maret: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  agustus: 8, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, october: 10, oct: 10, okt: 10,
  november: 11, nov: 11,
  desember: 12, december: 12, dec: 12, des: 12,
}

/**
 * Ekstrak komponen tahun-bulan dari tanggal/timestamp numerik dan dari teks
 * bulan (Inggris/Indonesia), mis. `'30 November 2026'` / `'November 30, 2026'`.
 * Kembalikan `null` bila tak terbaca.
 */
function extractYearMonth(text: string): { year: string; month: number } | null {
  const numeric = text.match(/^(\d{4})[-/](\d{1,2})/)
  if (numeric) {
    const month = Number(numeric[2])
    return month >= 1 && month <= 12 ? { year: numeric[1], month } : null
  }
  const lower = text.toLowerCase()
  const dayFirst = lower.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/)
  if (dayFirst) {
    const month = SALARY_MONTH_NUMBER_BY_NAME[dayFirst[2]]
    const day = Number(dayFirst[1])
    return month && day >= 1 && day <= 31 ? { year: dayFirst[3], month } : null
  }
  const monthFirst = lower.match(/^([a-z]+)(?:\s+(\d{1,2}),?)?\s+(\d{4})$/)
  if (monthFirst) {
    const month = SALARY_MONTH_NUMBER_BY_NAME[monthFirst[1]]
    if (!month) return null
    if (monthFirst[2] !== undefined) {
      const day = Number(monthFirst[2])
      if (day < 1 || day > 31) return null
    }
    return { year: monthFirst[3], month }
  }
  const yearFirst = lower.match(/^(\d{4})\s+([a-z]+)$/)
  if (yearFirst) {
    const month = SALARY_MONTH_NUMBER_BY_NAME[yearFirst[2]]
    return month ? { year: yearFirst[1], month } : null
  }
  return null
}

function salaryMonthKey(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ''
      : `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`
  }
  if (typeof value !== 'string') return ''
  const text = value.trim().replace(/\s+/g, ' ')
  if (!text) return ''
  const parsed = extractYearMonth(text)
  return parsed ? `${parsed.year}-${String(parsed.month).padStart(2, '0')}` : ''
}

/**
 * `YYYY-MM-DD` (atau teks bulan apa pun yang terbaca) -> `YYYY-MM`.
 *
 * Mengembalikan string kosong untuk nilai yang tidak berbentuk tanggal/bulan,
 * supaya baris cacat tidak diam-diam masuk ke bucket bulan yang salah.
 * Mengiris komponen awal (bukan `Date`) agar tidak ada pergeseran zona waktu:
 * nilai ini adalah tanggal murni tanpa jam.
 */
export function salaryMonthOf(entryDate: unknown): string {
  return salaryMonthKey(entryDate)
}

/** Bagian baris yang dibutuhkan untuk mengenali sebuah baris gaji. */
export interface SalaryRowShape {
  /** Karyawan penerima gaji; `null` berarti baris ini dibayarkan ke vendor. */
  staffId: number | null
  mainCategoryName: string
  subCategoryName: string
}

/**
 * True bila baris ini adalah pembayaran gaji ke seorang karyawan.
 *
 * Dua syarat, dan keduanya perlu: ada `staff_id` DAN kategorinya SALARY.
 * `staff_id` saja tidak cukup — kelak mungkin ada pembayaran lain ke karyawan
 * (mis. reimburse) yang tidak boleh diperlakukan sebagai gaji bulanan.
 */
export function isSalaryRow(row: SalaryRowShape): boolean {
  return (
    row.staffId !== null &&
    row.staffId !== undefined &&
    row.subCategoryName === SALARY_SUB_CATEGORY
  )
}

/** Satu baris gaji, dalam bentuk yang dibutuhkan pencarian. */
export interface SalaryEntryInput {
  /** Nama karyawan penerima — harus sama persis dengan `target_jahit.nama`. */
  staffName: string
  /**
   * `register_penjahit.id` penerima. Bila terisi, nama kanoniknya (dari
   * register, `pic_penjahit`) MENANG atas `staffName`: kolom `vendor_name`
   * pada expense berisi nama penerima dari Excel (mis. "Arif Budiman",
   * "Selvi", "Ince") yang bisa berbeda dari register/target ("Arief
   * Budiman", "Selvi Oktapiani", "Deslince Bui"). Tanpa ini, gaji yang
   * SUDAH diinput tampil sebagai "Gaji belum diinput".
   */
  staffId?: number | null
  /** `YYYY-MM-DD`; bulannya dipakai sebagai kunci. */
  entryDate: string
  /** Nominal gaji bulan itu. */
  amount: number
}

/** Peta `register_penjahit.id` → nama kanonik (`pic_penjahit`). */
export type StaffCanonicalNameMap = ReadonlyMap<number, string>

/**
 * Alias nama yang diketahui dari import Expense: kunci huruf kecil
 * `vendor_name`, nilai nama kanonik register/target. Hanya dipakai bila
 * `staffId` tidak terisi atau tidak ada di peta register — tidak pernah
 * menimpa resolusi berbasis `staffId`.
 *
 * Catatan rename register: 'Selvi' dan 'Ince' bukan lagi nama register
 * (kini 'Selvi Oktapiani' dan 'Deslince Bui'), jadi pemetaan dari kedua
 * nama lama itu ke nama register baru aman — tidak menabrak karyawan lain
 * yang masih hidup. Entri 'selvi oktapiani' sengaja identitas karena itu
 * sudah nama register sekarang; ditulis eksplisit supaya niatnya terbaca.
 */
export const KNOWN_SALARY_NAME_ALIASES: Readonly<Record<string, string>> = {
  'arif budiman': 'Arief Budiman',
  'selvi oktapiani': 'Selvi Oktapiani',
  selvi: 'Selvi Oktapiani',
  ince: 'Deslince Bui',
}

/** Normalisasi nama untuk pencocokan: trim + huruf kecil + spasi tunggal. */
export function normalizeStaffNameKey(name: string): string {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Nama kanonik satu baris gaji: register (via `staffId`) > alias dikenal >
 * `staffName` apa adanya.
 */
export function canonicalSalaryName(
  entry: Pick<SalaryEntryInput, 'staffName' | 'staffId'>,
  canonicalByStaffId?: StaffCanonicalNameMap,
): string {
  const staffId = entry.staffId ?? null
  if (staffId !== null && staffId !== undefined) {
    const fromRegister = canonicalByStaffId?.get(Number(staffId))?.trim()
    if (fromRegister) return fromRegister
  }
  const alias = KNOWN_SALARY_NAME_ALIASES[normalizeStaffNameKey(entry.staffName)]
  return alias ?? String(entry.staffName ?? '').trim()
}

/**
 * Pencarian gaji per (nama, bulan).
 *
 * Dibuat sekali lalu ditanyakan berkali-kali: satu kali lintas data, bukan
 * `find` per baris target yang akan berulang kali melintasi array yang sama.
 */
export interface SalaryLookup {
  /**
   * Nominal gaji, atau `undefined` bila belum diinput.
   *
   * `undefined` sengaja dibedakan dari `0`: pemanggil harus bisa membedakan
   * "gajinya nol rupiah" (tidak mungkin terjadi) dari "belum diinput sama
   * sekali", karena yang kedua ditampilkan sebagai "—" dan badge.
   */
  amountFor(name: string, ym: string): number | undefined
  /** True bila gaji untuk (nama, bulan) sudah diinput. */
  has(name: string, ym: string): boolean
  /**
   * Nominal gaji lewat identitas `register_penjahit.id` (nama kanoniknya dari
   * peta yang diberikan ke `buildSalaryLookup`). Inilah jalur utama: tidak
   * bergantung pada ejaan `vendor_name`.
   */
  amountForStaffId(staffId: number, ym: string): number | undefined
  /** True bila gaji untuk (staffId, bulan) sudah diinput. */
  hasStaffId(staffId: number, ym: string): boolean
}

/** Kunci gabungan nama + bulan. Dipisah karakter yang tidak muncul di keduanya. */
function keyOf(name: string, ym: string): string {
  return `${String(name ?? '').trim()}\u0000${salaryMonthKey(ym) || String(ym ?? '').trim()}`
}

/**
 * Susun pencarian gaji dari baris-baris gaji.
 *
 * Nominal dijumlahkan bila ternyata ada lebih dari satu baris untuk (nama,
 * bulan). Partial unique index `expense_entries_salary_unique` seharusnya sudah
 * mencegahnya, jadi penjumlahan ini adalah jaring pengaman — bukan aturan yang
 * diandalkan. Baris dengan tanggal cacat dilewati, bukan dimasukkan ke bulan
 * yang salah.
 */
export function buildSalaryLookup(
  entries: readonly SalaryEntryInput[],
  canonicalByStaffId?: StaffCanonicalNameMap,
): SalaryLookup {
  const perKey = new Map<string, number>()

  for (const entry of entries) {
    const ym = salaryMonthOf(entry.entryDate)
    if (!ym) continue;
    const key = keyOf(canonicalSalaryName(entry, canonicalByStaffId), ym)
    const amount = Number(entry.amount)
    perKey.set(key, (perKey.get(key) ?? 0) + (Number.isFinite(amount) ? amount : 0))
  }

  return {
    amountFor(name: string, ym: string): number | undefined {
      return perKey.get(keyOf(name, ym))
    },
    has(name: string, ym: string): boolean {
      return perKey.has(keyOf(name, ym))
    },
    amountForStaffId(staffId: number, ym: string): number | undefined {
      const canonical = canonicalByStaffId?.get(Number(staffId))?.trim()
      return canonical ? perKey.get(keyOf(canonical, ym)) : undefined
    },
    hasStaffId(staffId: number, ym: string): boolean {
      return this.amountForStaffId(staffId, ym) !== undefined
    },
  }
}

/**
 * Pencarian kosong — dipakai sebagai nilai awal sebelum data gaji termuat, dan
 * oleh halaman yang memang tidak menampilkan biaya.
 *
 * Disediakan sebagai fungsi (bukan satu objek bersama) supaya tidak ada pemanggil
 * yang bisa menyetel isinya lewat referensi yang sama.
 */
export function emptySalaryLookup(): SalaryLookup {
  return buildSalaryLookup([])
}

/** Bentuk minimal kelompok yang perlu diperiksa gajinya: nama + bulan. */
export interface SalaryKeyedGroup {
  namaPenjahit: string
  /** 'YYYY-MM' */
  bulanTarget: string
}

/** Kelompok yang gajinya belum diinput — nama + bulan, bukan sekadar jumlah. */
export interface MissingSalary {
  nama: string
  bulan: string
}

/**
 * Pisahkan kelompok menjadi yang **boleh digenerate** dan yang **gajinya belum
 * diinput**.
 *
 * Permintaan user (verbatim): *"kalo data lama yang udah keinput ya di NULL kan
 * saja, tapi nextnya ya bakal gagal ke generate"*.
 *
 * Dipisah ke modul murni ini — bukan ditulis inline di service Supabase —
 * mengikuti pola `isGeneratablePlanningRow` di `targetGeneration.ts`, supaya
 * aturan terpenting fitur ini (SIAPA yang boleh digenerate) bisa diuji tanpa
 * database. Sebelumnya aturan ini hidup di dalam `staffDebt.ts` yang mengimpor
 * Supabase, jadi tidak mungkin diuji `node --test`.
 *
 * Kelompok yang belum ada gajinya DILEWATI, sisanya tetap jalan: satu orang yang
 * gajinya belum diisi tidak boleh menggagalkan generate orang lain.
 *
 * `missing` sengaja memuat nama + bulan (bukan hanya jumlahnya) supaya alert-nya
 * bisa ditindaklanjuti — user perlu tahu siapa dan bulan apa yang harus diisi.
 * Urutan asli dipertahankan agar pesannya stabil antar-pemuatan.
 */
export function splitGroupsBySalary<T extends SalaryKeyedGroup>(
  groups: readonly T[],
  salaries: SalaryLookup,
): { generatable: T[]; missing: MissingSalary[] } {
  const generatable: T[] = []
  const missing: MissingSalary[] = []

  for (const group of groups) {
    if (salaries.has(group.namaPenjahit, group.bulanTarget)) {
      generatable.push(group)
    } else {
      missing.push({ nama: group.namaPenjahit, bulan: group.bulanTarget })
    }
  }

  return { generatable, missing }
}
