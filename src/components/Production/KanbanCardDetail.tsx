import { useMemo, useState, type ReactNode } from 'react';
import { ProductionDesignImage, type ProductionDesign } from '@/components/Production/ProductionDesignImage';
import { OrderLifecycleResult } from '@/components/Production/OrderLifecycleResult';
import { Image as ImageIcon, ImageOff } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter, LOG_PAGE_SIZES } from '@/components/Table/PageFooter';
import { PillTabs, type PillTabItem } from '@/components/Production/PillTabs';
import { StatusBadge } from '@/components/Production/StatusBadge';
import { DiscussionPanel } from '@/components/Production/DiscussionPanel';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/dateFormat';
import { LOG_PAGE_SIZE, clampPage, paginate } from '@/lib/pagination';
import { EM_DASH, warnaButuhBorder, warnaSwatch } from '@/lib/laporanCompute';
import { softBadgeClass, T_TD, BOM_TABLE_EMBEDDED, PO_LIST_COLUMN_WIDTHS as PO_W } from '@/lib/tableStyles';
import type { KanbanGroup } from '@/lib/kanban';
import type { ProductionLifecycleStage } from '@/lib/productionLifecycle';
import type {
  CuttingRecord,
  FinishingRecord,
  ProductionStatus,
  SewingRecord,
} from '@/types/pipeline';
import {
  buildDayPoints,
  buildStageRows,
  filterStageRows,
  STAGE_META,
  STAGES,
  type StageKey,
} from '@/lib/productionTimeline';

// Identity stays visible across lifecycle stages. All stage-specific content
// lives in the dominant center panel; discussion is explicitly opt-in.
//
// Komponen ini SENGAJA hanya menerima data yang sudah dimuat halaman. Tidak ada
// fetch di sini: ketiga array catatan (cutting/sewing/finishing) sudah
// ada di state Production Monitoring, jadi menambah fetch berarti memuat ulang
// data yang sama dan berisiko menampilkan versi yang berbeda dari tabel di
// belakangnya.
//


type StageFilter = StageKey | 'all';

/** Warna grafik per tahap. Dipilih agar tetap terbedakan pada sumbu yang sama;
 *  cutting sengaja netral (abu) karena ia satu kali jalan, bukan laju harian
 *  seperti tiga tahap lainnya. */
const CHART_CONFIG = {
  cutting: { label: 'Cutting', theme: { light: '#64748B', dark: '#94A3B8' } },
  sewing: { label: 'Sewing', theme: { light: '#2a78d6', dark: '#3987e5' } },
  finishing: { label: 'Finishing', theme: { light: '#10B981', dark: '#34D399' } },
} satisfies ChartConfig;

const STAGE_TABS: PillTabItem<StageFilter>[] = [
  { id: 'all', label: 'All' },
  { id: 'sewing', label: 'Sewing' },
  { id: 'finishing', label: 'Finishing' },
];


function formatAngka(v: number): string {
  return v.toLocaleString('id-ID');
}

interface Props {
  sample?: ProductionDesign;
  /** Nama sample bila beda dengan nama produksinya. */
  sampleName?: string | null;
  group: KanbanGroup;
  lifecycleStage?: ProductionLifecycleStage | 'NEW';
  newContent?: ReactNode;
  costingContent?: ReactNode;
  receiveContent?: ReactNode;
  preparationContent?: ReactNode;
  cuttingContent?: ReactNode;
  deliveryContent?: ReactNode;
  canViewFinance?: boolean;
  discussionContent?: ReactNode;
  lifecycleNavigation?: ReactNode;
  lifecycleActions?: ReactNode;
  cuttingRecords: CuttingRecord[];
  sewingRecords: SewingRecord[];
  finishingRecords: FinishingRecord[];
  /** Panel diskusi bisa ditutup/dibuka; `false` = kembali ke dua panel. */
  showDiscussion?: boolean;
  /** Menutup panel dari tombol X di dalam panelnya. */
  onCloseDiscussion?: () => void;
}

export function KanbanCardDetail({
  group, sample, sampleName,
  lifecycleStage = 'PROGRESS',
  newContent,
  costingContent,
  receiveContent,
  preparationContent,
  cuttingContent,
  deliveryContent,
  canViewFinance = false,
  discussionContent,
  lifecycleNavigation,
  lifecycleActions,
  cuttingRecords,
  sewingRecords,
  finishingRecords,
  showDiscussion = false,
  onCloseDiscussion,
}: Props) {
  // Log filter and page belong to the card they were chosen on. Keeping the
  // card key beside them means another card opened in the same dialog can never
  // inherit a stale stage or page: the displayed value is derived from the key.
  const [selection, setSelection] = useState<{ cardKey: string; stage: StageFilter; page: number; pageSize: number }>({
    cardKey: group.productNote,
    stage: 'all',
    page: 1,
    pageSize: LOG_PAGE_SIZE,
  });
  const stage = selection.cardKey === group.productNote ? selection.stage : 'all';
  const page = selection.cardKey === group.productNote ? selection.page : 1;
  const pageSize = selection.cardKey === group.productNote ? selection.pageSize : LOG_PAGE_SIZE;
  const selectStage = (next: StageFilter) => setSelection({ cardKey: group.productNote, stage: next, page: 1, pageSize });
  const selectPage = (next: number) => setSelection({ cardKey: group.productNote, stage, page: next, pageSize });
  const selectPageSize = (next: number) => setSelection({ cardKey: group.productNote, stage, page: 1, pageSize: next });

  // Semua baris untuk kode produksi ini, digabung dari ketiga sumber.
  const rows = useMemo(
    () =>
      buildStageRows({
        workOrders: group.workOrders,
        cutting: cuttingRecords,
        sewing: sewingRecords,
        finishing: finishingRecords,
      }),
    [group.workOrders, cuttingRecords, sewingRecords, finishingRecords],
  );

  const days = useMemo(() => buildDayPoints(rows), [rows]);
  const filtered = useMemo(() => filterStageRows(rows, stage), [rows, stage]);

  const pageRows = paginate(filtered, page, pageSize);
  const totalQty = filtered.reduce((sum, r) => sum + r.qty, 0);

  // Seri grafik: ketiganya saat "All", hanya satu saat satu tahap dipilih.
  const activeStages = stage === 'all' ? STAGES : [stage];

  const hasRows = rows.length > 0;
  const scopeLabel = stage === 'all' ? 'semua tahap' : STAGE_META[stage].label.toLowerCase();


  // Kolom tabel variasi — persis daftar yang diminta user:
  // Status · Warna · Size · Cutting · Sewing · Finish · Client Terima.
  const variationColumns = useMemo(
    () => [
      {
        key: 'derivedStatus', label: 'Status', width: `${PO_W.derivedStatus}px`, align: 'center' as const,
        render: (row: Record<string, unknown>) => (
          <StatusBadge status={row.derivedStatus as ProductionStatus} />
        ),
      },
      {
        key: 'warna', label: 'Warna', width: `${PO_W.warna}px`,
        render: (row: Record<string, unknown>) => (
          <span className="block truncate" title={String(row.warna ?? '')}>{String(row.warna ?? '') || EM_DASH}</span>
        ),
      },
      {
        key: 'size', label: 'Size', width: `${PO_W.size}px`,
        render: (row: Record<string, unknown>) => (
          <span className="block truncate" title={String(row.size ?? '')}>{String(row.size ?? '') || EM_DASH}</span>
        ),
      },
      {
        key: 'cuttingTotal', label: 'Cutting', width: '90px', align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums">{Number(row.cuttingTotal ?? 0) || EM_DASH}</span>
        ),
      },
      {
        key: 'sewingTotal', label: 'Sewing', width: '90px', align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums">{Number(row.sewingTotal ?? 0) || EM_DASH}</span>
        ),
      },
      {
        key: 'finishingTotal', label: 'Finish', width: '90px', align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums">{Number(row.finishingTotal ?? 0) || EM_DASH}</span>
        ),
      },
      {
        key: 'quantity', label: 'Client Terima', width: '150px', align: 'right' as const,
        render: (row: Record<string, unknown>) => {
          const qty = Number(row.quantity) || 0;
          // 0 = belum diterima dari POS client (lihat catatan di RAW_FIELDS).
          if (qty <= 0) return <span className="text-muted-foreground">{EM_DASH}</span>;
          return <span className="tabular-nums">{qty.toLocaleString('id-ID')}</span>;
        },
      },
    ],
    [],
  );

  // Kolom tabel riwayat panel kanan.
  const historyColumns = useMemo(
    () => [
      {
        key: 'tanggal', label: 'Tanggal', width: `${PO_W.createdAt}px`,
        render: (row: Record<string, unknown>) => (
          <span className="whitespace-nowrap">
            {row.tanggal ? formatDate(String(row.tanggal)) : <span className="text-muted-foreground">{EM_DASH}</span>}
          </span>
        ),
      },
      {
        key: 'stage', label: 'Tahap', width: '100px',
        render: (row: Record<string, unknown>) => {
          const key = row.stage as StageKey;
          return <span className={softBadgeClass(STAGE_META[key].tone)}>{STAGE_META[key].label}</span>;
        },
      },
      {
        key: 'warna', label: 'Warna', width: `${PO_W.warna}px`,
        render: (row: Record<string, unknown>) => {
          const warna = String(row.warna ?? '');
          if (!warna) return <span className="text-muted-foreground">{EM_DASH}</span>;
          return (
            <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap">
              {warnaSwatch(warna) && <span
                className={cn(
                  'inline-block w-3 h-3 rounded-full shrink-0',
                  warnaButuhBorder(warna) && 'ring-1 ring-gray-300',
                )}
                style={{ backgroundColor: warnaSwatch(warna) }}
              />}
              <span className="truncate" title={warna}>{warna}</span>
            </span>
          );
        },
      },
      {
        key: 'size', label: 'Size', width: `${PO_W.size}px`,
        render: (row: Record<string, unknown>) => (
          <span className="block truncate" title={String(row.size ?? '')}>
            {row.size ? String(row.size) : <span className="text-muted-foreground">{EM_DASH}</span>}
          </span>
        ),
      },
      {
        key: 'qty', label: 'Qty', width: '90px', align: 'right' as const,
        render: (row: Record<string, unknown>) => (
          <span className="tabular-nums">
            {(Number(row.qty) || 0).toLocaleString('id-ID')}
          </span>
        ),
      },
      {
        key: 'pic', label: 'PIC', width: '120px',
        render: (row: Record<string, unknown>) => (
          <span className="block truncate" title={String(row.pic ?? '')}>
            {row.pic ? String(row.pic) : <span className="text-muted-foreground">{EM_DASH}</span>}
          </span>
        ),
      },
      {
        key: 'bukti', label: 'Bukti', width: '80px', align: 'center' as const,
        render: (row: Record<string, unknown>) => {
          if (!row.bukti) return <span className="text-muted-foreground">{EM_DASH}</span>;
          const bukti = String(row.bukti);
          return (
            <span title={bukti}>
              <ImageIcon aria-label={bukti} className="w-4 h-4 inline text-slate-500" />
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <div
      data-kanban-layout
      className={cn('grid w-full flex-1 min-h-0 gap-4', showDiscussion
        ? 'grid-cols-[minmax(170px,22fr)_minmax(0,52fr)_minmax(240px,26fr)]'
        : 'grid-cols-[minmax(170px,22fr)_minmax(0,78fr)]')}
    >
      <aside aria-label="Identitas produksi" className="relative min-h-0 min-w-0 overflow-hidden rounded-xl border bg-background">
        {/* Foto mengisi penuh panel; identitas jadi overlay transparan di atas foto. */}
        <div className="absolute inset-0 h-full w-full overflow-hidden rounded-xl border border-border bg-slate-100" data-production-photo>
          <ProductionDesignImage sample={sample} alt={group.product} className="h-full w-full object-cover">
            {group.photoUrl ? (
              <img
                src={group.photoUrl}
                alt={group.product}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center pb-28">
                <ImageOff className="w-8 h-8 text-slate-300" />
              </div>
            )}
          </ProductionDesignImage>
        </div>

        <div className="absolute inset-x-0 bottom-0 space-y-2 rounded-b-xl bg-gradient-to-t from-black/80 via-black/50 to-transparent px-3 pb-3 pt-10">
          <p className="truncate text-[13px] font-semibold leading-tight text-white">{group.product || EM_DASH}
            {group.brand && <span className="font-normal text-white/60"> · {group.brand}</span>}
          </p>
          {sampleName && <p className="!mt-0.5 truncate text-[11px] leading-[14px] text-white/80" title={sampleName}>Sample: {sampleName}</p>}
          <dl className="grid grid-cols-[56px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1">
            <dt className="text-[11px] uppercase tracking-wide text-white/60">Konveksi</dt>
            <dd className="min-w-0 truncate text-[11px] font-medium text-white" title={group.productNote}>{group.productNote}</dd>
            <dt className="text-[11px] uppercase tracking-wide text-white/60">Client</dt>
            <dd className="min-w-0 truncate text-[11px] font-medium text-white" title={group.clientProductionCode ?? undefined}>
              {group.clientProductionCode || EM_DASH}
            </dd>
          </dl>
        </div>
      </aside>

      <section aria-label="Konten lifecycle" className="production-order-tables flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-background">
        <div data-order-toolbar className="flex items-center gap-2 shrink-0 border-b pl-3 pr-12 py-3">
          {lifecycleNavigation}
          <div data-order-actions className="shrink-0">{lifecycleActions}</div>
        </div>
        {lifecycleStage === 'PROGRESS' ? <div className="relative min-h-0 flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {/* Tabel variasi */}
          <div className="flex flex-col gap-2">
            <h3 className="text-[12px] font-bold text-slate-700">Daftar Variasi</h3>
            <div className={BOM_TABLE_EMBEDDED}>
              <DataTable
                variant="plain"
                fillTemplate
                columns={variationColumns}
                data={group.workOrders as unknown as Record<string, unknown>[]}
              />
            </div>
          </div>

          <PillTabs
            items={STAGE_TABS}
            active={stage}
            onChange={selectStage}
            aria-label="Filter tahap produksi"
          />

          {/* Grafik pergerakan harian */}
          <div className="rounded-lg border border-border bg-card p-3">
            <p className="mb-2 text-[12px] font-bold text-slate-700">Pergerakan Harian</p>
            {days.length === 0 ? (
              <p className="py-4 text-center text-[12px] text-muted-foreground">
                Belum ada laporan untuk {scopeLabel}.
              </p>
            ) : (
              <ChartContainer
                config={CHART_CONFIG}
                className="aspect-auto h-[220px] w-full"
                role="img"
                aria-label={`Grafik pergerakan harian produksi — ${scopeLabel}`}
              >
                <AreaChart data={days} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeWidth={1} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    fontSize={11}
                    width={40}
                    tickFormatter={formatAngka}
                  />
                  <ChartTooltip
                    cursor={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                    content={
                      <ChartTooltipContent
                        indicator="line"
                        formatter={(value, name) => (
                          <>
                            <span className="font-semibold tabular-nums text-foreground">
                              {formatAngka(Number(value))}
                            </span>
                            <span className="text-muted-foreground">
                              {' '}
                              pcs · {STAGE_META[name as StageKey]?.label ?? String(name)}
                            </span>
                          </>
                        )}
                      />
                    }
                  />
                  {/* Legend hanya saat >= 2 seri: identitas tidak boleh
                      bergantung warna saja. Satu seri sudah dijelaskan judul
                      panel, jadi kotak legend berswab tunggal hanya mengulang. */}
                  {activeStages.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
                  {/* Area chart (permintaan user): garis tetap tegas 2px dengan
                      isian gradasi yang memudar ke permukaan kartu. `fillOpacity`
                      rendah karena empat area bisa bertumpuk pada mode "All". */}
                  {activeStages.map((key) => (
                    <Area
                      key={key}
                      dataKey={key}
                      name={key}
                      type="monotone"
                      stroke={`var(--color-${key})`}
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill={`var(--color-${key})`}
                      fillOpacity={0.14}
                      // Tanpa fillOpacity sendiri, titik ikut 14% milik area dan hilang saat datanya baru sehari.
                      dot={{ r: days.length === 1 ? 6 : 3, fill: `var(--color-${key})`, fillOpacity: 1, strokeWidth: 2, stroke: 'hsl(var(--card))' }}
                      activeDot={{ r: 6, fillOpacity: 1, strokeWidth: 2, stroke: 'hsl(var(--card))' }}
                    />
                  ))}
                </AreaChart>
              </ChartContainer>
            )}
          </div>

          {/* Tabel riwayat laporan */}
          <div className="flex flex-col gap-2">
            <h3 className="text-[12px] font-bold text-slate-700">Riwayat Laporan</h3>
            {/* `key={stage}` me-remount pagination per tahap, jadi halaman
                kembali ke 1 saat tombol tahap berganti (bukan mendarat di
                halaman yang sudah kosong). */}
            <div key={stage}>
              <div className={cn(BOM_TABLE_EMBEDDED, 'rounded-b-none')}>
                <DataTable
                  variant="plain"
                  fillTemplate
                  columns={historyColumns}
                  data={pageRows as unknown as Record<string, unknown>[]}
                  emptyMessage={
                    <div className="py-4 text-center text-[13px] text-muted-foreground">
                      {hasRows ? `Belum ada catatan ${scopeLabel}.` : 'Belum ada catatan untuk kode ini.'}
                    </div>
                  }
                  footer={
                    <tr className="border-t border-border bg-muted/40">
                      <td className={cn(T_TD, 'text-[12px] font-medium')}>Total Qty</td>
                      {/* Kolom 2-4 (Tahap · Warna · Size) kosong; angka jatuh di
                          kolom 5 (Qty), lalu kolom 6-7 (PIC · Bukti) kosong. */}
                      <td className={T_TD} colSpan={3} />
                      <td className={cn(T_TD, 'text-right font-medium tabular-nums')}>
                        {totalQty.toLocaleString('id-ID')}
                      </td>
                      <td className={T_TD} colSpan={2} />
                    </tr>
                  }
                />
              </div>
              <PageFooter
                total={filtered.length}
                page={clampPage(page, filtered.length, pageSize)}
                pageSize={pageSize}
                loaded={pageRows.length}
                pageSizes={LOG_PAGE_SIZES}
                onPageChange={selectPage}
                onPageSizeChange={selectPageSize}
                className="rounded-b-lg px-3 py-2"
              />
            </div>
          </div>
        </div> : <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {lifecycleStage === 'REQUEST' || lifecycleStage === 'NEW' ? <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">{newContent}</div>
          : lifecycleStage === 'COSTING' ? <div className="relative min-h-0 flex-1 overflow-y-auto p-4">{costingContent}</div>
          : lifecycleStage === 'RECEIVE' ? <div className="relative min-h-0 flex-1 overflow-y-auto p-4">{receiveContent}</div>
          : lifecycleStage === 'PREPARE' ? <div className="relative min-h-0 flex-1 overflow-y-auto p-4">{preparationContent}</div>
          : lifecycleStage === 'CUTTING' ? <div className="relative min-h-0 flex-1 overflow-y-auto p-4">{cuttingContent}</div>
          : lifecycleStage === 'DELIVERY' ? <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-auto p-1">{deliveryContent}</div>
          : <div className="relative min-h-0 flex-1 overflow-y-auto"><OrderLifecycleResult canViewFinance={canViewFinance} key={`${group.productNote}-${group.sourceOrderId ?? group.workOrders[0]?.sourceOrderId ?? 'legacy'}`} group={group} invoiced={group.status === 'INVOICED'} /></div>}
      </div>}
      </section>

      {/* ===== Panel kanan: diskusi kartu =====
          Satu thread per kode produksi (`product_note`), jadi panel ini identik
          untuk kartu berstatus apa pun — Cutting, Sewing, Finishing, maupun
          Invoiced. Penyaringan per tahap ada di dalam panelnya sendiri,
          bukan mengikuti tab tahap panel tengah: tab di tengah menyaring LOG
          produksi, sedangkan diskusi perlu tetap terbaca lintas tahap. */}
      {showDiscussion && (
        <section aria-label="Diskusi produksi" className="min-h-0 min-w-0 overflow-hidden rounded-xl border bg-background">
          {discussionContent ?? <DiscussionPanel productNote={group.productNote} onClose={onCloseDiscussion} />}
        </section>
      )}
    </div>
  );
}