import { useMemo } from 'react';
import { Area, AreaChart, LabelList, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/lib/dateFormat';
import type { LaporanRow } from '@/lib/laporanCompute';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { dailyTrend, trendHighlights } from '@/lib/logTrend';

// Warna mengikuti domain: jahit = biru, finishing = emerald.
const COLOR = {
  jahit: '#2A78D6',
  finishing: '#10B981',
} as const;

interface LabelProps {
  x?: number | string;
  y?: number | string;
  value?: number | string;
  index?: number;
}
interface DotProps {
  cx?: number;
  cy?: number;
  index?: number;
}

/**
 * Tren output harian untuk panel log (Sewing / Finishing), dari baris yang
 * sedang tampil. Angka hanya ditulis di hari tertinggi dan hari terakhir;
 * hari lainnya terbaca lewat tooltip, supaya angkanya tidak menimpa garis.
 */
export function LogTrendChart({ rows, kind }: { rows: LaporanRow[]; kind: keyof typeof COLOR }) {
  const data = useMemo(() => dailyTrend(rows), [rows]);
  if (data.length === 0) return null;

  const { peak, last, yearly } = trendHighlights(data);
  const tick = (value: string) => {
    const [year, month, day] = value.split('-');
    return yearly ? `${formatMonthYearFromYm(value.slice(0, 7)).slice(0, 3)} ’${year.slice(-2)}` : `${day}/${month}`;
  };

  // Angka tertinggi di atas titiknya (tidak ada garis yang lebih tinggi), angka
  // terakhir di kanan ujung garis pada ruang kosong yang memang disediakan.
  const renderValue = ({ x, y, value, index }: LabelProps) => {
    if (x === undefined || y === undefined || (index !== peak && index !== last)) return null;
    const atEnd = index === last;
    return (
      <text
        x={Number(x) + (atEnd ? 7 : 0)} y={Number(y) + (atEnd ? 4 : -7)}
        textAnchor={atEnd ? 'start' : 'middle'} fontSize={11} fontWeight={600} fill="currentColor"
      >
        {Number(value).toLocaleString('id-ID')}
      </text>
    );
  };
  const renderDot = ({ cx, cy, index }: DotProps) => (
    <circle key={index} cx={cx} cy={cy} r={index === peak || index === last ? 3 : 0} fill={COLOR[kind]} />
  );

  return (
    <Card className="min-w-[220px] flex-1 shadow-xs">
      <CardContent className="flex flex-col gap-1 px-3 py-2">
        <span className="text-[11px] font-medium leading-4 text-muted-foreground">Tren Output Harian</span>
        <div
          className="h-[60px] w-full" role="img"
          aria-label={`Tren output harian. Tertinggi ${data[peak].qty.toLocaleString('id-ID')} pcs pada ${formatDate(data[peak].tanggal)}, terakhir ${data[last].qty.toLocaleString('id-ID')} pcs pada ${formatDate(data[last].tanggal)}.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 17, right: 34, bottom: 0, left: 14 }}>
              <defs>
                <linearGradient id={`log-trend-${kind}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={COLOR[kind]} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={COLOR[kind]} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="tanggal" tickFormatter={tick} tickLine={false} axisLine={false} height={18} tickSize={0}
                tick={{ fontSize: 11, fill: '#64748b' }} tickMargin={5} interval="preserveStartEnd" minTickGap={24}
              />
              <Tooltip
                labelFormatter={(label) => formatDate(String(label))}
                formatter={(value) => [`${Number(value).toLocaleString('id-ID')} pcs`, 'Qty']}
              />
              <Area
                type="monotone" dataKey="qty" stroke={COLOR[kind]} strokeWidth={1.8}
                fill={`url(#log-trend-${kind})`} dot={renderDot} activeDot={{ r: 3 }} isAnimationActive={false}
              >
                <LabelList dataKey="qty" content={renderValue} />
              </Area>
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
