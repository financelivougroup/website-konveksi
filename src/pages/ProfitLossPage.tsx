import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { PillTabs } from '@/components/Production/PillTabs';
import { ChevronRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from 'recharts';
import { cn, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatRupiahRingkas } from '@/lib/targetJahitReport';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import {
  ALL_TIME,
  buildCategoryRows,
  deltaPercent,
  inWindow,
  marginPercent,
  monthOptions,
  monthWindow,
  previousMonthWindow,
  shiftWindow,
  type Window,
} from '@/lib/profitLoss';
import { T_TABLE, T_TH, T_TD } from '@/lib/tableStyles';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import {
  fetchProfitLossData,
  type ProfitLossData,
} from '@/services/profitLoss';

/**
 * Profit & Loss — isi kartu dan tabelnya mengikuti gambar referensi pemilik produk.
 *
 *   - Kepala halaman, tab, dan garis kiri sama dengan halaman lain
 *     (audit UI 24 Des 2026); judulnya sama dengan nama menunya.
 *   - Kartunya PUTIH di atas latar terang. Mode gelap halaman ini belum
 *     dirancang.
 *   - Halaman ini MONOKROM. Angka negatif ditulis dengan tanda minus di teks
 *     gelap biasa — TIDAK merah — persis seperti referensi. Itu keputusan
 *     pemilik produk, termasuk `Rp -2.000.000` yang menaruh minus SETELAH "Rp".
 *   - Kartu dan tabel memakai format angka yang sama: titik ribuan.
 */

/** Tiga tab di kartu ringkasan, persis referensi. */
type SummaryTab = 'kategori' | 'status' | 'bulanan';

const TABS: Array<{ id: SummaryTab; label: string }> = [
  { id: 'kategori', label: 'Kategori' },
  { id: 'status', label: 'Detail Status' },
  { id: 'bulanan', label: 'Bulanan' },
];

/**
 * Dua seri di grafik bulanan.
 *
 * Warna diambil dari pasangan biru/oranye yang sudah divalidasi di
 * `TargetJahitCharts.tsx` dan dipakai juga di `ExpensePage.tsx`. Catatan di
 * `ExpensePage.tsx` (TREND_CONFIG) melarang memakai violet sebagai seri kedua:
 * violet `#8B5CF6` terhadap biru `#3987E5` hanya berjarak ΔE 4,1 (deutan) /
 * 13,5 (mata normal), di bawah ambang 15.
 *
 * Warna masuk lewat `ChartStyle` (dari `ChartContainer`), jadi latar terang
 * maupun gelap sama-sama tertangani tanpa kelas `dark:` di sini.
 */
const CHART_CONFIG = {
  income: { label: 'Pemasukan', theme: { light: '#2a78d6', dark: '#3987e5' } },
  expense: { label: 'Pengeluaran', theme: { light: '#e34948', dark: '#e66767' } },
} satisfies ChartConfig;

/** Satu angka di belakang koma, mengikuti format Indonesia. */
function formatDecimal(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

/** Angka tabel: titik ribuan seperti kartu KPI, tanpa simbol mata uang. */
function formatTableNumber(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  return n.toLocaleString('id-ID');
}

/** Angka kartu KPI: format Indonesia dengan awalan "Rp " — persis referensi. */
function formatKpiCurrency(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function formatPercent(value: number | null): string {
  return value === null ? '—' : `${formatDecimal(value)}%`;
}

export function ProfitLossPage() {
  const [data, setData] = useState<ProfitLossData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<SummaryTab>('kategori');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [customWindow, setCustomWindow] = useState<Window | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Pemuatan awal memakai `.then()`, bukan `await` di badan effect — `await`
  // membuat setState berjalan sinkron di dalam effect, yang ditolak
  // `react-hooks/set-state-in-effect` (pola VendorTab).
  useEffect(() => {
    let cancelled = false;

    void fetchProfitLossData().then(({ data: result, error }) => {
      if (cancelled) return;
      setLoadError(error?.message ?? null);
      if (!error) setData(result);
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [attempt]);

  const months = useMemo(() => data?.months ?? [], [data]);

  /**
   * Periode aktif beserta pembandingnya.
   *
   * Tiga keadaan, berurutan menurut prioritas:
   *   1. User mengisi tanggal sendiri  -> rentang itu, dibanding rentang sama panjang sebelumnya.
   *   2. User memilih bulan            -> bulan itu, dibanding bulan kalender sebelumnya.
   *   3. Belum memilih apa pun         -> SELURUH RIWAYAT, memakai `ALL_TIME`.
   *
   * Keadaan 3 sengaja begitu: pemilih periode di referensi berbunyi "Semua
   * Waktu", dan menjadikannya default berarti pilihan itu jujur — begitu
   * halaman dibuka, yang tampil memang seluruh data, bukan bulan tertentu yang
   * kebetulan dipilih diam-diam.
   */
  const period = useMemo(() => {
    if (customWindow) return { window: customWindow, label: null as string | null, month: null as string | null };
    if (selectedMonth) {
      const w = monthWindow(selectedMonth);
      if (w) return { window: w, label: null, month: selectedMonth };
    }
    return { window: ALL_TIME, label: 'Semua Waktu', month: null };
    // `latestMonth` sengaja tidak ikut jadi default; lihat komentar di atas.
  }, [customWindow, selectedMonth]);

  const isAllTime = period.label === 'Semua Waktu';

  /** Perbandingan periode sebelumnya; `null` bila tidak ada dasarnya. */
  const comparison = useMemo(() => {
    if (customWindow) return shiftWindow(customWindow);
    if (period.month) return previousMonthWindow(period.month);
    return null;
  }, [customWindow, period.month]);

  const invoicesIn = useCallback(
    (w: Window) => (data?.invoices ?? []).filter((inv) => inWindow(inv.invoiceDate, w)),
    [data],
  );
  const expensesIn = useCallback(
    (w: Window) => (data?.expenses ?? []).filter((e) => inWindow(e.entryDate, w)),
    [data],
  );

  const current = useMemo(() => {
    const inv = invoicesIn(period.window);
    const exp = expensesIn(period.window);
    const income = inv.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
    const expense = exp.reduce((s, r) => s + (Number(r.totalPayment) || 0), 0);
    return { inv, exp, income, expense, profit: income - expense };
  }, [invoicesIn, expensesIn, period.window]);

  const previous = useMemo(() => {
    if (!comparison) return null;
    const inv = invoicesIn(comparison);
    const exp = expensesIn(comparison);
    const income = inv.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
    const expense = exp.reduce((s, r) => s + (Number(r.totalPayment) || 0), 0);
    return { income, expense, profit: income - expense };
  }, [comparison, invoicesIn, expensesIn]);

  const margin = marginPercent(current.income, current.profit);

  /** Baris "vs Periode Sebelumnya" di bawah tiap nilai KPI. */
  const deltaLabels = useMemo(() => {
    const vs = 'vs Periode Sebelumnya';
    if (isAllTime) return { income: 'Seluruh periode', expense: 'Seluruh periode', profit: '', margin: '' };
    if (!previous) return { income: vs, expense: vs, profit: vs, margin: vs };
    const f = (cur: number, prev: number) => {
      const d = deltaPercent(cur, prev);
      return d === null ? vs : `${formatDecimal(d)}% ${vs}`;
    };
    return {
      income: f(current.income, previous.income),
      expense: f(current.expense, previous.expense),
      profit: f(current.profit, previous.profit),
      margin: previous.income === 0 ? vs : f(current.profit, previous.profit),
    };
  }, [isAllTime, previous, current]);

  /**
   * Baris tabel untuk tab "Kategori".
   *
   * Satu baris per Main Category BIAYA. `invoices` tidak punya kategori, jadi
   * pemasukan per kategori tidak diukur — kolom Pemasukan/Profit/Margin per
   * kategori dibiarkan kosong ("—") dan hanya baris TOTAL yang menampilkan
   * angka nyata. Lihat `buildCategoryRows`.
   */
  const categoryRows = useMemo(() => buildCategoryRows(current.exp), [current.exp]);

  // `months` dari service KRONOLOGIS MENAIK (urutan sumbu waktu grafik).
  // Dua urutan tampil diturunkan darinya TANPA mengubah array aslinya:
  //  - `monthlyRowsDesc` — TERBARU DULU untuk tab Bulanan (MonthlyTable);
  //  - pilihan dropdown bulan lewat `monthOptions` (terbaru dulu, kronologis).
  // BarChart di bawah tetap membaca `monthlyRows` yang menaik.
  const monthlyRowsDesc = useMemo(
    () => [...months].reverse().map((m) => ({ ...m, label: formatMonthYearFromYm(m.month) })),
    [months],
  );
  const bulanOptions = useMemo(() => monthOptions(months), [months]);

  const monthlyRows = useMemo(
    () => months.map((m) => ({ ...m, label: formatMonthYearFromYm(m.month) })),
    [months],
  );

  const statusRows = useMemo(() => {
    // Rincian per Type (EXPENSE / PURCHASE) — tingkat teratas pohon kategori.
    const perType = new Map<string, { expense: number; count: number }>();
    for (const e of current.exp) {
      const key = (e.typeName ?? '').trim() || '(tanpa tipe)';
      const bucket = perType.get(key) ?? { expense: 0, count: 0 };
      bucket.expense += Number(e.totalPayment) || 0;
      bucket.count += 1;
      perType.set(key, bucket);
    }
    return [...perType.entries()]
      .map(([name, v]) => ({ name, expense: v.expense, count: v.count }))
      .sort((a, b) => b.expense - a.expense);
  }, [current.exp]);

  const toggleExpanded = (name: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const hasAnyData = months.length > 0;

  return (
    <main className="flex-1 min-h-0 min-w-0 overflow-auto bg-slate-50">
      <div className="w-full px-3 pt-3 pb-6">
        <PageHeader title={<>Profit &amp; Loss</>} className="mb-3" filters={hasAnyData && <>
            <AppSelect
              bare
              value={customWindow ? '__custom' : selectedMonth}
              onValueChange={(value) => {
                setCustomWindow(null);
                setSelectedMonth(value === '__custom' ? '' : value);
              }}
              placeholder="Semua Waktu"
              triggerClassName="h-8 w-[168px] bg-white text-[12px] max-sm:w-full"
              options={[
                // Terbaru dulu secara kronologis: `monthOptions` mengurutkan lewat kunci 'YYYY-MM'.
                ...bulanOptions.map((o) => ({ value: o.value, label: formatMonthYearFromYm(o.value) })),
                ...(customWindow ? [{ value: '__custom', label: 'Rentang khusus' }] : []),
              ]}
            />
            <div className="flex min-w-0 items-center gap-1.5 max-sm:w-full">
              <AppDatePicker
                aria-label="Tanggal awal periode"
                value={customWindow?.start ?? ''}
                onChange={(start) => {
                  setSelectedMonth('');
                  setCustomWindow((prev) => (start ? { start, end: prev?.end ?? start } : null));
                }}
                className="w-[148px] max-sm:w-auto max-sm:flex-1 [&>button]:size-8 [&>input]:h-8 [&>input]:text-[12px] [&>input]:bg-white [&>input]:tabular-nums"
              />
              <span className="text-muted-foreground">–</span>
              <AppDatePicker
                aria-label="Tanggal akhir periode"
                value={customWindow?.end ?? ''}
                onChange={(end) => {
                  setSelectedMonth('');
                  setCustomWindow((prev) => (end ? { start: prev?.start ?? end, end } : null));
                }}
                className="w-[148px] max-sm:w-auto max-sm:flex-1 [&>button]:size-8 [&>input]:h-8 [&>input]:text-[12px] [&>input]:bg-white [&>input]:tabular-nums"
              />
            </div>
          </>} />

        {loading ? (
          <ProfitLossSkeleton />
        ) : loadError ? (
          <LoadError
            error={loadError}
            onRetry={() => { setLoading(true); setAttempt((value) => value + 1); }}
            className="rounded-xl border border-slate-200 bg-white"
          />
        ) : !hasAnyData ? (
          <p role="status" className="rounded-xl border border-slate-200 bg-white py-14 text-center text-[13px] text-muted-foreground">
            Belum ada invoice maupun biaya
          </p>
        ) : (
          <>
            {/* Empat kartu KPI — satu baris, lebar sama. */}
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <KpiCard label="Total Pemasukan" value={formatKpiCurrency(current.income)} note={deltaLabels.income} />
              <KpiCard label="Total Pengeluaran" value={formatKpiCurrency(current.expense)} note={deltaLabels.expense} />
              <KpiCard label="Profit Bersih" value={formatKpiCurrency(current.profit)} note={deltaLabels.profit} />
              <KpiCard
                label="Margin Profit"
                value={formatPercent(margin)}
                note={margin === null ? 'Tidak ada margin' : 'dari pemasukan'}
              />
            </div>

            {/* Kartu "Ringkasan Kategori" */}
            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                <h2 className="text-[14px] font-semibold text-slate-900">Ringkasan Kategori</h2>

                <PillTabs size="sm" aria-label="Pilih tampilan ringkasan" items={TABS} active={tab} onChange={setTab} />
              </div>

              {tab === 'kategori' && (
                <CategoryTable
                  rows={categoryRows}
                  totals={{ income: current.income, expense: current.expense, profit: current.profit, margin }}
                  expanded={expanded}
                  onToggle={toggleExpanded}
                />
              )}

              {tab === 'status' && <StatusTable rows={statusRows} totalExpense={current.expense} />}

              {tab === 'bulanan' && <MonthlyTable rows={monthlyRowsDesc} />}
            </div>

            {/* Grafik bulanan. SENGAJA DI LUAR kartu ringkasan dan tetap ada
                walaupun referensi tidak memuat grafik sama sekali — pemilik
                produk memintanya. Ditaruh di bawah tabel supaya kartu
                ringkasan tetap persis seperti referensi. */}
            <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <h2 className="text-[14px] font-semibold text-slate-900">Pemasukan vs Pengeluaran per Bulan</h2>
                <div className="flex items-center gap-3 text-[12px] text-slate-600">
                  <LegendDot series="income" />
                  <LegendDot series="expense" />
                </div>
              </div>
              <ChartContainer config={CHART_CONFIG} className="h-[240px] w-full">
                <BarChart data={monthlyRows} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeWidth={1} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    fontSize={11}
                    interval="equidistantPreserveStart"
                    tickFormatter={(label: string) => `${label.slice(0, 3)} ’${label.slice(-2)}`}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    fontSize={11}
                    width={64}
                    tickFormatter={(value: number) => formatRupiahRingkas(value)}
                  />
                  <ChartTooltip
                    cursor={{ fill: 'hsl(var(--muted))', fillOpacity: 0.4 }}
                    content={<ChartTooltipContent indicator="dot" formatter={(value) => formatCurrency(Number(value))} />}
                  />
                  <ReferenceLine y={0} stroke="hsl(var(--border))" />
                  <Bar dataKey="income" fill="var(--color-income)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expense" fill="var(--color-expense)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>

          </>
        )}
      </div>
    </main>
  );
}

/**
 * Kartu KPI.
 *
 * Nilai negatif TIDAK diberi warna merah — mengikuti referensi yang monokrom.
 * Angka minus tetap terbaca dari tanda minusnya.
 */
function KpiCard({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
      <p className="text-[12px] text-slate-600">{label}</p>
      {/* Angka uang tidak pernah dipotong; kalau kartunya sempit, ia turun baris. */}
      <p data-kpi-value="" className="mt-1 break-words text-[24px] font-bold leading-8 tracking-tight tabular-nums text-slate-900">
        {value}
      </p>
      {note && <p className="mt-0.5 text-[12px] text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * Warna diambil langsung dari `CHART_CONFIG`: variabel `--color-*` hanya ada di
 * dalam `ChartContainer`, sedangkan legenda ini berada di luarnya.
 */
function LegendDot({ series }: { series: keyof typeof CHART_CONFIG }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="inline-block size-2.5 rounded-[3px]" style={{ backgroundColor: CHART_CONFIG[series].theme.light }} aria-hidden />
      {CHART_CONFIG[series].label}
    </span>
  );
}

function ProfitLossSkeleton() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Memuat laporan</span>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((card) => (
          <div key={card} className="h-[106px] space-y-3 rounded-xl border border-slate-200 bg-white px-4 py-4">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        {[0, 1, 2, 3, 4, 5].map((row) => <Skeleton key={row} className="h-5 w-full" />)}
      </div>
      <Skeleton className="mt-3 h-[300px] w-full rounded-xl" />
    </div>
  );
}

const NUM_CELL = cn(T_TD, 'px-4 text-right tabular-nums whitespace-nowrap');

interface CategoryRow {
  name: string;
  /** Tidak tersedia per kategori: invoice tidak punya kategori. */
  income: number | null;
  expense: number;
  profit: number | null;
  margin: number | null;
  count: number;
  subs: Array<{ name: string; total: number; count: number }>;
}

/**
 * Tab "Kategori" — kolom persis referensi:
 * KATEGORI | PEMASUKAN | PENGELUARAN | PROFIT | MARGIN, dengan chevron di KANAN.
 */
function CategoryTable({
  rows,
  totals,
  expanded,
  onToggle,
}: {
  rows: CategoryRow[];
  totals: { income: number; expense: number; profit: number; margin: number | null };
  expanded: Set<string>;
  onToggle: (name: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn(T_TABLE, 'w-full')}>
        <thead>
          <tr className="border-b border-slate-200">
            <th className={cn(T_TH, 'text-left')}>Kategori</th>
            <th className={cn(T_TH, 'text-right')}>Pemasukan</th>
            <th className={cn(T_TH, 'text-right')}>Pengeluaran</th>
            <th className={cn(T_TH, 'text-right')}>Profit</th>
            <th className={cn(T_TH, 'text-right')}>Margin</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="py-10 text-center text-[13px] text-muted-foreground">
                Belum ada pengeluaran pada periode ini
              </td>
            </tr>
          )}

          {rows.map((row) => {
            const isOpen = expanded.has(row.name);
            return [
              <tr key={row.name} className="border-b border-slate-100">
                <td className={cn(T_TD, 'px-4 text-left font-semibold text-slate-900')}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => onToggle(row.name)} aria-expanded={isOpen} className="h-auto gap-2 p-0 align-middle text-inherit pointer-coarse:after:-inset-y-2.5">
                    <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', isOpen && 'rotate-90')} />
                    {row.name}
                  </Button>
                </td>
                <td className={cn(NUM_CELL, 'text-muted-foreground')}>{row.income === null ? '—' : formatTableNumber(row.income)}</td>
                <td className={cn(NUM_CELL, 'text-slate-700')}>{formatTableNumber(row.expense)}</td>
                <td className={cn(NUM_CELL, 'text-muted-foreground')}>{row.profit === null ? '—' : formatTableNumber(row.profit)}</td>
                <td className={cn(NUM_CELL, 'text-slate-700')}>{formatPercent(row.margin)}</td>
              </tr>,
              ...(isOpen
                ? row.subs.map((sub) => (
                    <tr key={`${row.name}::${sub.name}`} className="border-b border-slate-100">
                      <td className={cn(T_TD, 'px-4 pl-10 text-left text-slate-600')}>{sub.name}</td>
                      <td className={NUM_CELL} />
                      <td className={cn(NUM_CELL, 'text-slate-600')}>{formatTableNumber(sub.total)}</td>
                      <td className={NUM_CELL} />
                      <td className={NUM_CELL} />
                    </tr>
                  ))
                : []),
            ];
          })}

          {rows.length > 0 && (
            <tr className="border-t-2 border-slate-200 font-semibold">
              <td className={cn(T_TD, 'px-4 text-left font-bold text-slate-900')}>TOTAL</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>{formatTableNumber(totals.income)}</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>{formatTableNumber(totals.expense)}</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>{formatTableNumber(totals.profit)}</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>{formatPercent(totals.margin)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Tab "Detail Status" — rincian biaya per Type (EXPENSE / PURCHASE). */
function StatusTable({ rows, totalExpense }: { rows: Array<{ name: string; expense: number; count: number }>; totalExpense: number }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn(T_TABLE, 'w-full')}>
        <thead>
          <tr className="border-b border-slate-200">
            <th className={cn(T_TH, 'text-left')}>Tipe</th>
            <th className={cn(T_TH, 'text-right')}>Pengeluaran</th>
            <th className={cn(T_TH, 'text-right')}>Transaksi</th>
            <th className={cn(T_TH, 'text-right')}>% Pengeluaran</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="py-10 text-center text-[13px] text-muted-foreground">
                Belum ada pengeluaran pada periode ini
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.name} className="border-b border-slate-100">
              <td className={cn(T_TD, 'px-4 text-left text-slate-700')}>{row.name}</td>
              <td className={cn(NUM_CELL, 'text-slate-700')}>{formatTableNumber(row.expense)}</td>
              <td className={cn(NUM_CELL, 'text-slate-500')}>{row.count}</td>
              <td className={cn(NUM_CELL, 'text-slate-500')}>
                {totalExpense > 0 ? `${formatDecimal(((row.expense / totalExpense) * 100))}%` : '—'}
              </td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr className="border-t-2 border-slate-200">
              <td className={cn(T_TD, 'px-4 text-left font-bold text-slate-900')}>TOTAL</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>{formatTableNumber(totalExpense)}</td>
              <td className={NUM_CELL} />
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>100,0%</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Tab "Bulanan" — angka yang sama dengan grafik, dalam bentuk yang bisa dibaca.
 *
 * Barisnya TERBARU DULU (diberikan halaman sebagai salinan terbalik dari
 * `months` yang menaik), sedangkan BarChart di bawahnya tetap kronologis
 * menaik kiri→kanan. Isi angkanya identik; yang berbeda hanya urutan tampil. */
function MonthlyTable({ rows }: { rows: Array<{ month: string; label: string; income: number; expense: number; profit: number; invoiceCount: number; expenseCount: number }> }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn(T_TABLE, 'w-full')}>
        <thead>
          <tr className="border-b border-slate-200">
            <th className={cn(T_TH, 'text-left')}>Bulan</th>
            <th className={cn(T_TH, 'text-right')}>Pemasukan</th>
            <th className={cn(T_TH, 'text-right')}>Pengeluaran</th>
            <th className={cn(T_TH, 'text-right')}>Profit</th>
            <th className={cn(T_TH, 'text-right')}>Margin</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="py-10 text-center text-[13px] text-muted-foreground">
                Belum ada data bulanan
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.month} className="border-b border-slate-100">
              <td className={cn(T_TD, 'px-4 text-left text-slate-700')}>{row.label}</td>
              <td className={cn(NUM_CELL, 'text-slate-700')}>{formatTableNumber(row.income)}</td>
              <td className={cn(NUM_CELL, 'text-slate-700')}>{formatTableNumber(row.expense)}</td>
              <td className={cn(NUM_CELL, 'text-slate-900')}>{formatTableNumber(row.profit)}</td>
              <td className={cn(NUM_CELL, 'text-slate-700')}>{formatPercent(marginPercent(row.income, row.profit))}</td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr className="border-t-2 border-slate-200">
              <td className={cn(T_TD, 'px-4 text-left font-bold text-slate-900')}>TOTAL</td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>
                {formatTableNumber(rows.reduce((s, r) => s + r.income, 0))}
              </td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>
                {formatTableNumber(rows.reduce((s, r) => s + r.expense, 0))}
              </td>
              <td className={cn(NUM_CELL, 'font-bold text-slate-900')}>
                {formatTableNumber(rows.reduce((s, r) => s + r.profit, 0))}
              </td>
              <td className={NUM_CELL} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default ProfitLossPage;