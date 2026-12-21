import { useMemo } from 'react';
import { Area, AreaChart, LabelList, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/lib/dateFormat';
import type { LaporanRow } from '@/lib/laporanCompute';

// Warna mengikuti domain: jahit = biru, kancing = violet, finishing = emerald.
const COLOR = {
  jahit: '#2A78D6',
  kancing: '#7C3AED',
  finishing: '#10B981',
} as const;

function shortDate(value: string) {
  const [, month, day] = value.split('-');
  return day && month ? `${day}/${month}` : value;
}

interface LabelProps {
  x?: number | string;
  y?: number | string;
  value?: number | string;
  index?: number;
}

/**
 * Line/area chart tren output harian untuk panel log (Sewing / Kancing /
 * Finishing). Datanya diambil dari baris tabel yang sedang tampil (setelah
 * filter kode + slicer): jumlah Qty per tanggal, urut naik. Tiap titik diberi
 * tanggal di sumbu bawah dan angka qty di atas titik; area tetap gradasi.
 */
export function LogTrendChart({ rows, kind }: { rows: LaporanRow[]; kind: keyof typeof COLOR }) {
  const data = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const row of rows) {
      if (!row.tanggal) continue;
      byDate.set(row.tanggal, (byDate.get(row.tanggal) ?? 0) + (Number(row.qty) || 0));
    }
    return [...byDate.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([tanggal, qty]) => ({ tanggal, qty }));
  }, [rows]);

  if (data.length === 0) return null;

  // Label angka di atas titik: semua titik bila sedikit, tiap N titik bila padat
  // supaya tidak saling tumpang tindih.
  const step = Math.max(1, Math.ceil(data.length / 10));
  const renderValue = (props: LabelProps) => {
    const { x, y, value, index } = props;
    if (x === undefined || y === undefined || index === undefined) return null;
    if (index % step !== 0 && index !== data.length - 1) return null;
    return (
      <text x={Number(x)} y={Number(y) - 4} textAnchor="middle" fontSize={9} fill="#64748b">
        {Number(value).toLocaleString('id-ID')}
      </text>
    );
  };

  return (
    <Card className="min-w-[220px] flex-1 shadow-xs">
      <CardContent className="flex flex-col gap-1 px-3 py-2">
        <span className="text-[11px] font-medium leading-4 text-muted-foreground">Tren Output Harian</span>
        <div className="h-[60px] w-full" role="img" aria-label="Grafik tren output harian">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 14, right: 8, bottom: 0, left: 8 }}>
              <defs>
                <linearGradient id={`log-trend-${kind}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={COLOR[kind]} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={COLOR[kind]} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="tanggal" tickFormatter={shortDate} tickLine={false} axisLine={false}
                tick={{ fontSize: 9, fill: '#94a3b8' }} tickMargin={3} interval="preserveStartEnd" minTickGap={8}
              />
              <Tooltip
                labelFormatter={(label) => formatDate(String(label))}
                formatter={(value) => [`${Number(value).toLocaleString('id-ID')} pcs`, 'Qty']}
              />
              <Area
                type="monotone" dataKey="qty" stroke={COLOR[kind]} strokeWidth={1.8}
                fill={`url(#log-trend-${kind})`} dot={data.length <= 2 ? { r: 2.5, strokeWidth: 0, fill: COLOR[kind] } : false}
                activeDot={{ r: 3 }} isAnimationActive={false}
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
