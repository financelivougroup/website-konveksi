import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { LoadError } from '@/components/LoadError';
import { DataTable } from '@/components/Table/DataTable';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { notify } from '@/lib/notify';
import { formatNumber } from '@/lib/numberFormat';
import { softBadgeClass } from '@/lib/tableStyles';
import {
  fetchPlanningTargets,
  generateTargetsFromPlanning,
  type GenerateTargetsResult,
  type PlanningTargetRow,
} from '@/services/staffDebt';

/** Tombol dan dialog Generate Target: centang planning approved, lalu qty-nya masuk ke target jahit. */
export function GenerateTargetDialog({ onGenerated }: { onGenerated: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
      <DialogTrigger asChild>
        <Button size="sm"><Sparkles />Generate Target</Button>
      </DialogTrigger>
      {/* Baris tengah menyusut lebih dulu, jadi tabelnya yang bergulir dan kaki dialog selalu terlihat. */}
      <DialogContent aria-describedby={undefined} showCloseButton={!busy}
        className="max-h-[90dvh] w-[calc(100%-2rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 p-4 sm:max-w-6xl">
        <DialogHeader className="text-left"><DialogTitle>Generate Target</DialogTitle></DialogHeader>
        <PlanningPicker busy={busy} setBusy={setBusy} onClose={() => setOpen(false)} onGenerated={onGenerated} />
      </DialogContent>
    </Dialog>
  );
}

/** Isi dialog. Dipasang ulang tiap kali dibuka, jadi daftarnya selalu baru dan belum ada yang tercentang. */
function PlanningPicker({ busy, setBusy, onClose, onGenerated }: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
  onGenerated: () => void;
}) {
  const [rows, setRows] = useState<PlanningTargetRow[] | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const sending = useRef(false);

  const load = useCallback(async () => {
    const { data, error } = await fetchPlanningTargets();
    setLoadError(error);
    setRows(error ? null : data);
    // Centang yang planning-nya sudah tidak ada di daftar ikut dilepas.
    if (!error) setSelected(previous => new Set(data.filter(row => previous.has(row.id)).map(row => row.id)));
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const columns = useMemo(() => planningColumns(rows?.some(row => !row.salary) ?? false), [rows]);

  function toggle(id: number) {
    if (sending.current) return;
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function generate() {
    if (sending.current || selected.size === 0) return;
    sending.current = true;
    setBusy(true);
    try {
      if (announce(await generateTargetsFromPlanning([...selected]))) {
        onClose();
        onGenerated();
      } else {
        await load();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <>
    {loadError ? <LoadError error={loadError} onRetry={() => { setLoadError(null); void load(); }} />
      : !rows ? <TableSkeleton columns={7} rows={8} />
      : <DataTable
        variant="plain"
        fillHeight
        fillTemplate
        columns={columns}
        data={rows as unknown as Record<string, unknown>[]}
        selectedRows={selected}
        onToggleRow={toggle}
        emptyMessage="Belum ada planning approved yang perlu digenerate"
      />}
    <DialogFooter>
      <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>Batal</Button>
      <Button size="sm" disabled={busy || !rows || selected.size === 0} aria-busy={busy} onClick={() => void generate()}>
        {busy ? 'Membuat target…' : `Generate Target (${selected.size})`}
      </Button>
    </DialogFooter>
  </>;
}

/** Kabar hasilnya. Benar kalau ada target yang dibuat atau ditambah. */
function announce(result: GenerateTargetsResult): boolean {
  if (result.error) {
    notify.error(result.error, 'Target gagal dibuat.');
    return false;
  }
  const selesai: string[] = [];
  if (result.merged > 0) selesai.push(`${result.merged} target ditambah qty-nya`);
  if (result.created > 0) selesai.push(`${result.created} target baru dibuat`);
  const dilewati: string[] = [];
  if (result.skippedNotApproved > 0) dilewati.push(`${result.skippedNotApproved} belum approved`);
  if (result.skippedIncomplete > 0) dilewati.push(`${result.skippedIncomplete} data belum lengkap`);

  if (selesai.length > 0) {
    notify.success(`${selesai.join(', ')}.${dilewati.length > 0 ? ` Dilewati: ${dilewati.join(', ')}.` : ''}`);
  } else if (result.missingSalary.length === 0) {
    notify.error(result.skippedNotApproved > 0
      ? `${result.skippedNotApproved} planning belum approved. Ubah statusnya dulu.`
      : 'Tidak ada planning yang bisa digenerate dari pilihan ini.');
  }
  // Ditulis dengan nama dan bulannya, dan ditahan lebih lama: gajinya harus
  // diisi dulu di Expense sebelum mencoba lagi.
  if (result.missingSalary.length > 0) {
    const nama = result.missingSalary.map(item => `${item.nama} (${item.bulan})`).join(', ');
    notify.error(`Gaji belum diinput: ${nama}. Isi di Expense (MANPOWER › SALARY), lalu generate lagi.`, undefined, 15000);
  }
  return selesai.length > 0;
}

const text = (key: keyof PlanningTargetRow) => (row: Record<string, unknown>) =>
  String(row[key] ?? '').trim() || <span className="text-muted-foreground">—</span>;

/** Kolom nama dilebarkan hanya kalau ada badge gaji di dalamnya. */
function planningColumns(salaryMissing: boolean) {
  return [
    {
      key: 'namaPenjahit', label: 'Nama Penjahit', width: salaryMissing ? '272px' : '156px',
      render: (row: Record<string, unknown>) => row.salary ? String(row.namaPenjahit) : (
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 truncate" title={String(row.namaPenjahit)}>{String(row.namaPenjahit)}</span>
          <span className={softBadgeClass('amber')}>Gaji belum diinput</span>
        </span>
      ),
    },
    { key: 'bulanTarget', label: 'Bulan Target', width: '120px', render: (row: Record<string, unknown>) => formatMonthYearFromYm(String(row.bulanTarget)) },
    { key: 'qty', label: 'Qty', width: '66px', align: 'right' as const, render: (row: Record<string, unknown>) => <span className="tabular-nums">{formatNumber(row.qty)}</span> },
    { key: 'product', label: 'Product', width: '170px', render: text('product') },
    { key: 'warna', label: 'Warna', width: '130px', render: text('warna') },
    { key: 'size', label: 'Size', width: '80px', render: text('size') },
    { key: 'productNote', label: 'Kode Produksi Konveksi', width: '240px', render: text('productNote') },
  ];
}
