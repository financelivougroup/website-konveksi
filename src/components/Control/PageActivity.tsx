import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, X } from 'lucide-react';
import { readAudit, type AuditRow } from '@/services/control';
import { AppSelect } from '@/components/AppSelect';
import { ListSkeleton } from '@/components/ListSkeleton';
import type { SelectOption } from '@/components/selectOptions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDate } from '@/lib/dateFormat';
import { isInternalId, readableRef } from '@/lib/pageActivity';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 25;
const WIB = 'Asia/Jakarta';
const EMPTY_ROWS: AuditRow[] = [];

const ACTION_OPTIONS: SelectOption[] = [
  { value: 'CREATE', label: 'Buat' },
  { value: 'UPDATE', label: 'Ubah' },
  { value: 'DELETE', label: 'Hapus' },
  { value: 'APPROVE', label: 'Setujui' },
  { value: 'REJECT', label: 'Tolak' },
  { value: 'SEND_BACK', label: 'Kembalikan' },
  { value: 'CANCEL', label: 'Batalkan' },
  { value: 'CLOSE', label: 'Tutup' },
  { value: 'REOPEN', label: 'Buka kembali' },
];
const ACTION_LABEL: Record<string, string> = Object.fromEntries(
  ACTION_OPTIONS.map(option => [option.value, option.label]),
);
const ACTION_VERB: Record<string, string> = {
  CREATE: 'Membuat',
  UPDATE: 'Mengubah',
  DELETE: 'Menghapus',
  APPROVE: 'Menyetujui',
  REJECT: 'Menolak',
  SEND_BACK: 'Mengembalikan',
  CANCEL: 'Membatalkan',
  CLOSE: 'Menutup',
  REOPEN: 'Membuka kembali',
};

const ENTITY_LABEL: Record<string, string> = {
  profiles: 'Pengguna',
  dashboard_access_roles: 'Peran akses dashboard',
  dashboard_access_members: 'Anggota akses dashboard',
  production_orders: 'Order produksi',
  production_order: 'Order produksi',
  production_order_variations: 'Variasi order produksi',
  work_orders: 'Work order',
  cutting_records: 'Catatan cutting',
  sewing_records: 'Catatan jahit',
  finishing_records: 'Catatan finishing',
  selesai_jahit: 'Selesai jahit',
  production_order_prices: 'Harga order produksi',
  production_order_price_components: 'Komponen harga order',
  register_harga: 'Register harga',
  kpi_price_versions: 'Versi harga KPI',
  planning_produksi: 'Rencana produksi',
  sewing_packages: 'Paket jahit',
  target_jahit: 'Target jahit',
  target_jahit_detail: 'Detail target jahit',
  target_biaya: 'Target biaya',
  cash_month_balances: 'Saldo akhir kas kecil',
  cash_topups: 'Top up kas kecil',
  bank_mutation_imports: 'Import mutasi bank',
  bank_mutation_matches: 'Pasangan rekonsiliasi',
  expense_entries: 'Entri pengeluaran',
  expense_approvals: 'Persetujuan pengeluaran',
  expense_categories: 'Kategori biaya',
  invoices: 'Invoice',
  invoice: 'Invoice',
  invoice_payments: 'Pembayaran invoice',
  payments: 'Pembayaran',
  material_lots: 'Lot material',
  material_counts: 'Hitung material',
  material_movements: 'Mutasi material',
  material_catalog: 'Katalog material',
  receive_deliveries: 'Penerimaan material',
  production_material_receipt_lines: 'Baris penerimaan material',
  delivery_notes: 'Surat jalan',
  delivery_items: 'Item surat jalan',
  delivery_closures: 'Penutupan pengiriman',
  delivery_logistics: 'Logistik pengiriman',
  sampling_requests: 'Permintaan sampling',
  sampling_attempts: 'Percobaan sampling',
  sampling_bom_revisions: 'Revisi BOM sampling',
  sampling_invoices: 'Invoice sampling',
  bulan_status: 'Kunci periode',
  control_requests: 'Permintaan kontrol',
  register_client: 'Klien',
  register_penjahit: 'Penjahit',
  vendors: 'Vendor',
  master_products: 'Master produk',
  pancake_stock_items: 'Stok Pancake',
  pancake_products: 'Produk Pancake',
  complain_penalti: 'Komplain & penalti',
  daftar_libur: 'Daftar libur',
  qr_operator_batch_approvals: 'Persetujuan batch QR operator',
  qr_operator_enrolled_orders: 'Order terdaftar QR operator',
};

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  finance: 'Finance',
  inventory: 'Inventory',
  supervisor: 'Supervisor',
  staff: 'Staff',
  admin: 'Admin',
  system: 'Sistem',
};

const FIELD_LABEL: Record<string, string> = {
  id: 'ID',
  product: 'Produk',
  brand: 'Merek',
  lifecycle_stage: 'Tahap produksi',
  status: 'Status',
  production_date: 'Tanggal produksi',
  preparation_revision: 'Revisi persiapan',
  quantity: 'Jumlah',
  planned_quantity: 'Jumlah rencana',
  color: 'Warna',
  size: 'Ukuran',
  total_per_piece: 'Harga per pcs',
  component_key: 'Komponen',
  amount_per_piece: 'Nominal per pcs',
  label: 'Label',
  total_cutting: 'Total cutting',
  sisa_cutting: 'Sisa cutting',
  execution_date: 'Tanggal eksekusi',
  locked: 'Terkunci',
  qty_selesai: 'Qty selesai',
  tgl_laporan: 'Tanggal laporan',
  qty_finishing: 'Qty finishing',
  tgl_import: 'Tanggal impor',
  total_amount: 'Total tagihan',
  invoice_date: 'Tanggal invoice',
  pcs_linked: 'Pcs tertaut',
  unit_price: 'Harga satuan',
  finance_validation: 'Validasi finance',
  amount: 'Nominal',
  payment_date: 'Tanggal bayar',
  payment_type: 'Jenis pembayaran',
  method: 'Metode',
  received_at: 'Diterima pada',
  stage: 'Tahap',
  reason: 'Alasan',
  kind: 'Jenis',
  on_hand: 'Stok tersedia',
  reserved: 'Dipesan',
  wip: 'WIP',
  waste: 'Sisa',
  consumed: 'Terpakai',
  expected: 'Perkiraan',
  actual: 'Aktual',
  role: 'Peran',
  display_name: 'Nama tampilan',
  name: 'Nama',
  base: 'Dasar',
  rules: 'Aturan',
  revision: 'Revisi',
  order_id: 'ID order',
  work_order_id: 'ID work order',
  product_note: 'Kode produksi',
  work_code: 'Kode work order',
  prod_status: 'Status produksi',
  invoice_status: 'Status invoice',
  role_id: 'Peran',
  entry_date: 'Tanggal entri',
  item_name: 'Nama item',
  shipping_admin: 'Admin pengiriman',
  discount_cashback: 'Diskon/cashback',
  total: 'Total',
  total_payment: 'Total bayar',
  invoice_number: 'Nomor invoice',
  approval_id: 'ID persetujuan',
  carrier: 'Kurir',
  tracking: 'Resi',
  ship_date: 'Tanggal kirim',
  client: 'Klien',
  dispatched_date: 'Tanggal dikirim',
  received_date: 'Tanggal diterima',
  note_id: 'ID surat jalan',
  given_at: 'Dibagikan',
  qty: 'Qty',
  created_at: 'Dibuat pada',
  transaction_type: 'Jenis transaksi',
  expense_id: 'ID pengeluaran',
  production_code: 'Kode produksi',
  unit: 'Satuan',
  material: 'Material',
  owner_name: 'Pemilik',
  category: 'Kategori',
  status_product: 'Status produk',
  design_revision: 'Revisi desain',
  warning_stock: 'Peringatan stok',
  kode_produk: 'Kode produk',
  nama_client: 'Nama klien',
  kode_client: 'Kode klien',
  nama: 'Nama',
  level: 'Level',
  is_active: 'Aktif',
  parent_id: 'ID induk',
  pic_penjahit: 'Nama penjahit',
  posisi: 'Posisi',
  warna: 'Warna',
  bulan_target: 'Bulan target',
  bulanTahun: 'Bulan',
  target_monthly: 'Target bulanan',
  target_daily: 'Target harian',
  benefit_per_pcs: 'Benefit per pcs',
  qty_target: 'Qty target',
  qty_realisasi: 'Qty realisasi',
  harga_jahit: 'Harga jahit',
  harga_obras: 'Harga obras',
  pcs: 'Pcs',
  tanggal: 'Tanggal',
  tingkat: 'Tingkat',
  poin: 'Poin',
  potongan_per_pcs: 'Potongan per pcs',
  active: 'Aktif',
  material_id: 'ID material',
  approved_at: 'Disetujui pada',
  batch_issued_at: 'Batch diterbitkan pada',
  variation_id: 'ID variasi',
  remain_quantity: 'Sisa jumlah',
  gross_price: 'Harga kotor',
  brand_name: 'Nama merek',
  is_published: 'Dipublikasikan',
  deleted_at: 'Dihapus pada',
  custom_id: 'ID kustom',
  hari: 'Hari',
  is_national: 'Libur nasional',
  total_selesai_jahit: 'Total selesai jahit',
  tanggal_laporan: 'Tanggal laporan',
  divisi: 'Divisi',
  bulan: 'Bulan',
  target_per_pcs: 'Target per pcs',
};

const AVATAR_TONES = [
  'bg-[#e9eefc] text-[#385ba0] dark:bg-blue-950/60 dark:text-blue-200',
  'bg-[#f4eafa] text-[#805190] dark:bg-fuchsia-950/60 dark:text-fuchsia-200',
  'bg-[#e1f5ee] text-[#136450] dark:bg-emerald-950/60 dark:text-emerald-200',
];

const TIME_FORMAT = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DATE_KEY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: WIB,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const LONG_DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const DIFF_CLASS = 'max-w-full rounded px-1.5 py-[3px] text-[11px] [overflow-wrap:anywhere]';
const DIFF_BEFORE_CLASS = cn(
  DIFF_CLASS,
  'line-through bg-[#fff0ef] text-[#a63d35] dark:bg-red-950/50 dark:text-red-200',
);
const DIFF_AFTER_CLASS = cn(
  DIFF_CLASS,
  'no-underline bg-[#e7f7ee] text-[#116444] dark:bg-emerald-950/50 dark:text-emerald-200',
);

type DayGroup = { key: string; label: string; rows: AuditRow[] };

type FieldChange = {
  key: string;
  label: string;
  before: unknown;
  after: unknown;
  hasBefore: boolean;
  hasAfter: boolean;
  changed: boolean;
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function humanize(value: string): string {
  const text = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '—';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function entityLabel(entity: string): string {
  return ENTITY_LABEL[entity] ?? humanize(entity);
}

function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? humanize(action);
}

function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? humanize(role);
}

function actionSummary(action: string, entity: string): string {
  const verb = ACTION_VERB[action] ?? actionLabel(action);
  return `${verb} ${entityLabel(entity).toLowerCase()}`;
}

function initials(actor: string): string {
  const words = actor.trim().split(/\s+/).filter(word => /[A-Za-z0-9]/.test(word));
  if (words.length === 0) return '?';
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  return words
    .slice(0, 2)
    .map(word => Array.from(word)[0] ?? '')
    .join('')
    .toUpperCase();
}

function avatarTone(actor: string): string {
  let hash = 0;
  for (let index = 0; index < actor.length; index += 1) {
    hash = (hash * 31 + actor.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function wibParts(date: Date): { year: string; month: string; day: string } {
  const parts = DATE_KEY_FORMAT.formatToParts(date);
  return {
    year: parts.find(part => part.type === 'year')?.value ?? '0000',
    month: parts.find(part => part.type === 'month')?.value ?? '00',
    day: parts.find(part => part.type === 'day')?.value ?? '00',
  };
}

function wibDateKey(date: Date): string {
  const { year, month, day } = wibParts(date);
  return `${year}-${month}-${day}`;
}

function shiftDateKey(key: string, days: number): string {
  const date = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return key;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function wibTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = TIME_FORMAT.formatToParts(date);
  const hour = parts.find(part => part.type === 'hour')?.value ?? '00';
  const minute = parts.find(part => part.type === 'minute')?.value ?? '00';
  return `${hour}.${minute}`;
}

function wibDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const { year, month, day } = wibParts(date);
  return `${day}/${month}/${year} · ${wibTime(iso)} WIB`;
}

function dayLabel(key: string, todayKey: string): string {
  const date = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return 'Tanggal tidak diketahui';
  if (key === todayKey) return `Hari ini · ${SHORT_DATE_FORMAT.format(date)}`;
  if (key === shiftDateKey(todayKey, -1)) return `Kemarin · ${SHORT_DATE_FORMAT.format(date)}`;
  return LONG_DATE_FORMAT.format(date);
}

function groupRows(rows: AuditRow[], todayKey: string): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const row of rows) {
    const date = new Date(row.at);
    const key = Number.isNaN(date.getTime()) ? 'unknown' : wibDateKey(date);
    const label = key === 'unknown' ? 'Tanggal tidak diketahui' : dayLabel(key, todayKey);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, label, rows: [row] });
  }
  return groups;
}

function displayValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? wibDateTime(value) : value;
  }
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value) ?? String(value);
}

function fieldChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): FieldChange[] {
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  return keys.map(key => {
    const hasBefore = Object.prototype.hasOwnProperty.call(before, key);
    const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
    const previous = before[key];
    const next = after[key];
    return {
      key,
      label: FIELD_LABEL[key] ?? humanize(key),
      before: previous,
      after: next,
      hasBefore,
      hasAfter,
      changed: !hasBefore || !hasAfter ? true : JSON.stringify(previous) !== JSON.stringify(next),
    };
  });
}

function DiffValue({ kind, value }: { kind: 'before' | 'after'; value: unknown }) {
  if (kind === 'before') {
    return <del className={DIFF_BEFORE_CLASS}>{displayValue(value)}</del>;
  }
  return <ins className={DIFF_AFTER_CLASS}>{displayValue(value)}</ins>;
}

function ActivityEntry({ row, isLast }: { row: AuditRow; isLast: boolean }) {
  const changes = fieldChanges(row.before ?? {}, row.after ?? {});
  const changed = changes.filter(change => change.changed);
  const primary = changed.find(change => change.key !== 'id' && !isInternalId(change.after ?? change.before)) ?? changed[0];
  const reference = readableRef(row);
  const role = roleLabel(row.role);
  const entity = entityLabel(row.entity);
  const action = actionLabel(row.action);
  const time = wibTime(row.at);
  const dateTime = wibDateTime(row.at);

  return (
    <div className="relative flex gap-[10px] py-3">
      {!isLast && (
        <span
          aria-hidden="true"
          className="absolute -bottom-[14px] left-[14px] top-[40px] w-px bg-border"
        />
      )}
      <span
        aria-hidden="true"
        className={cn(
          'relative z-[1] grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full text-[11px] font-semibold',
          avatarTone(row.actor),
        )}
      >
        {initials(row.actor)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-[9px]">
          <strong className="min-w-0 truncate text-[12px] font-semibold" title={row.actor}>
            {row.actor}
          </strong>
          <time
            className="ml-auto shrink-0 text-[11px] text-muted-foreground"
            dateTime={row.at}
            title={dateTime}
          >
            {time}
          </time>
        </div>
        <p className="my-[5px] break-words text-[12px] leading-[1.45] text-foreground">
          {actionSummary(row.action, row.entity)}
        </p>
        <small className="block break-words text-[11px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          {role} · {entity}
          {reference ? ` · ${reference}` : ''}
        </small>

        <details className="group mt-2 text-[12px]">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-1.5 rounded-sm text-[#465266] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring dark:text-muted-foreground [&::-webkit-details-marker]:hidden">
            {primary ? (
              <>
                <span className="text-[11px] text-muted-foreground">{primary.label}:</span>
                {primary.hasBefore && <DiffValue kind="before" value={primary.before} />}
                {primary.hasBefore && primary.hasAfter && (
                  <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                    →
                  </span>
                )}
                {primary.hasAfter && <DiffValue kind="after" value={primary.after} />}
                {changed.length > 1 && (
                  <span className="text-[11px] text-muted-foreground">
                    +{changed.length - 1} bidang
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] text-muted-foreground">Tidak ada perubahan</span>
            )}
            <ChevronRight
              aria-hidden="true"
              className="ml-auto h-4 w-4 shrink-0 transition-transform group-open:rotate-90"
            />
          </summary>
          <div className="mt-[7px] rounded-md bg-muted/60 p-[10px] text-[12px] leading-[1.7] [overflow-wrap:anywhere]">
            <p className="text-[11px] text-muted-foreground">
              {role} · {action}
            </p>
            <p className="text-[11px] text-muted-foreground">{dateTime}</p>
            {row.ref && (
              <p className="text-[11px] text-muted-foreground">
                Referensi: <span className="text-foreground">{reference || row.ref}</span>
              </p>
            )}
            {changes.length > 0 ? (
              <div className="mt-2 border-t border-border/70 pt-2">
                <p className="text-[11px] font-medium text-muted-foreground">Semua bidang</p>
                <div className="mt-1 space-y-2">
                  {changes.map(change => (
                    <div key={change.key} className="min-w-0">
                      <p className="text-[11px] font-medium text-foreground">{change.label}</p>
                      <div className="flex flex-wrap items-center gap-1">
                        {change.changed ? (
                          <>
                            {change.hasBefore && <DiffValue kind="before" value={change.before} />}
                            {change.hasBefore && change.hasAfter && (
                              <span
                                aria-hidden="true"
                                className="text-[11px] text-muted-foreground"
                              >
                                →
                              </span>
                            )}
                            {change.hasAfter && <DiffValue kind="after" value={change.after} />}
                          </>
                        ) : (
                          <span className="break-words text-foreground [overflow-wrap:anywhere]">
                            {displayValue(change.hasAfter ? change.after : change.before)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">Tidak ada rincian bidang.</p>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}

export function PageActivity({
  title,
  entities,
  onClose,
}: {
  title: string;
  entities: string[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [auditState, setAuditState] = useState<{
    key: string;
    total: number;
    rows: AuditRow[];
    error: string;
  } | null>(null);

  const entityKey = JSON.stringify(entities);
  const requestKey = `${entityKey}|${query}|${action}|${page}|${reloadKey}`;
  const landed = auditState?.key === requestKey ? auditState : null;
  // Saat mencari/menghapus kata kunci, hasil sebelumnya tetap tampil (tanpa
  // teks loading) agar fokus input dan paginasi tidak melompat.
  const display = landed ?? auditState;
  const rows = display?.rows ?? EMPTY_ROWS;
  const total = display?.total ?? 0;
  const loading = landed === null;
  const initialLoading = loading && auditState === null;
  const refreshing = loading && auditState !== null;
  const error = landed?.error ?? '';

  useEffect(() => {
    let cancelled = false;
    const requestedEntities = JSON.parse(entityKey) as string[];
    readAudit({
      from: '',
      to: '',
      query,
      action,
      page,
      size: PAGE_SIZE,
      entities: requestedEntities,
    })
      .then(result => {
        if (cancelled) return;
        setAuditState({ key: requestKey, total: result.total, rows: result.rows, error: '' });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setAuditState({
          key: requestKey,
          total: 0,
          rows: EMPTY_ROWS,
          error: errorMessage(cause) || 'Gagal memuat log aktivitas.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [action, entityKey, page, query, reloadKey, requestKey]);

  const reload = () => setReloadKey(value => value + 1);
  const todayKey = wibDateKey(new Date());
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const orderedRows = [...rows].sort((first, second) => {
    const firstTime = new Date(first.at).getTime();
    const secondTime = new Date(second.at).getTime();
    if (Number.isNaN(firstTime) || Number.isNaN(secondTime)) return 0;
    return secondTime - firstTime;
  });
  const groups = groupRows(orderedRows, todayKey);
  const hasFilter = query.trim() !== '' || action !== '';

  return (
    <aside
      aria-label="Activity Log"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden border-l border-border bg-background text-foreground"
    >
      <div className="flex shrink-0 items-start gap-2 px-[15px] pb-[10px] pt-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold leading-tight">Activity Log</h2>
          <small className="block truncate text-[12px] text-muted-foreground" title={title}>
            {title}
          </small>
        </div>
        <div className="-mr-1 flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            onClick={reload}
            aria-label="Muat ulang log"
            title="Muat ulang"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn('h-[15px] w-[15px]', loading && 'animate-spin')}
            />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            onClick={onClose}
            aria-label="Tutup log"
            title="Tutup (Esc)"
          >
            <X aria-hidden="true" className="h-[17px] w-[17px]" />
          </Button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-[9px] border-b border-border px-4 pb-[14px]">
        <div className="relative min-w-0 flex-1">
          <Input
            id="activity-search"
            type="search"
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="Cari nama, kode…"
            aria-label="Cari aktivitas"
            className="h-8 w-full bg-[#fafbfc] px-2.5 pr-7 text-[12px] shadow-none dark:bg-muted/40"
          />
          {refreshing && (
            <Loader2
              aria-hidden="true"
              data-search-pending="true"
              className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground"
            />
          )}
        </div>
        <div className="w-[118px] shrink-0">
          <AppSelect
            bare
            id="activity-action"
            value={action}
            onValueChange={value => {
              setAction(value);
              setPage(1);
            }}
            options={ACTION_OPTIONS}
            placeholder="Semua aksi"
            triggerClassName="h-8 px-2 text-[12px] shadow-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-[17px] pb-5">
        {initialLoading ? (
          <ListSkeleton rows={5} rowClassName="h-16" className="mt-5 space-y-3" />
        ) : error ? (
          <div
            role="alert"
            className="my-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-[12px] text-destructive"
          >
            <p className="break-words">{error}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2 h-7 px-2 text-[11px]"
              onClick={reload}
            >
              Coba lagi
            </Button>
          </div>
        ) : groups.length === 0 ? (
          <p className="py-6 text-[12px] text-muted-foreground">
            {hasFilter ? 'Tidak ada aktivitas yang cocok.' : 'Belum ada aktivitas tercatat.'}
          </p>
        ) : (
          groups.map(group => (
            <div key={group.key}>
              <h3 className="mb-[6px] mt-5 text-[11px] font-medium text-muted-foreground">
                {group.label}
              </h3>
              {group.rows.map((row, index) => (
                <ActivityEntry
                  key={row.id}
                  row={row}
                  isLast={index === group.rows.length - 1}
                />
              ))}
            </div>
          ))
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title="Terbaru di atas">
          {initialLoading
            ? ''
            : error
              ? 'Log belum dimuat'
              : `${total} aktivitas · Terbaru di atas`}
        </span>
        <span className="shrink-0 tabular-nums">
          {currentPage}/{totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-7 w-7 border-border p-0 shadow-none"
          onClick={() => setPage(value => Math.max(1, value - 1))}
          disabled={loading || Boolean(error) || page <= 1}
          aria-label="Halaman sebelumnya"
          title="Halaman sebelumnya"
        >
          <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-7 w-7 border-border p-0 shadow-none"
          onClick={() => setPage(value => Math.min(totalPages, value + 1))}
          disabled={loading || Boolean(error) || page >= totalPages}
          aria-label="Halaman berikutnya"
          title="Halaman berikutnya"
        >
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
}
