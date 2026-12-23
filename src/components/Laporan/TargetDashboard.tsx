import { useMemo, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { LineChart, Line, LabelList, CartesianGrid, YAxis, XAxis, Tooltip, PieChart, Pie, Cell } from 'recharts';
import {
  CalendarDays,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Target,
  TrendingUp,
  Users,
  UserRound,
  ChevronRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ChartContainer } from '@/components/ui/chart';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@/components/ui/table';
import { ReportDatePicker } from './ReportDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { ContactAvatar } from '@/components/Contact/ContactAvatar';
import { StaffDebtCard, type StaffDebtRow } from '@/components/TargetJahit/StaffDebtCard';
import {
  dashboard,
  coverageLabel,
  periodOptions,
  reportCsv,
  weekDates,
  type Period,
  type Output,
  type DailyCosts,
  type DashboardData,
} from '@/lib/targetDashboard';
import type { EnrichedTargetRow } from '@/lib/targetCompute';
import { cn } from '@/lib/utils';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { comparisonSeries, previousMonth } from '@/lib/targetComparison';

const number = (v: number) => v.toLocaleString('id-ID');
const rupiah = (v: number | null, signed = false) => v == null ? '—'
  : `${v < 0 ? '−' : signed && v > 0 ? '+' : ''}Rp ${number(Math.round(Math.abs(v)))}`;
const ratio = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const panel = 'rounded-[22px] border-none shadow-none p-5 min-w-0 overflow-hidden';
const muted = 'text-xs text-muted-foreground';
const big = 'text-[32px] leading-tight tracking-tight font-medium tabular-nums';
const pill = 'rounded-full px-4 text-xs data-[state=on]:bg-[#303332] data-[state=on]:text-white';
const periods: Period[] = ['Weekly', 'Monthly', 'Akumulasi'];

function signedDifference(value: number | null, currency = false) {
  if (value == null) return '—';
  const color = value > 0 ? '#15803d' : value < 0 ? '#dc2626' : undefined;
  return <span style={{ color }} className="font-semibold">{currency ? rupiah(value, true) : `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))} pcs`}</span>;
}

function amountWithCoverage(money: NonNullable<DashboardData['money']>, field: 'target' | 'actual' | 'gap') {
  const coverage = coverageLabel(money, field);
  return <>{field === 'gap' ? signedDifference(money.gap, true) : rupiah(money[field])}{coverage && <small className="block text-[10px] font-normal leading-4 text-muted-foreground">{coverage}</small>}</>;
}

function MoneySummary({ data }: { data: DashboardData }) {
  const { money } = data;
  if (!money || data.period === 'Akumulasi') return null;
  return (
    <Card className={cn(panel, 'grid gap-2 sm:grid-cols-3 sm:divide-x sm:gap-0 py-4 sm:px-0')}>
      {([
        [data.period === 'Weekly' ? 'Target prorata' : 'Target', 'target', data.target],
        ['Realisasi', 'actual', data.actual],
        ['Selisih', 'gap', data.actual - data.target],
      ] as const).map(([title, amount, pcs]) => (
        <div key={title} className="flex items-center justify-between sm:block sm:px-5 tabular-nums">
          <div className={muted}>{title} · {amount === 'gap' ? signedDifference(pcs) : `${number(pcs)} pcs`}</div>
          <p className="font-medium sm:text-lg sm:mt-1" title={title === 'Selisih' ? 'Realisasi − Target' : undefined}>
            {amountWithCoverage(money, amount)}
          </p>
        </div>
      ))}
    </Card>
  );
}

function download(data: DashboardData, key: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([reportCsv(data)], { type: 'text/csv;charset=utf-8' }));
  link.download = `target-jahit-${data.period}-${key}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function printReport(data: DashboardData, label: string) {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.opener = null;
  win.document.title = `Laporan Target Jahit • ${label}`;
  const root = createRoot(win.document.body);
  flushSync(() =>
    root.render(
      <>
        <style>{`@page{size:A4 landscape;margin:12mm}body{font:12px Arial;color:#182339}table{border-collapse:collapse;width:100%;font-size:11px}th,td{padding:8px 5px;text-align:right;border-bottom:1px solid #ccd5e0}th:first-child,td:first-child{text-align:left}tr{break-inside:avoid}thead{display:table-header-group}h1{font-size:22px}`}</style>
        <h1>Laporan Target Jahit · {data.period}</h1>
        <p>
          {label} · {data.people.length} penjahit
        </p>
        <h2>
          {number(data.actual)} pcs / {number(data.target)} pcs{' '}
          {data.period === 'Weekly' ? '(target prorata hari kerja)' : ''}
        </h2>
        {data.money && <p>Target: {amountWithCoverage(data.money, 'target')} · Realisasi: {amountWithCoverage(data.money, 'actual')} · Selisih: {amountWithCoverage(data.money, 'gap')}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Penjahit</TableHead>
              {data.period === 'Weekly' &&
                data.points.map((p) => (
                  <TableHead key={p.key}>
                    {p.label}
                    <br />
                    {p.key}
                  </TableHead>
                ))}
              <TableHead>Target</TableHead>
              <TableHead>Realisasi</TableHead>
              <TableHead>Sisa</TableHead>
              <TableHead>Capaian</TableHead>
              {data.money && <><TableHead>Target (Rp)</TableHead><TableHead>Realisasi (Rp)</TableHead><TableHead>Selisih (Rp)</TableHead></>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.people.map((p) => (
              <TableRow key={p.name}>
                <TableCell>{p.name}</TableCell>
                {data.period === 'Weekly' &&
                  p.points.map((d) => (
                    <TableCell key={d.key}>{d.covered ? number(d.actual) : '—'}</TableCell>
                  ))}
                <TableCell>{number(p.target)}</TableCell>
                <TableCell>{number(p.actual)}</TableCell>
                <TableCell>{number(Math.max(p.target - p.actual, 0))}</TableCell>
                <TableCell>{p.target ? `${ratio(p.actual, p.target)}%` : '—'}</TableCell>
                {p.money && <>
                  <TableCell>{amountWithCoverage(p.money, 'target')}</TableCell>
                  <TableCell>{amountWithCoverage(p.money, 'actual')}</TableCell>
                  <TableCell>{amountWithCoverage(p.money, 'gap')}</TableCell>
                </>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </>,
    ),
  );
  win.focus();
  win.print();
  return true;
}
function Wave({ data, pink = false, labeled = false }: { data: DashboardData; pink?: boolean; labeled?: boolean }) {
  const color = pink ? '#ff9fba' : '#3894ef';
  const tick = (key: string) => {
    const [year, month, day] = key.split('-');
    if (data.period === 'Akumulasi') return `${formatMonthYearFromYm(key).slice(0, 3)} ’${year.slice(-2)}`;
    return data.period === 'Weekly' ? `${day}/${month}` : day;
  };
  return (
    <ChartContainer config={{ actual: { label: 'Realisasi', color } }} className="aspect-auto w-full h-full">
      <LineChart data={data.points} margin={labeled ? { top: 23, bottom: 2, left: 22, right: 22 } : { top: 8, bottom: 6, left: 3, right: 3 }}>
        <XAxis hide={!labeled} dataKey="key" interval={0} tickFormatter={tick} tickLine={false} axisLine={false}
          tick={{ fontSize: 10 }} tickMargin={9} height={28} />
        <Tooltip labelFormatter={key => data.points.find(p => p.key === key)?.label ?? key} contentStyle={{ borderRadius: 14 }} />
        <Line type="monotone" name={pink ? 'Target' : 'Realisasi'} dataKey={pink ? 'target' : 'actual'}
          stroke={color} strokeWidth={2.5} dot={labeled ? { r: 3, fill: color, stroke: 'hsl(var(--background))', strokeWidth: 1 } : data.points.length === 1} isAnimationActive={false}>
          {labeled && <LabelList dataKey="actual" position="top" offset={8} fill="currentColor" fontSize={11} fontWeight={600} formatter={(value: number) => number(value)} />}
        </Line>
      </LineChart>
    </ChartContainer>
  );
}

function MonthlyComparison({ current, previous, month }: { current: DashboardData; previous: DashboardData; month: string }) {
  const now = formatMonthYearFromYm(month);
  const before = formatMonthYearFromYm(previousMonth(month));
  const available = previous.people.length > 0;
  const series = comparisonSeries(current.points, available ? previous.points : []);
  return <Card className={panel} aria-label="Perbandingan realisasi bulanan">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-medium">Realisasi jahit per hari · pcs</h3>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs tabular-nums">
        {([[now, current, '#287ce0'], [before, available ? previous : null, '#dc7b27']] as const).map(([title, stats, color]) => {
          return <div key={title}>
            <span className="mr-1.5 inline-block size-2 rounded-full" style={{backgroundColor: color}} />
            {title} · <strong>{stats ? `${number(stats.actual)} pcs` : 'Data tidak tersedia'}</strong>
            {stats?.money && <span className="ml-1.5 text-muted-foreground">{amountWithCoverage(stats.money, 'actual')}</span>}
          </div>;
        })}
      </div>
    </div>
    <ChartContainer className="h-52 w-full aspect-auto" config={{current:{label:now},previous:{label:before}}}>
      <LineChart data={series} margin={{top:8,right:12,bottom:0,left:0}}>
        <CartesianGrid vertical={false} strokeDasharray="3 4" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} minTickGap={9} tickMargin={8} />
        <YAxis allowDecimals={false} width={36} axisLine={false} tickLine={false} />
        <Tooltip labelFormatter={day => `Tanggal ${day}`} contentStyle={{borderRadius:12}} />
        {available && <Line name={before} type="monotone" stroke="#dc7b27" strokeDasharray="5 4" strokeWidth={2} dot={false} dataKey="previous" isAnimationActive={false} />}
        <Line name={now} type="monotone" stroke="#287ce0" strokeWidth={2.5} dot={false} dataKey="current" isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  </Card>;
}

function Timeline({ data }: { data: DashboardData }) {
  const peak = Math.max(1, ...data.points.map((d) => d.actual));
  return (
    <Card className={panel}>
      <h3 className="font-medium mb-4">
        Aktivitas jahit <span className={muted}>· pcs</span>
      </h3>
      <div className="flex overflow-x-auto pb-2">
        {data.points.map((p, i) => (
          <div
            key={p.key}
            className={cn('flex-1 text-center text-[11px] border-l border-dashed border-sky-200 first:border-0',data.period==='Weekly'?'min-w-10':'min-w-[82px]')}
          >
            <span className="text-muted-foreground">{p.label}</span>
            <div className="h-32 flex justify-center items-end">
              <div
                className={cn(
                  'rounded-xl px-1 sm:px-3 pt-1 font-medium text-slate-800',
                  p.actual ? ['bg-blue-100', 'bg-orange-100', 'bg-lime-100', 'bg-purple-100'][i % 4] : 'text-muted-foreground',
                )}
                style={{ height: 24 + (96 * p.actual) / peak }}
              >
                {number(p.actual)}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export interface DashboardSources {
  sewing: Output[];
  costs?: DailyCosts;
  holidays: string[];
  avatars: Map<string, number>;
}
export function TargetDashboard({
  canSeeCost = false,
  rows,
  sources,
  refresh,
  recap,
}: {
  rows: EnrichedTargetRow[];
  canSeeCost?: boolean;
  sources: DashboardSources;
  refresh: () => void;
  /** Rekap bulanan penjahit; hanya diisi untuk Owner/Finance. */
  recap?: Map<string, StaffDebtRow>;
}) {
  const targets = useMemo(() => rows.filter((r) => r.posisi?.trim().toLowerCase() === 'penjahit'), [rows]);
  const names = [...new Set(targets.map((r) => r.nama))].sort();
  const [person, setPerson] = useState('');
  const [period, setPeriod] = useState<Period>('Weekly');
  const [selected, setSelected] = useState('');
  const [blocked, setBlocked] = useState(false);
  const scope = useMemo(
    () => (person ? targets.filter((r) => r.nama === person) : targets),
    [targets, person],
  );
  const options = useMemo(() => periodOptions(scope, period === 'Weekly'), [scope, period]);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  const current = period === 'Weekly' ? weekDates(today)[0] : today.slice(0, 7);
  const chosen =
    options.find((o) => o.value === selected) ?? options.find((o) => o.value <= current) ?? options[0];
  const key = chosen?.value ?? current;
  const data = useMemo(
    () => dashboard(scope, sources.sewing, sources.holidays, period, key, canSeeCost ? sources.costs : undefined),
    [scope, sources, period, key, canSeeCost],
  );
  const previous = useMemo(() => !person && period === 'Monthly'
    ? dashboard(scope, sources.sewing, sources.holidays, 'Monthly', previousMonth(key), canSeeCost ? sources.costs : undefined)
    : null, [person, period, scope, sources, key, canSeeCost]);
  const { target, actual, people, points } = data;
  const score = ratio(actual, target);
  const active = points.filter((p) => p.actual > 0).length;
  const left = Math.max(0, target - actual);
  const achieved = people.filter((p) => p.target > 0 && p.actual >= p.target).length;
  const busy = people.filter((p) => p.actual > 0 && p.actual < p.target).length;
  const status = [
    { name: 'Tercapai', value: achieved, color: '#3dd6a3' },
    { name: 'Berjalan', value: busy, color: '#5599ff' },
    { name: 'Belum mulai', value: people.filter((p) => p.target && !p.actual).length, color: '#ff9476' },
    { name: 'Tanpa target', value: people.filter((p) => !p.target).length, color: '#cbd5e1' },
  ].filter((s) => s.value);
  const label = (period === 'Akumulasi' ? 'Sampai ' : '') + (chosen?.label ?? '');
  const recapRow = person ? recap?.get(person) : undefined;
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="secondary"
        className="rounded-xl flex-1"
        onClick={() => setBlocked(!printReport(data, label))}
      >
        <Printer /> Cetak / PDF
      </Button>
      <Button
        size="sm"
        className="rounded-xl flex-1 bg-[#3478f6] hover:bg-blue-600 text-white"
        onClick={() => download(data, key)}
      >
        <Download /> Unduh CSV
      </Button>
    </div>
  );
  const targetTitle = period === 'Weekly' ? 'Target prorata' : 'Target';
  const metrics = [
    { title: 'Pencapaian', value: target ? score + '%' : '—', pct: score, color: '[&>div]:bg-[#58a5f3]' },
    {
      title: 'Sisa target',
      value: number(left) + ' pcs',
      pct: ratio(left, target),
      color: '[&>div]:bg-[#ffbb45]',
    },
    {
      title: period === 'Akumulasi' ? 'Bulan aktif' : 'Hari aktif',
      value: `${active} / ${points.length}`,
      pct: ratio(active, points.length),
      color: '[&>div]:bg-[#b6ce22]',
    },
  ];
  return (
    <section className="bg-[#f5f5f5] dark:bg-muted/40 rounded-3xl p-3 md:p-5 text-sm space-y-3">
      <div className="flex items-center flex-wrap justify-between gap-2 pb-1">
        <h2 className="text-xl font-medium tracking-tight">
          <MobilePageTitle>{person ? 'Profil Penjahit' : 'Target Jahit Tim'}</MobilePageTitle>
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            aria-label="Lingkup"
            value={person ? 'person' : 'team'}
            onValueChange={(v) => v && setPerson(v === 'team' ? '' : (names[0] ?? ''))}
            className="rounded-full bg-card p-1"
          >
            <ToggleGroupItem size="sm" className={pill} value="team">
              <Users className="size-4 mr-1" />
              Tim
            </ToggleGroupItem>
            <ToggleGroupItem disabled={!names.length} size="sm" className={pill} value="person">
              <UserRound className="size-4 mr-1" />
              Per Penjahit
            </ToggleGroupItem>
          </ToggleGroup>
          <Button
            variant="outline"
            size="icon"
            aria-label="Muat ulang"
            className="rounded-full"
            onClick={refresh}
          >
            <RefreshCw />
          </Button>
          <ActivityLogButton />
        </div>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <ToggleGroup
          type="single"
          value={period}
          aria-label="Periode"
          className="rounded-full bg-card p-1"
          onValueChange={(v) => {
            const next = periods.find((p) => p === v);
            if (next) {
              setPeriod(next);
              setSelected('');
            }
          }}
        >
          {periods.map((p) => (
            <ToggleGroupItem key={p} size="sm" value={p} className={pill}>
              {p}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {person && (
          <div className="w-52">
            <AppSelect
              bare
              value={person}
              options={names.map((value) => ({ value, label: value }))}
              onValueChange={setPerson}
              triggerClassName="h-10 rounded-full border-0 bg-card px-4 text-xs font-medium"
            />
          </div>
        )}
        <ReportDatePicker value={key} label={label} weekly={period === 'Weekly'} options={options} onChange={setSelected} />
        {!person && chosen && <div className="ml-auto">{actions}</div>}
      </div>
      {blocked && <p role="alert">Izinkan jendela cetak di browser.</p>}
      {!chosen ? (
        <p>Tidak ada target penjahit.</p>
      ) : person ? (
        <>
          <div className="grid md:grid-cols-[2fr_3fr] gap-3">
            <Card className={cn(panel, 'relative min-h-64')}>
              <h3 className="relative z-10 text-lg font-medium">{person}</h3>
              <ContactAvatar
                name={person}
                avatar={sources.avatars.get(person)}
                className="absolute top-12 left-1/2 -translate-x-1/2 size-[195px] text-6xl [mask-image:linear-gradient(black_70%,transparent)]"
              />
              <div className="absolute inset-x-4 bottom-4 flex justify-between gap-2 text-xs">
                <span className="rounded-full bg-muted/90 px-3 py-1.5">Penjahit</span>
                <span className="rounded-full bg-muted/90 px-3 py-1.5">{label}</span>
              </div>
            </Card>
            <Card className={cn(panel, 'relative min-h-64')}>
              <h3 className="font-medium text-base flex items-center gap-2">
                <CheckCircle2 className="text-emerald-400 size-5" />
                Realisasi jahit
              </h3>
              <div className="flex gap-6 items-end mt-4">
                <div>
                  <span className={muted}>{targetTitle}</span>
                  <p>{number(target)} pcs</p>
                </div>
                <div>
                  <span className={muted}>Puncak</span>
                  <p>{number(Math.max(...points.map((p) => p.actual)))} pcs</p>
                </div>
                <div className="ml-auto">
                  <span className="text-4xl md:text-5xl font-medium tracking-tight">{number(actual)}</span>{' '}
                  pcs
                </div>
              </div>
              <div key={period + key} aria-label="Tanggal dan jumlah jahitan per periode" className="absolute inset-x-2 bottom-1 h-32 overflow-x-auto overflow-y-hidden">
                <div className="h-full" style={{minWidth: 44 + (points.length - 1) * (period === 'Akumulasi' ? 53 : period === 'Weekly' ? 39 : 22)}}>
                  <Wave data={data} labeled />
                </div>
              </div>
            </Card>
          </div>
          {period === 'Akumulasi' && recapRow && (
            <StaffDebtCard row={{ ...recapRow, throughMonth: key }} showDebt={false} rupiah />
          )}
          <MoneySummary data={data} />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {metrics.map((m) => (
              <Card key={m.title} className={panel}>
                <h3>{m.title}</h3>
                <div className={cn(big, 'my-5')}>{m.value}</div>
                <Progress
                  aria-label={m.title}
                  value={Math.min(100, m.pct)}
                  className={cn('bg-muted h-3 rounded-full [&>div]:rounded-full', m.color)}
                />
              </Card>
            ))}
            <Card className={panel}>
              <h3>Realisasi / target</h3>
              <div className="relative h-24">
                <ChartContainer config={{}} className="w-full h-full aspect-auto">
                  <PieChart>
                    <Pie
                      data={[{ value: Math.min(actual, target) }, { value: left || (!target ? 1 : 0) }]}
                      dataKey="value"
                      cx="50%"
                      cy="87%"
                      startAngle={180}
                      endAngle={0}
                      innerRadius={52}
                      outerRadius={65}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      <Cell fill="#b24ded" />
                      <Cell fill="#ececef" />
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="absolute inset-x-0 bottom-2 text-center text-xs">
                  <b>{number(actual)}</b> / {number(target)}
                </div>
              </div>
            </Card>
          </div>
          <div className="grid gap-3 md:grid-cols-[3fr_2fr]">
            <Timeline data={data} />
            <Card className={panel}>
              <h3 className="font-medium">Laporan {period}</h3>
              <div className="text-center my-4">
                <FileSpreadsheet className="size-14 mx-auto mb-2 text-blue-500 fill-blue-100" />
                <p className="font-medium">{person}</p>
                <span className={muted}>{label}</span>
              </div>
              {actions}
            </Card>
          </div>
        </>
      ) : (
        <>
          {previous && <MonthlyComparison current={data} previous={previous} month={key} />}
          <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Card className={panel}>
              <h3 className="flex items-center gap-2">
                <Target className="size-5 text-blue-500" />
                Pencapaian tim
              </h3>
              <p className={cn(big, 'my-5')}>{target ? `${score}%` : '—'}</p>
              <Progress value={Math.min(score, 100)} className="bg-blue-100 h-3 [&>div]:bg-blue-500" />
              <p className={cn(muted, 'mt-4')}>
                {number(actual)} dari {number(target)} pcs
              </p>
            </Card>
            <Card className={panel}>
              <h3 className="flex items-center gap-2">
                <CalendarDays className="size-5 text-emerald-500" />
                {metrics[2].title}
              </h3>
              <p className={cn(big, 'my-5')}>{metrics[2].value}</p>
              <Progress
                value={metrics[2].pct}
                className="bg-muted h-3 [&>div]:bg-gradient-to-r [&>div]:from-emerald-300 [&>div]:to-lime-300"
              />
              <p className={cn(muted, 'mt-4')}>
                Rata-rata {active ? number(Math.round(actual / active)) + ' pcs' : '—'}
              </p>
            </Card>
            <Card className={panel}>
              <h3 className="flex items-center gap-2">
                <TrendingUp className="size-5 text-orange-400" />
                Sisa target
              </h3>
              <p className={cn(big, 'my-5')}>{number(left)} pcs</p>
              <div className="flex gap-1">
                {['#32ce98', '#a9dd5e', '#ffcf55', '#ff9956', '#ff8498'].map((color, i) => (
                  <div
                    key={color}
                    className="h-3 rounded-full flex-1"
                    style={{ background: color, opacity: i * 20 < ratio(left, target) ? 1 : 0.22 }}
                  />
                ))}
              </div>
              <p className={cn(muted, 'mt-4')}>
                {targetTitle} · {number(target)} pcs
              </p>
            </Card>
            <Card className={panel}>
              <h3>Status penjahit</h3>
              <div className="flex gap-3 items-center mt-4">
                <div className="size-28 relative">
                  <ChartContainer config={{}} className="size-full aspect-square">
                    <PieChart>
                      <Pie
                        data={status}
                        dataKey="value"
                        innerRadius={40}
                        outerRadius={54}
                        paddingAngle={3}
                        cornerRadius={5}
                        isAnimationActive={false}
                      >
                        {status.map((s) => (
                          <Cell key={s.name} fill={s.color} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                  <span className="absolute inset-0 grid place-items-center text-xl font-medium">
                    {ratio(achieved, people.length)}%
                  </span>
                </div>
                <div className="space-y-2 text-xs">
                  {status.map((s) => (
                    <p key={s.name}>
                      <span
                        className="inline-block size-2 rounded-full mr-1"
                        style={{ background: s.color }}
                      />
                      {s.name} · {s.value}
                    </p>
                  ))}
                </div>
              </div>
            </Card>
          </div>
          <MoneySummary data={data} />
          <div className="grid lg:grid-cols-[36%_1fr] gap-3">
            <div className="grid grid-cols-2 gap-3">
              {[true, false].map((pink) => (
                <Card key={String(pink)} className={cn(panel, 'relative min-h-44')}>
                  <h3>{pink ? targetTitle : 'Realisasi'}</h3>
                  <div className="mt-3 text-2xl font-medium">
                    {number(pink ? target : actual)} <small className={muted}>pcs</small>
                  </div>
                  <div className="absolute inset-x-0 bottom-0 h-20">
                    <Wave data={data} pink={pink} />
                  </div>
                </Card>
              ))}
              <Card className={cn(panel, 'col-span-2')}>
                <h3 className="mb-3 font-medium">Performa tim</h3>
                {[
                  ['Target tercapai', achieved],
                  ['Masih berjalan', busy],
                ].map(([name, value]) => (
                  <div key={name} className="flex gap-3 items-center py-3 border-t">
                    <CheckCircle2 className="size-5 text-emerald-400" />
                    {name}
                    <span className="ml-auto text-xs">{value} penjahit</span>
                  </div>
                ))}
              </Card>
            </div>
            <Card className={panel}>
              <h3 className="font-medium mb-4">Pencapaian per Penjahit</h3>
              <Table className="text-xs whitespace-nowrap">
                <TableHeader>
                  <TableRow>
                    {['Nama', targetTitle, 'Realisasi', ...(data.money ? ['Selisih'] : []), 'Pencapaian', 'Status'].map((t) => (
                      <TableHead key={t}>{t}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {people.map((p) => {
                    const done = p.actual >= p.target && p.target > 0;
                    return (
                      <TableRow key={p.name}>
                        <TableCell>
                          <Button variant="ghost" className="px-0 text-xs" onClick={() => setPerson(p.name)}>
                            <ContactAvatar
                              className="size-8"
                              name={p.name}
                              avatar={sources.avatars.get(p.name)}
                            />
                            {p.name}
                            <ChevronRight />
                          </Button>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {number(p.target)}
                          {p.money && <div className={muted}>{amountWithCoverage(p.money, 'target')}</div>}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {number(p.actual)}
                          {p.money && <div className={muted}>{amountWithCoverage(p.money, 'actual')}</div>}
                        </TableCell>
                        {p.money && <TableCell className="tabular-nums" title="Realisasi − Target">
                          {signedDifference(p.actual - p.target)}
                          <div className={muted}>{amountWithCoverage(p.money, 'gap')}</div>
                        </TableCell>}
                        <TableCell>{p.target ? ratio(p.actual, p.target) + '%' : '—'}</TableCell>
                        <TableCell>
                          <span
                            className={cn(
                              'rounded-full py-1 px-3',
                              done ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800',
                            )}
                          >
                            {!p.target
                              ? 'Tanpa target'
                              : done
                                ? 'Tercapai'
                                : p.actual
                                  ? 'Berjalan'
                                  : 'Belum mulai'}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          </div>
          <Timeline data={data} />
        </>
      )}
    </section>
  );
}