import { Card, CardContent } from '@/components/ui/card';
import type { LogCardMetrics } from '@/lib/logDashboard';
import type { LaporanSummary } from '@/lib/laporanCompute';

// Warna mengikuti domain yang sudah dipakai aplikasi:
// jahit = biru, finishing = emerald, kancing = violet.
const RING = {
  jahit: '#2A78D6',
  kancing: '#7C3AED',
  finishing: '#10B981',
} as const;

interface Props {
  kind: keyof typeof RING;
  summary: LaporanSummary;
  /** Header kolom PIC: Penjahit / Pemasang / Finisher. */
  picLabel: string;
  logMetrics?: LogCardMetrics;
  targetState?: string;
  calendarState?: string;
}

function ProgressRing({ percent, kind }: { percent: number; kind: keyof typeof RING }) {
  const capped = Math.max(0, Math.min(100, percent));
  const r = 18;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - capped / 100);
  return (
    <svg
      viewBox="0 0 44 44"
      role="img"
      aria-label={`Realisasi ${percent.toLocaleString('id-ID', { maximumFractionDigits: 1 })} persen`}
      className="h-20 w-20 shrink-0 -rotate-90"
    >
      <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" strokeOpacity=".12" strokeWidth="4.5" />
      {capped > 0 && (
        <circle
          cx="22" cy="22" r={r} fill="none" stroke={RING[kind]} strokeWidth="4.5" strokeLinecap="round"
          strokeDasharray={circumference} strokeDashoffset={offset}
        />
      )}
      <text
        x="22" y="22" textAnchor="middle" dominantBaseline="central" transform="rotate(90 22 22)"
        className="fill-foreground" fontSize="9.5" fontWeight="650"
      >
        {percent.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%
      </text>
    </svg>
  );
}

/**
 * Kartu ringkas "Realisasi vs Target" di atas panel log (Sewing / Kancing /
 * Finishing): ring persen, angka realisasi / target, dan sisa (atau lebih) pcs.
 * Kartu lain (Total Qty, Produk, Rata-rata/Hari) sengaja tidak ditampilkan.
 */
export function LaporanKpiCards({ kind, summary, logMetrics, targetState }: Props) {
  const n = (value: number) => value.toLocaleString('id-ID', { maximumFractionDigits: 1 });
  const target = logMetrics?.target ?? null;
  const percent = logMetrics?.percent ?? null;
  const remaining = logMetrics?.remaining ?? null;
  const extra = logMetrics?.extra ?? null;
  const actual = summary.totalQty;
  const state = targetState || !logMetrics || target === null ? (targetState ?? 'Target belum tersedia') : null;
  const gapLabel = extra !== null && extra > 0 ? `lebih ${n(extra)} pcs` : `sisa ${n(remaining ?? 0)} pcs`;

  return (
    <Card className="w-full sm:w-fit shrink-0 max-w-full shadow-xs">
      <CardContent className="flex items-center gap-3 px-3 py-2">
        <ProgressRing percent={percent ?? 0} kind={kind} />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="whitespace-nowrap text-[17px] font-semibold leading-tight tabular-nums text-neutral-950 dark:text-foreground">
            {n(actual)} <span className="font-normal text-muted-foreground">/ {n(target ?? 0)} pcs</span>
          </span>
          <span className="whitespace-nowrap text-[11px] leading-4 text-muted-foreground">
            {state ?? `Realisasi vs Target · ${gapLabel}`}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}