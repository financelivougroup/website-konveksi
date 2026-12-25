import { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { PillTabs } from '@/components/Production/PillTabs';
import { PackageDay } from '@/components/SewingRecommendation/PackageDay';
import { StockCell } from '@/components/SewingRecommendation/VariantCells';
import { VariantList, type VariantColumn } from '@/components/SewingRecommendation/VariantList';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSewingRecommendation } from '@/hooks/useSewingRecommendation';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { formatDate } from '@/lib/dateFormat';
import { heldReason, packageDays, searchVariants, sewingLogIsBehind, type HeldVariant, type QueuedVariant } from '@/lib/sewingRecommendation';
import { softBadgeClass } from '@/lib/tableStyles';
import { cn } from '@/lib/utils';

type TabId = 'packages' | 'queue' | 'held';
type Ranked = QueuedVariant & { rank: number };

const amount = (row: Pick<QueuedVariant, 'qty' | 'last'>) => (row.last ? `${row.qty} (last)` : String(row.qty));
const reasonBadge = (row: HeldVariant) => {
  const { label, tone } = heldReason(row);
  return <span className={softBadgeClass(tone)}>{label}</span>;
};

const QUEUE_COLUMNS: VariantColumn<Ranked>[] = [
  { key: 'rank', label: 'Urutan', width: '84px', cell: row => row.rank },
  { key: 'batch', label: 'Batch', width: '140px', cell: row => row.batch },
  { key: 'product', label: 'Desain', width: '190px', cell: row => row.product },
  { key: 'color', label: 'Variasi', width: '190px', cell: row => row.color },
  { key: 'size', label: 'Size', width: '96px', cell: row => row.size },
  { key: 'stock', label: 'Stok', width: '130px', cell: row => <StockCell item={row} /> },
  { key: 'available', label: 'Sisa Cutting', width: '120px', align: 'right', cell: row => row.available },
  { key: 'qty', label: 'Jumlah', width: '110px', align: 'right', cell: amount },
];
const HELD_COLUMNS: VariantColumn<HeldVariant>[] = [
  { key: 'reason', label: 'Alasan', width: '210px', cell: reasonBadge },
  { key: 'batch', label: 'Batch', width: '130px', cell: row => row.batch },
  { key: 'product', label: 'Desain', width: '160px', cell: row => row.product },
  { key: 'color', label: 'Variasi', width: '160px', cell: row => row.color },
  { key: 'size', label: 'Size', width: '84px', cell: row => row.size },
  { key: 'stock', label: 'Stok', width: '120px', cell: row => <StockCell item={row} /> },
  { key: 'cut', label: 'Cutting', width: '92px', align: 'right', cell: row => row.cut },
  { key: 'sewn', label: 'Jahit', width: '84px', align: 'right', cell: row => row.sewn },
  { key: 'finished', label: 'Finishing', width: '98px', align: 'right', cell: row => row.finished },
  { key: 'stocked', label: 'Masuk Stok', width: '112px', align: 'right', cell: row => row.stocked },
];

export function RekomendasiJahitPage({ access = 'full' }: { access?: AccessLevel }) {
  const isMobile = useIsMobile();
  const { data, error, loading, pending, load, give } = useSewingRecommendation();
  const [tab, setTab] = useState<TabId>('packages');
  const [search, setSearch] = useState('');
  const days = useMemo(() => (data ? packageDays(data) : []), [data]);
  const queue = useMemo(() => searchVariants((data?.queue ?? []).map((row, index) => ({ ...row, rank: index + 1 })), search), [data, search]);
  const held = useMemo(() => searchVariants(data?.held ?? [], search), [data, search]);
  const label = (text: string, total?: number) => (total === undefined ? text : `${text} (${total})`);
  const emptyMessage = search.trim() ? `Tidak ada yang cocok dengan “${search.trim()}”` : tab === 'queue' ? 'Antrean kosong' : 'Tidak ada yang ditahan';

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden px-3 pt-3">
      <PageHeader
        title="Rekomendasi Jahit"
        filters={data && sewingLogIsBehind(data) && <span className={softBadgeClass('amber')}>Catatan jahit s.d. {formatDate(data.sewnUntil)}</span>}
      >
        <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang rekomendasi" title="Muat ulang" disabled={loading} onClick={() => void load(true)}>
          <RefreshCw className={cn(loading && data && 'animate-spin')} />
        </Button>
      </PageHeader>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <PillTabs
          aria-label="Rekomendasi Jahit"
          active={tab}
          onChange={(next) => { setTab(next); setSearch(''); }}
          items={[
            { id: 'packages', label: label('Paket Jahit', data?.packages.filter(item => item.day === data.today).length) },
            { id: 'queue', label: label('Antrean', data?.queue.length) },
            { id: 'held', label: label('Ditahan', data?.held.length) },
          ]}
        />
        {tab !== 'packages' && data && (
          <div className="relative w-full md:max-w-xs">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label="Cari varian" placeholder="Cari desain, variasi, atau batch" className="h-8 pl-8 text-[12px]" />
          </div>
        )}
      </div>
      {!data ? (error ? <LoadError error={error} onRetry={() => void load()} /> : <TableSkeleton columns={8} />)
        : tab === 'packages' ? (
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pb-4">
            {days.map(({ day, items }) => (
              <PackageDay key={day} day={day} items={items} isToday={day === data.today} isMobile={isMobile} canGive={access === 'edit' || access === 'full'} pending={pending} onGive={give} />
            ))}
          </div>
        ) : tab === 'queue' ? (
          <VariantList
            key="queue" rows={queue} columns={QUEUE_COLUMNS} isMobile={isMobile} emptyMessage={emptyMessage}
            lead={row => <span className="w-6 shrink-0 text-center text-[12px] leading-5 tabular-nums text-muted-foreground">{row.rank}</span>}
            aside={row => <p className="shrink-0 text-right text-[14px] font-semibold leading-5 tabular-nums">{row.qty} pcs{row.last && ' (last)'}<span className="block text-[12px] font-normal text-muted-foreground">Sisa {row.available}</span></p>}
          />
        ) : (
          <VariantList
            key="held" rows={held} columns={HELD_COLUMNS} isMobile={isMobile} emptyMessage={emptyMessage} aside={reasonBadge}
            detail={row => <p className="text-[12px] leading-5 tabular-nums text-muted-foreground">Cutting {row.cut} · Jahit {row.sewn} · Finishing {row.finished} · Masuk stok {row.stocked}</p>}
          />
        )}
    </main>
  );
}

export default RekomendasiJahitPage;
