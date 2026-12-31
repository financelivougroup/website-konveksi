import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { LoadError } from '@/components/LoadError';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/contexts/AuthContext';
import { buildPersonAccumTotals, enrichTargetRows, sewingRateTotal, type EnrichedTargetRow } from '@/lib/targetCompute';
import { buildSalaryLookup } from '@/lib/staffSalary';
import { buildStaffRecapIndex } from '@/lib/targetRecap';
import type { StaffDebtRow } from '@/components/TargetJahit/StaffDebtCard';
import { fetchTargetLeaveDays } from '@/services/targetLeave';
import { applyTargetLeave, targetLeaveIndex } from '@/lib/targetLeave';
import { penjahitOnly } from '@/lib/staffSettlement';
import * as expenseSvc from '@/services/expenseEntries';
import {applySettlementMonths,fetchStaffSettlements} from '@/services/staffSettlement';
import type { WorkOrderDesignIdentity } from '@/lib/targetDetailIdentity';
import * as targetJahitSvc from '@/services/targetJahit';
import * as targetJahitDetailSvc from '@/services/targetJahitDetail';
import * as daftarLiburSvc from '@/services/daftarLibur';
import { dailyCosts } from '@/lib/targetDashboard';
import { reportAvatars, reportSewing } from '@/services/targetDashboard';
import { TargetDashboard, type DashboardSources } from './TargetDashboard';
import * as workOrderSvc from '@/services/workOrders';
import * as registerPenjahitSvc from '@/services/registerPenjahit';
import { buildPriceMap } from '@/services/staffDebt';
import { fetchSewingRatesByProductionOrder } from '@/services/productionOrderPrices';
import { friendlyError } from '@/lib/friendlyError';
import type { SewingRecord, WorkOrder } from '@/types/pipeline';

export function TargetJahitReportPage() {
  const { profile } = useAuth();
  // Hanya owner/finance yang melihat angka biaya. Gerbang ditegakkan di jalur
  // render + derivasi (includeCost), bukan sekadar menyembunyikan tombol —
  // mengikuti pola `canSeeDebt` di TargetJahitPage.tsx:153.
  const canSeeCost = profile.role === 'owner' || profile.role === 'finance';

  const [sources,setSources] = useState<DashboardSources>({sewing:[],holidays:[],avatars:new Map()});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [rows, setRows] = useState<EnrichedTargetRow[]>([]);
  // Rekap bulanan (Gaji/Pendapatan/Selisih) hanya dibangun untuk Owner/Finance.
  const [recap, setRecap] = useState<Map<string, StaffDebtRow> | undefined>(undefined);
  const generation = useRef(0);

  // Bentuk try/catch/finally ini disengaja dan mengikuti `LaporanReportPage.tsx`:
  // setState yang berjalan sinkron sebelum `await` di dalam callback async
  // dikeluhkan aturan `react-hooks/set-state-in-effect` bila tidak dibungkus
  // try/catch.
  const load = useCallback(async () => {
    const myGen = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const [t, d, l, s, wo, pm, rates, sal, money, reg, qr, leave] = await Promise.all([
        targetJahitSvc.fetchAll(),
        canSeeCost ? targetJahitDetailSvc.fetchAll() : Promise.resolve({ data: [], error: null }),
        daftarLiburSvc.fetchAll(),
        reportSewing(),
        workOrderSvc.fetchAll(),
        canSeeCost ? buildPriceMap() : Promise.resolve({}),
        canSeeCost ? fetchSewingRatesByProductionOrder() : Promise.resolve({ data: new Map<string, number>(), error: null }),
        canSeeCost ? expenseSvc.fetchSalaries() : Promise.resolve({data:[],error:null}),
        canSeeCost ? fetchStaffSettlements() : Promise.resolve({data:[],error:null}),
        registerPenjahitSvc.fetchAll(),
        reportAvatars(),
        canSeeCost ? fetchTargetLeaveDays() : Promise.resolve({ data: [], error: null }),
      ]);

      if (myGen !== generation.current) return; // refresh lebih baru sudah jalan

      // Semua-atau-tidak-sama-sekali: menampilkan laporan dengan separuh sumber
      // yang gagal berarti angka realisasi bisa tampak 0 padahal sumbernya belum
      // terbaca — itu mislabel, bukan sekadar tampilan kurang lengkap.
      const gagal = [t, d, l, s, wo].find((r) => r.error);
      if (gagal?.error) {
        setError(gagal.error.message);
        setRows([]);
        setRecap(undefined);
        return;
      }

      const sewing: SewingRecord[] = s.data ?? [];
      const workOrders: WorkOrder[] = wo.data ?? [];
      const design = new Map<string, WorkOrderDesignIdentity>(
        workOrders.map((w) => [
          w.id,
          {
            productNote: w.productNote || null,
            product: w.product,
            warna: w.warna || null,
          },
        ] as const),
      );

      if (leave.error) throw leave.error;
      if (canSeeCost && reg.error) throw new Error('Register karyawan gagal dimuat.');
      if (canSeeCost && sal.error) throw new Error('Gaji untuk Target Jahit gagal dimuat.');
      if (canSeeCost && money.error) throw money.error;
      // Nama kanonik per staff_id (register) — lihat TargetJahitPage. Tanpa
      // peta ini gaji "Arif Budiman"/"Selvi Oktapiani" tidak ketemu baris
      // target "Arief Budiman"/"Selvi Oktapiani" walau staff_id-nya benar.
      const canonicalByStaffId = new Map<number, string>(
        (reg.data ?? []).filter((r) => r.picPenjahit?.trim()).map((r) => [Number(r.id), r.picPenjahit] as const),
      );
      // Jembatan tarif per work_order (sewingRateMap di-key production order).
      const rateByWorkOrder = new Map<string, number>(
        workOrders.map((w) => [w.id, rates.data ? sewingRateTotal(rates.data.get(w.sourceOrderId)) : 0] as const),
      );
      const computed = enrichTargetRows(
          t.data ?? [],
          sewing,
          design,
          pm,
          d.data ?? [],
          (l.data ?? []).map((r) => r.tanggal),
          new Date(),
          // Sama dengan Target Jahit: gaji terposting atau pengajuan aktif, bukan penjumlahan keduanya.
          buildSalaryLookup(sal.data ?? [], canonicalByStaffId),
          rateByWorkOrder,
        );
      // Spec: tab Utang Staff hanya Penjahit — settlements difilter di sini
      // juga supaya overlay biaya server tidak menarik bulan milik
      // Leader/Finishing ke baris target se-nama.
      const financialRows = canSeeCost ? applyTargetLeave(
        applySettlementMonths(computed, penjahitOnly(money.data)),
        targetLeaveIndex(leave.data, reg.data ?? [], sal.data ?? [], (l.data ?? []).map(r => r.tanggal)),
      ) : computed;
      if (canSeeCost && financialRows.some(row => !Number.isFinite(row.realisasiCostPosisi))) {
        throw new Error('Biaya realisasi belum lengkap: periksa identitas atau tarif di Target Jahit sebelum memakai laporan biaya.');
      }
      const avatars = new Map<string, number>();
      for (const [id,name] of canonicalByStaffId) {
        const avatar = qr.avatars.get(id);
        if (avatar !== undefined) avatars.set(name,avatar);
      }
      setSources({
        sewing, holidays: (l.data ?? []).map(r => r.tanggal), avatars,
        costs: canSeeCost
          ? dailyCosts(financialRows, sewing, design, pm, d.data ?? [], rateByWorkOrder, penjahitOnly(money.data))
          : undefined,
      });
      if (qr.error || reg.error) setError('Avatar QR tidak dapat dimuat.');
      setRows(financialRows);
      // Rekap per penjahit memakai baris + settlement yang sama dengan Utang Staff.
      // Tidak dihitung sama sekali untuk peran tanpa canSeeCost.
      if (canSeeCost) {
        const people = penjahitOnly(money.data);
        setRecap(buildStaffRecapIndex(financialRows, people, reg.data ?? [], buildPersonAccumTotals(financialRows)));
      } else {
        setRecap(undefined);
      }

      // Kegagalan tarif tidak menjatuhkan laporan; biaya jahit jatuh ke PriceMap
      // dan angkanya hanya kehilangan komponen tarif, bukan seluruh halaman.
      if (rates.error) setError(`Tarif jahit belum dapat dimuat: ${rates.error.message}`);
    } catch (err) {
      if (myGen !== generation.current) return;
      setError(err instanceof Error ? err.message : 'Gagal memuat laporan target jahit.');
      setRows([]);
      setRecap(undefined);
    } finally {
      if (myGen === generation.current) setLoading(false);
    }
  }, [canSeeCost]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasTailors = rows.some(row => row.posisi?.trim().toLowerCase() === 'penjahit');
  return (
    <main className="min-h-0 min-w-0 flex-1 space-y-3 overflow-auto px-3 pb-6 pt-3">
      <PageHeader title="Laporan Target Jahit">
        <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang laporan" title="Muat ulang" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={loading && hasTailors ? 'animate-spin' : undefined} />
        </Button>
      </PageHeader>
      {error && hasTailors && <p role="alert" className="text-[13px] text-destructive">{friendlyError(error)}</p>}
      {/* Laporan lama tetap tampil selama dimuat ulang, jadi penjahit dan periode yang dipilih tidak hilang. */}
      {hasTailors ? (
        <TargetDashboard canSeeCost={canSeeCost} sources={sources} rows={rows} recap={canSeeCost ? recap : undefined} />
      ) : loading ? <ReportSkeleton />
        : error ? <LoadError error={error} onRetry={() => void load()} />
          : <p className="py-10 text-center text-[13px] text-muted-foreground">Belum ada target jahit</p>}
    </main>
  );
}

/** Seukuran susunan kartu laporannya. */
function ReportSkeleton() {
  return (
    <div aria-busy="true" aria-label="Memuat laporan" className="space-y-3">
      <Skeleton className="h-8 w-full max-w-xl rounded-lg" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map(card => <Skeleton key={card} className="h-[188px] rounded-[22px]" />)}
      </div>
      <Skeleton className="h-20 rounded-[22px]" />
      <Skeleton className="h-96 rounded-[22px]" />
    </div>
  );
}