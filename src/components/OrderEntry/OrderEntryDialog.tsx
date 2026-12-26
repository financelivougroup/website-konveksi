import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  Check,
  CloudDownload,
  Loader2,
  LockKeyhole,
  Plus,
  Save,
  Shirt,
  Trash2,
  X,
} from 'lucide-react';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';

import { ListSkeleton } from '@/components/ListSkeleton';
import { ClientCombobox } from '@/components/OrderEntry/ClientCombobox';
import { OrderProductGallery } from '@/components/OrderEntry/OrderProductGallery';
import { productIdFromClientCode, requiresPdff, type PdffOrder } from '@/lib/clientProductionCodes';
import { isSameDesign, sampleForPdff, sampleMismatch, sharedDesignCode, type DesignLink } from '@/lib/designLinks';
import { designCode } from '@/lib/samplingDesign';
import * as registerClientSvc from '@/services/registerClient';
import * as clientProductsSvc from '@/services/clientProducts';
import * as materialCatalogSvc from '@/services/materialCatalog';
import { ClientProductionCodePicker } from '@/components/OrderEntry/ClientProductionCodePicker';
import { orderEntryProducts, orderProductId, withPdffName, type OrderEntryProduct } from '@/lib/orderEntryProducts';
import { isSamplingMediaPath, isSamplingRequestMediaPath } from '@/lib/r2';
import { resolveSamplingMediaUrl } from '@/services/samplingMedia';
import { samplingRequestMediaUrl } from '@/services/samplingRequestMedia';
import { SamplingMediaField } from '@/components/Sampling/SamplingMediaField';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import * as samplingSvc from '@/services/sampling';
import * as designLinkSvc from '@/services/designLinks';
import type { SamplingRequest, SamplingProductionSelection, SamplingBomLine } from '@/types/sampling';
import { cn } from '@/lib/utils';
import { EDIT_ANY_STAGE } from '@/lib/stageEditing';
import { materialRequirement, totalMaterialPlan, productionSizes, sizedRequirement } from '@/lib/materialRequirement';
import { T_CODE, BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent } from '@/components/ui/card';
import {
  emptyOrderEntryValues,
  hasDuplicateVariations,
  orderEntryErrorMessage,
  orderEntryValuesFromDetail,
  sampleOrderVariationIssue,
  variationCombinationKey,
} from '@/lib/orderEntry';
import { buildVariationId } from '@/lib/workOrderIdentity';
import { productPhotoUrl } from '@/services/productPhotos';
import * as productionOrderSvc from '@/services/productionOrders';
import type { MaterialProvidedBy, MaterialSourcingRow, MaterialSourcingSaveRow } from '@/services/productionOrders';
import type {
  OrderEntryDetail,
  OrderEntrySaveInput,
  ProductionOrderVariation,
} from '@/types/pipeline';

/**
 * Variasi = identitas saja (warna + size).
 *
 * `quantity` sengaja TIDAK ada di sini. Permintaan user (verbatim): "pada saat
 * Create New Order di Order Entry, kOlOm quantity harusnya dihapus aja" —
 * karena qty itu kuantitas yang diupload client ke POS-nya, bukan angka yang
 * diketik konveksi. Variasi baru lahir dengan qty 0 di database sampai
 * sinkronisasi Pancake POS mengisinya.
 */
const variationSchema = z.object({
  id: z.string().optional(),
  color: z.string().trim(),
  size: z.string().trim(),
  plannedQuantity: z.number().int('Qty rencana harus bilangan bulat').positive('Qty rencana harus positif').max(Number.MAX_SAFE_INTEGER).nullish(),
});

const orderSchema = z.object({
  // Boleh kosong: nomor order baru diterbitkan server saat disimpan, di form hanya pratinjau.
  productionCode: z.string().trim(),
  clientProductionCode: z.string(),
  productId: z.string().trim(),
  product: z.string().trim().min(1, 'Product wajib diisi'),
  brand: z.string().trim().min(1, 'Client wajib diisi'),
  variations: z.array(variationSchema),
}).superRefine((value, context) => {
  if (requiresPdff(value.brand)) {
    if (!value.clientProductionCode.trim()) context.addIssue({ code: 'custom', path: ['clientProductionCode'], message: 'Kode produksi client wajib diisi' });
    if (!value.productId) context.addIssue({ code: 'custom', path: ['productId'], message: 'Product ID wajib diisi' });
  }
  if (hasDuplicateVariations(value.variations.filter(v => v.color && v.size))) {
    context.addIssue({
      code: 'custom',
      path: ['variations'],
      message: 'Kombinasi warna dan size tidak boleh duplikat',
    });
  }
});

type OrderFormValues = z.infer<typeof orderSchema>;
export type OrderDialogMode = 'create' | 'view' | 'edit';

export interface OrderPresentationSnapshot {
  product: string;
  brand: string;
  productionCode: string;
  clientProductionCode: string;
  displayedPhotoUrl: string | null;
  sample?: { clientId: string; sampleCode: string };
}

interface OrderEntryDialogProps {
  open: boolean;
  mode: OrderDialogMode;
  orderId?: string | null;
  actor: string;
  onOpenChange: (open: boolean) => void;
  /** `photoWarning` terisi bila order tersimpan tetapi unggah fotonya gagal. */
  onSaved: (detail: OrderEntryDetail, photoWarning: string | null) => void;
  onPersisted?: (detail: OrderEntryDetail) => void;
  onPresentationChange?: (snapshot: OrderPresentationSnapshot) => void;
  onBusyChange?: (busy: boolean) => void;
  /** Legacy caller compatibility only; saving Request never starts production. */
  onStartProduction?: (detail: OrderEntryDetail) => Promise<void>;
  /** Reuse the exact guarded form inside the Kanban lifecycle, without a second overlay. */
  embedded?: boolean;
}

/**
 * Salinan objek tanpa satu kunci.
 *
 * Menghindari pola `const { [k]: _unused, ...rest }` yang memicu
 * `no-unused-vars` pada banyak konfigurasi ESLint.
 */
function withoutKey<T>(source: Record<string, T>, key: string): Record<string, T> {
  if (!(key in source)) return source;
  const next = { ...source };
  delete next[key];
  return next;
}

/**
 * Baris draft tabel material per potong (step Request).
 *
 * Satu baris = satu material BOM dan penyedianya. Harga tersimpan dipertahankan.
 * Angka disimpan sebagai teks karena input yang belum valid tidak boleh
 * dipaksa jadi 0; konversi dan penolakan terjadi saat baris dikirim.
 */
interface SourcingDraftRow {
  key: string;
  materialId: string;
  category: string;
  unit: string;
  qtyPerPiece: string;
  sizeRates?: { size: string; qtyPerPiece: string }[];
  shippedQty: string;
  shippedUnit: string;
  /** Empty until the Request user explicitly chooses a supplier. */
  providedBy: MaterialProvidedBy | '';
  unitPrice: string;
  /** Baris tambahan buatan user: materialId boleh diketik. */
  manual: boolean;
}

let sourcingRowSequence = 0;

/** Baris baru tidak punya penyedia/rate bawaan: user harus mengisinya. */
function newSourcingRow(seed: Partial<Omit<SourcingDraftRow, 'key'>> = {}): SourcingDraftRow {
  sourcingRowSequence += 1;
  return {
    key: `sourcing-row-${sourcingRowSequence}`,
    materialId: '',
    category: '',
    unit: '',
    qtyPerPiece: '',
    shippedQty: '',
    shippedUnit: '',
    providedBy: '',
    unitPrice: '',
    manual: true,
    ...seed,
  };
}

function positiveRate(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(value) : '';
}

/** Baris dari BOM sample: isi Qty/pcs yang valid, abaikan data legacy yang kosong. */
/** Harga katalog dipakai hanya untuk material Konveksi yang belum punya harga sendiri. */
function catalogPriceText(prices: ReadonlyMap<string, number | null>, materialId: string): string {
  const price = prices.get(materialId.trim().toLowerCase());
  return price == null ? '' : String(price);
}

/** Register Material weighted average (by material name) wins over the raw catalog price. */
function mergeCatalogPrices(
  catalogRows: ReadonlyArray<{ materialId: string; unitPrice: number | null }>,
  registerRows: ReadonlyArray<{ name: string; avgPrice: number }>,
): Map<string, number | null> {
  const prices = new Map<string, number | null>();
  for (const row of catalogRows) prices.set(row.materialId.trim().toLowerCase(), row.unitPrice);
  for (const row of registerRows) prices.set(row.name.trim().toLowerCase(), row.avgPrice);
  return prices;
}

function applyCatalogPrices(rows: readonly SourcingDraftRow[], prices: ReadonlyMap<string, number | null>): SourcingDraftRow[] {
  if (prices.size === 0) return [...rows];
  let changed = false;
  const next = rows.map(row => {
    if (row.providedBy !== 'KONVEKSI' || row.unitPrice) return row;
    const price = catalogPriceText(prices, row.materialId);
    if (!price) return row;
    changed = true;
    return { ...row, unitPrice: price };
  });
  return changed ? next : [...rows];
}

function sourcingRowsFromBom(lines: readonly SamplingBomLine[]): SourcingDraftRow[] {
  return lines.map(line => {
    const rates = (line.sizeRates ?? [])
      .map(rate => ({ size: rate.size.trim().toUpperCase(), qtyPerPiece: positiveRate(rate.qtyPerPiece) }))
      .filter(rate => rate.size && rate.qtyPerPiece);
    return newSourcingRow({
      materialId: line.materialId,
      category: line.category ?? '',
      unit: line.unit,
      qtyPerPiece: positiveRate(line.quantity) || rates[0]?.qtyPerPiece || '',
      ...(rates.length ? { sizeRates: rates } : {}),
      manual: false,
    });
  });
}

/**
 * Gabungkan BOM ke baris yang sudah ada tanpa menimpa input/override user.
 * Baris manual di luar BOM tetap dipertahankan.
 */
function mergeSourcingRowsWithBom(existing: readonly SourcingDraftRow[], lines: readonly SamplingBomLine[]): SourcingDraftRow[] {
  const bomRows = sourcingRowsFromBom(lines);
  const byMaterial = new Map(existing.map(row => [row.materialId.trim().toLowerCase(), row]));
  const used = new Set<string>();
  const merged = bomRows.map(bomRow => {
    const key = bomRow.materialId.trim().toLowerCase();
    const current = byMaterial.get(key);
    if (!current) return bomRow;
    used.add(key);
    return {
      ...current,
      qtyPerPiece: current.qtyPerPiece || bomRow.qtyPerPiece,
      sizeRates: current.sizeRates ?? bomRow.sizeRates,
    };
  });
  const extras = existing.filter(row => {
    const key = row.materialId.trim().toLowerCase();
    return key && !used.has(key) && !bomRows.some(bomRow => bomRow.materialId.trim().toLowerCase() === key);
  });
  return [...merged, ...extras];
}

/** Sourcing rows as saved by the server; received qty lives in the Receive step. */
function sourcingRowsFromServer(rows: readonly MaterialSourcingRow[]): SourcingDraftRow[] {
  return rows.map((row) => newSourcingRow({
    materialId: row.materialId,
    category: row.category,
    unit: row.unit,
    qtyPerPiece: row.qtyPerPiece == null ? '' : String(row.qtyPerPiece),
    sizeRates: row.sizeRates?.map(rate => ({ size: rate.size.trim().toUpperCase(), qtyPerPiece: String(rate.qtyPerPiece) })),
    shippedQty: row.providedBy === 'KONVEKSI' || row.shippedQty == null ? '' : String(row.shippedQty),
    shippedUnit: row.providedBy === 'KONVEKSI' ? '' : row.shippedUnit ?? '',
    providedBy: row.providedBy ?? '',
    unitPrice: row.unitPrice == null ? '' : String(row.unitPrice),
    manual: false,
  }));
}

function rateForSize(row: SourcingDraftRow, size: string): string {
  return row.sizeRates?.find(rate => rate.size === size)?.qtyPerPiece ?? '';
}

function updateSourcingRow(
  rows: readonly SourcingDraftRow[],
  key: string,
  patch: Partial<Omit<SourcingDraftRow, 'key'>>,
): SourcingDraftRow[] {
  return rows.map(row => (row.key === key ? { ...row, ...patch } : row));
}

function removeSourcingRow(rows: readonly SourcingDraftRow[], key: string): SourcingDraftRow[] {
  return rows.filter(row => row.key !== key);
}

/**
 * Payload sourcing `{rows}` — hanya baris yang benar-benar terisi.
 *
 * Pertahankan harga yang sudah tersimpan kecuali penyedia berubah menjadi CLIENT.
 */
function materialSourcingPayload(rows: readonly SourcingDraftRow[], sizes: string[] = [], catalogPrices: ReadonlyMap<string, number | null> = new Map()): { rows: MaterialSourcingSaveRow[]; error: string | null } {
  const payload: MaterialSourcingSaveRow[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const materialId = row.materialId.trim();
    const unit = row.unit.trim();
    const sizeRates: MaterialSourcingSaveRow['sizeRates'] = [];
    if (row.sizeRates) {
      if (!sizes.length) return { rows: [], error: 'Isi size variasi produksi terlebih dahulu.' };
      for (const size of sizes) {
        const text = rateForSize(row, size).trim().replace(',', '.');
        if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || Number(text) > Number.MAX_SAFE_INTEGER || !(Number(text) > 0)) {
          return { rows: [], error: `Isi Qty/pcs ${materialId} size ${size} lebih dari 0` };
        }
        sizeRates.push({ size, qtyPerPiece: Number(text) });
      }
    }
    const qtyText = (row.qtyPerPiece || String(sizeRates[0]?.qtyPerPiece ?? '')).trim().replace(',', '.');
    const shippedText = row.providedBy === 'KONVEKSI' ? '' : row.shippedQty?.trim().replace(',', '.') ?? '';
    const shippedUnit = row.providedBy === 'KONVEKSI' ? '' : row.shippedUnit?.trim() ?? '';
    const shippedQty = Number(shippedText);
    if ((shippedText || shippedUnit) && (!shippedUnit || shippedUnit.length > 50 || !/^(?:\d+\.?\d*|\.\d+)$/.test(shippedText) || shippedQty > Number.MAX_SAFE_INTEGER)) {
      return { rows: [], error: `Isi Qty Kirim dan satuan kirim yang valid di baris ${index + 1}` };
    }
    // Baris manual yang belum disentuh sama sekali tidak dikirim.
    if (!materialId && !unit && !qtyText && !shippedText) continue;
    if (!materialId) return { rows: [], error: `Material baris ${index + 1} wajib diisi` };
    if (seen.has(materialId)) return { rows: [], error: `Material baris ${index + 1} duplikat: ${materialId}` };
    seen.add(materialId);
    if (!unit) return { rows: [], error: `Satuan baris ${index + 1} wajib diisi` };
    const qtyPerPiece = Number(qtyText);
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(qtyText) || qtyPerPiece > Number.MAX_SAFE_INTEGER || qtyPerPiece <= 0) {
      return { rows: [], error: `Qty/pcs baris ${index + 1} harus angka lebih dari 0` };
    }
    if (row.providedBy !== 'CLIENT' && row.providedBy !== 'KONVEKSI') {
      return { rows: [], error: `Pilih penyedia material baris ${index + 1}` };
    }
    const unitPrice = row.providedBy === 'CLIENT' ? null
      : row.unitPrice ? Number(row.unitPrice)
        : row.providedBy === 'KONVEKSI' ? (catalogPrices.get(materialId.toLowerCase()) ?? null) : null;
    payload.push({
      materialId, category: row.category.trim(), unit, qtyPerPiece, providedBy: row.providedBy, unitPrice,
      ...(sizeRates.length ? { sizeRates } : {}),
      ...(shippedText ? { shippedQty, shippedUnit } : {}),
    });
  }
  if (!payload.length) return { rows: [], error: 'Tambahkan minimal satu material Request.' };
  return { rows: payload, error: null };
}

/**
 * Peta "warna::size" → id dan path foto variasi yang sudah tersimpan.
 *
 * Kuncinya kombinasi warna+size — bukan indeks baris dan bukan field.id —
 * karena itu satu-satunya identitas yang sama antara data tersimpan dan
 * baris form setelah reset. SQL menahan id variasi dengan kunci yang sama
 * (lihat order_entry_save), jadi foto tidak pindah baris saat diedit.
 */
function mapSavedVariations(variations: readonly ProductionOrderVariation[]) {
  const byCombination = new Map<string, { id: string; photoPath: string | null }>();
  for (const variation of variations) {
    if (!variation.id) continue;
    byCombination.set(variationCombinationKey(variation), {
      id: variation.id,
      photoPath: variation.photoPath ?? null,
    });
  }
  return byCombination;
}

export function OrderEntryDialog({
  open,
  mode,
  orderId,
  actor,
  onOpenChange,
  onSaved,
  onPersisted,
  onPresentationChange,
  onBusyChange,
  embedded = false,
}: OrderEntryDialogProps) {
  const [detail, setDetail] = useState<OrderEntryDetail | null>(null);
  /** Client ORDER. Pemilik sample ada di `sampleSelection.clientId`; Livou dan Cassca boleh berbagi sample. */
  const [clientId, setClientId] = useState<string | null>(null);
  const [samples, setSamples] = useState<SamplingRequest[]>([]);
  const [sampleSelection, setSampleSelection] = useState<SamplingProductionSelection | undefined>();
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [sampleCursor, setSampleCursor] = useState<string | null>(null);
  const sampleLoadGeneration = useRef(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitInFlight = useRef(false);
  // Memory only: keep the exact intent until its outcome is known, never rebase a retry.
  const sampleSaveIntent = useRef<OrderEntrySaveInput | null>(null);
  const [saveUnverified, setSaveUnverified] = useState(false);
  const [pendingStart, setPendingStart] = useState<OrderEntryDetail | null>(null);
  const [photoWarning, setPhotoWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [effectiveMode, setEffectiveMode] = useState<OrderDialogMode>(mode);
  const [pdff, setPdff] = useState<PdffOrder | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  // ===== Create New Order V2: produk eligible lintas client =====
  const [galleryProducts, setGalleryProducts] = useState<OrderEntryProduct[]>([]);
  const [galleryClients, setGalleryClients] = useState<registerClientSvc.RegisterClientRow[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  // Harga katalog material (unitPrice) untuk prefill penyedia Konveksi.
  const [catalogPrices, setCatalogPrices] = useState<ReadonlyMap<string, number | null>>(new Map());
  const catalogPricesRef = useRef<ReadonlyMap<string, number | null>>(new Map());
  const [galleryClientFilter, setGalleryClientFilter] = useState<string | null>(null);
  const [designLinks, setDesignLinks] = useState<DesignLink[]>([]);
  const galleryLoadGeneration = useRef(0);

  // ===== Sumber material (step Request) =====
  // Satu tabel per-material untuk penyedia. Penerimaan
  // material client — qty diterima dan buktinya — pindah ke step Receive
  // (`ReceivePanel`), karena RPC receipt hanya boleh saat order di Receive.
  // Sourcing disimpan setelah order tersimpan dan hanya dapat diubah selama
  // order masih di tahap Request.
  const [sourcingRows, setSourcingRows] = useState<SourcingDraftRow[]>([]);
  const [sourcingStage, setSourcingStage] = useState<string | null>(null);
  const [sourcingLoading, setSourcingLoading] = useState(false);
  const [sourcingBusy, setSourcingBusy] = useState(false);
  const [sourcingError, setSourcingError] = useState<string | null>(null);

  // ===== Foto produk =====
  // Foto produk tidak lagi diunggah dari Request: dipakai foto yang sudah
  // tersinkron dari sample terpilih. Path tersimpan tetap dibaca untuk
  // pratinjau panel kiri.
  const [existingPhotoPath, setExistingPhotoPath] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  useEffect(() => { onBusyChange?.(saving || uploadingPhoto || sourcingBusy); }, [onBusyChange, saving, uploadingPhoto, sourcingBusy]);

  // ===== Foto per variasi =====
  // Alur dan alasannya sama dengan foto per order: butuh id, jadi diunggah
  // setelah save.
  //
  // Kuncinya "warna::size", bukan indeks baris dan bukan field.id. Indeks
  // bergeser saat baris dihapus, sedangkan field.id tidak ada padanannya di
  // data tersimpan — kombinasi warna+size adalah satu-satunya identitas yang
  // sama di kedua sisi, dan itulah kunci yang dipakai SQL untuk menahan id
  // variasi.
  const [variationPhotos, setVariationPhotos] = useState<
    Record<string, { file: File; previewUrl: string }>
  >({});
  const [removedVariationPhotos, setRemovedVariationPhotos] = useState<Record<string, true>>({});
  const variationPreviewRef = useRef<Record<string, string>>({});
  /** Id dan path foto variasi yang sudah tersimpan, terindeks warna::size. */
  const [savedVariationIds, setSavedVariationIds] = useState<
    Map<string, { id: string; photoPath: string | null }>
  >(new Map());
  /** Sedang menyusun kode produksi — dipakai untuk placeholder pada field kode. */
  const [composingCode, setComposingCode] = useState(false);
  const previewGeneration = useRef(0);

  const form = useForm<OrderFormValues>({
    resolver: zodResolver(orderSchema),
    defaultValues: emptyOrderEntryValues(),
    mode: 'onTouched',
  });

  const variationFields = useFieldArray({
    control: form.control,
    name: 'variations',
  });

  const watchedVariations = form.watch('variations');
  const materialPlan = totalMaterialPlan(watchedVariations);
  const sizes = productionSizes(watchedVariations);
  const watchedBrand = form.watch('brand');
  const watchedProductId = form.watch('productId');
  const readOnly = saveUnverified || Boolean(pendingStart) || effectiveMode === 'view' || (!EDIT_ANY_STAGE && !detail?.canEdit && effectiveMode === 'edit');
  const structureLocked = detail?.structureLocked ?? false;
  /** Kode produksi hanya disusun untuk order baru; order lama mempertahankan kodenya. */
  const isNewOrder = effectiveMode === 'create' && !detail;

  const sampleBacked = Boolean(sampleSelection || detail?.preparation?.snapshot);
  const selectedProductId = clientId && sampleSelection ? orderProductId(clientId, sampleSelection.requestId) : undefined;
  const selectedSample = samples.find(sample => sample.id === sampleSelection?.requestId);
  const posIdentity = Boolean(pdff || (detail && requiresPdff(detail.brand)));
  const identityLocked = posIdentity || detail?.status === 'DRAFT';
  const canChooseSample = isNewOrder || (detail?.status === 'DRAFT' && sourcingStage === 'REQUEST' && !detail.preparation?.snapshot);
  const product = form.watch('product');
  const productSamples = samples.filter(sample => sampleMismatch(designLinks, { clientId, productId: watchedProductId, product }, sample) === null);
  const matchingSamples = productSamples.filter(sample => sampleBlocker(sample) === null);
  const missingSample = isNewOrder && !sampleSelection && !saveUnverified;

  /**
   * Sumber material hanya boleh diubah saat order sudah tersimpan dan masih
   * Request. Create New Order tidak menyimpan source/rate/shipment sama
   * sekali; semuanya diisi setelah Request dibuka kembali. Penerimaan
   * material tetap milik step Receive.
   */
  const sourcingStageIsRequest = sourcingStage === null || sourcingStage === 'REQUEST';
  const sourcingEditable = !readOnly && !isNewOrder && detail?.canEdit === true && sourcingStageIsRequest;
  const sourcingIssue = sourcingEditable ? materialSourcingPayload(sourcingRows, sizes).error : null;
  const variationIssue = !readOnly && (sampleBacked
    || watchedVariations.some(variation => (variation.color ?? '').trim() || (variation.size ?? '').trim() || variation.plannedQuantity != null))
    ? sampleOrderVariationIssue(watchedVariations)
    : null;

  function sampleBlocker(sample: SamplingRequest): string | null {
    const attempt = sample.attempts.find(entry => entry.id === sample.activeAttemptId);
    const code = attempt?.sampleCode ?? sample.sampleCode;
    if (!attempt) return `${code}: belum ada attempt aktif.`;
    if (attempt.decision?.value === 'REJECTED') return `${code}: ditolak client.`;
    if (attempt.decision?.value !== 'APPROVED') return `${code}: belum disetujui client (${attempt.stage}).`;
    const bom = attempt.bomRevisions.at(-1);
    if (!bom) return `${code}: belum ada BOM.`;
    if (!bom.confirmation) return `${code}: BOM revisi ${bom.revision} belum dikonfirmasi.`;
    if (!bom.lines.length) return `${code}: BOM kosong.`;
    if (sample.stage !== 'COMPLETED' || attempt.stage !== 'COMPLETED') return `${code}: sampling belum Completed.`;
    return null;
  }

  async function loadSamplePage(identity: string, afterRequestId: string | null, generation: number, links = designLinks) {
    setSampleLoading(true);
    setSampleError(null);
    try {
      const result = await samplingSvc.list({ clientId: identity, stage: null, afterRequestId, limit: 100 });
      if (generation !== sampleLoadGeneration.current) return;
      if (result.error) { setSampleError(result.error.message); return; }
      // Keep incomplete attempts for diagnostics only, never as selectable options.
      const page = result.data.items.filter(sample => sample.clientId === identity);
      // Sample milik brand pasangan tidak ada di daftar client ini, jadi dicari lewat kode desain yang tersambung.
      const shared = afterRequestId ? null : sharedDesignCode(links, identity, form.getValues('productId'));
      if (shared && !page.some(sample => designCode(sample.sampleCode) === shared)) {
        const partner = await samplingSvc.list({ clientId: null, stage: null, afterRequestId: null, limit: 100, search: shared });
        if (generation !== sampleLoadGeneration.current) return;
        if (partner.error) { setSampleError(partner.error.message); return; }
        page.push(...partner.data.items.filter(sample => designCode(sample.sampleCode) === shared));
      }
      setSamples(current => afterRequestId ? [...current, ...page.filter(sample => !current.some(item => item.id === sample.id))] : page);
      setSampleCursor(result.data.nextRequestId);
    } catch (failure) {
      if (generation === sampleLoadGeneration.current) setSampleError(failure instanceof Error ? failure.message : 'Sample tidak dapat dimuat');
    } finally {
      if (generation === sampleLoadGeneration.current) setSampleLoading(false);
    }
  }

  const loadSavedSamples = useEffectEvent((identity: string, generation: number, links: DesignLink[]) => {
    void loadSamplePage(identity, null, generation, links);
  });

  /**
   * Muat produk eligible lintas client untuk V2.
   *
   * Sumber kebenaran tetap Sampling (attempt aktif Completed + Approved, BOM
   * terkonfirmasi) dan master product (identitas Product ID + attempt id).
   * Tidak ada fixture pengganti saat RPC gagal.
   */
  const loadGallery = useEffectEvent(async (generation: number) => {
    setGalleryLoading(true);
    setGalleryError(null);
    try {
      const [requests, clientsResult, masterResult, links] = await Promise.all([
        (async () => {
          const collected: SamplingRequest[] = [];
          let afterRequestId: string | null = null;
          for (let page = 0; page < 20; page += 1) {
            const result = await samplingSvc.list({ clientId: null, stage: 'COMPLETED', afterRequestId, limit: 100 });
            if (result.error) throw result.error;
            collected.push(...result.data.items);
            if (!result.data.nextRequestId) break;
            afterRequestId = result.data.nextRequestId;
          }
          return collected;
        })(),
        registerClientSvc.fetchAll(),
        clientProductsSvc.listForOrderEntry(),
        // Tanpa daftar ini server tetap memeriksa; form hanya tidak bisa memilihkan otomatis dan memakai nama Sampling.
        designLinkSvc.list().catch((): DesignLink[] => []),
      ]);
      if (generation !== galleryLoadGeneration.current) return;
      if (clientsResult.error || !clientsResult.data) {
        throw clientsResult.error ?? new Error('Client tidak dapat dimuat');
      }
      const masterProducts = masterResult.error ? [] : masterResult.data ?? [];
      setGalleryClients(clientsResult.data);
      setDesignLinks(links);
      setGalleryProducts(orderEntryProducts({
        requests,
        clients: clientsResult.data,
        masterProducts,
        links,
      }));
      // Simpan request asli agar verifikasi saat simpan memakai data yang sama.
      setSamples(requests);
    } catch (failure) {
      if (generation !== galleryLoadGeneration.current) return;
      setGalleryProducts([]);
      setGalleryClients([]);
      setGalleryError(failure instanceof Error ? failure.message : 'Produk eligible tidak dapat dimuat');
    } finally {
      if (generation === galleryLoadGeneration.current) setGalleryLoading(false);
    }
  });

  function changeClientIdentity(identity: string | null) {
    const generation = ++sampleLoadGeneration.current;
    setClientId(identity);
    setSampleSelection(undefined);
    setSamples([]);
    setSampleCursor(null);
    setSampleLoading(false);
    setSampleError(identity ? null : 'ID client tidak aman; muat ulang data client sebelum memilih sample.');
    setSourcingRows([]);
    setSourcingError(null);
    if (identity) void loadSamplePage(identity, null, generation);
  }

  function choosePdff(order: PdffOrder) {
    setPickerOpen(false);
    if (!isNewOrder || readOnly || saving || order.code === pdff?.code) return;
    // V2 boleh memilih sample dari galeri lebih dulu; pilihan itu dipertahankan
    // walau namanya beda. Saat berganti PDFF, sample milik produk sebelumnya
    // hanya ikut bila memang desain yang sama, supaya tidak salah tersambung.
    const kept = samples.find(sample => sample.id === sampleSelection?.requestId
      && (pdff ? isSameDesign(designLinks, order, sample) : sampleMismatch(designLinks, order, sample) === null));
    const match = kept ? null : sampleForPdff(designLinks, order, galleryProducts);
    setGalleryClientFilter(order.clientId);
    setPdff(order);
    setError(null);
    const options = { shouldValidate: true, shouldDirty: true };
    form.setValue('clientProductionCode', order.code, options);
    form.setValue('brand', order.brand, options);
    form.setValue('productId', productIdFromClientCode(order.code), options);
    form.setValue('product', order.product, options);
    setClientId(order.clientId);
    // Daftar sample galeri tidak dibuang: kartu yang dipilih sesudah ini diperiksa lagi dari sana saat simpan.
    if (!kept) {
      setSampleSelection(match
        ? { clientId: match.sampleClientId, requestId: match.requestId, attemptId: match.attemptId, bomRevision: match.bomRevision }
        : undefined);
    }
    setSampleError(null);
    void refreshProductionCode(order.brand, (kept ?? match)?.sampleCode ?? null);
  }

  function changeClient(brand: string, identity: string | null) {
    if (isNewOrder && requiresPdff(brand)) {
      setPickerOpen(true);
      return;
    }
    if (brand === watchedBrand && identity === clientId) return;
    if (pdff) {
      setPdff(null);
      form.setValue('clientProductionCode', '');
      form.setValue('productId', '');
    }
    if (pdff || sampleSelection) form.setValue('product', '');
    form.setValue('brand', brand, { shouldValidate: true, shouldDirty: true });
    changeClientIdentity(identity);
    void refreshProductionCode(brand, null);
  }

  function chooseSample(requestId: string) {
    const sample = samples.find(item => item.id === requestId);
    if (requestId === sampleSelection?.requestId) return;
    if (!sample || !clientId || sampleBlocker(sample)) return;
    const expected = pdff?.product ?? form.getValues('product').trim();
    if (sampleMismatch(designLinks, { clientId, productId: pdff?.productId ?? form.getValues('productId'), product: expected }, sample)) return;
    const attempt = sample.attempts.find(item => item.id === sample.activeAttemptId)!;
    const bom = attempt.bomRevisions.at(-1)!;
    setSampleSelection({ clientId: sample.clientId, requestId, attemptId: attempt.id, bomRevision: bom.revision });
    if (!expected) form.setValue('product', sample.product, { shouldValidate: true, shouldDirty: true });
    // A reopened Request fills valid BOM rates while keeping user overrides.
    if (!isNewOrder) setSourcingRows(rows => mergeSourcingRowsWithBom(rows, bom.lines));
    void refreshProductionCode(form.getValues('brand'), sample.sampleCode);
  }

  /** Kosongkan pilihan produk V2 beserta identitas yang diturunkan darinya. */
  function clearGallerySelection() {
    previewGeneration.current++;
    setComposingCode(false);
    setSampleSelection(undefined);
    setClientId(null);
    setPdff(null);
    const options = { shouldValidate: true, shouldDirty: true };
    form.setValue('brand', '', options);
    form.setValue('product', '', options);
    form.setValue('productId', '', options);
    form.setValue('clientProductionCode', '', options);
    form.setValue('productionCode', '', options);
  }

  /**
   * Pilih satu produk eligible dari galeri/dropdown V2.
   *
   * Attempt aktif + BOM yang ditautkan di item menjadi sumber `sampleSelection`;
   * identitas client/produk/Product ID diisi dari data nyata yang sama.
   */
  function applyGalleryProduct(id: string) {
    if (readOnly || saving) return;
    const product = galleryProducts.find(item => item.id === id);
    if (!product || product.id === selectedProductId) return;
    const samePdff = pdff?.clientId === product.clientId ? pdff : null;
    const mismatch = samePdff && sampleMismatch(designLinks, samePdff, { clientId: product.sampleClientId, sampleCode: product.sampleCode, product: product.sampleName });
    if (mismatch) { setError(mismatch); return; }
    setError(null);
    setGalleryClientFilter(product.clientId);
    setClientId(product.clientId);
    setSampleSelection({
      clientId: product.sampleClientId,
      requestId: product.requestId,
      attemptId: product.attemptId,
      bomRevision: product.bomRevision,
    });
    setSampleError(null);
    // Identitas order tetap dari PDFF; galeri hanya menentukan sample asalnya.
    if (!samePdff) {
      setPdff(null);
      const options = { shouldValidate: true, shouldDirty: true };
      form.setValue('clientProductionCode', '', options);
      form.setValue('brand', product.brand, options);
      form.setValue('productId', '', options);
      form.setValue('product', product.sampleName, options);
    }
    void refreshProductionCode(product.brand, product.sampleCode);
  }

  function changeGalleryClientFilter(value: string) {
    const next = value === 'all' ? null : value;
    setGalleryClientFilter(next);
    if (sampleSelection) {
      const selected = galleryProducts.find(product => product.id === selectedProductId);
      if (!selected || (next && selected.clientId !== next)) clearGallerySelection();
    }
  }

  /**
   * Susun kode produksi dari client dan sample yang dipilih.
   *
   * Dipanggil dari handler perubahan client atau sample, bukan dari efek:
   * memanggil RPC di dalam efek memicu render cascading dan dilarang aturan
   * `react-hooks/set-state-in-effect`. Kode sample diteruskan pemanggil karena
   * `sampleSelection` yang baru dipasang belum terbaca di handler yang sama.
   * Nomor di sini hanya pratinjau — kode yang berlaku ditentukan server saat
   * menyimpan.
   */
  async function refreshProductionCode(brand: string, sampleCode: string | null) {
    if (!isNewOrder) return;
    const generation = ++previewGeneration.current;
    setComposingCode(true);
    form.setValue('productionCode', '');
    const preview = await productionOrderSvc.previewProductionCode(brand, form.getValues('productId'), sampleCode).catch(() => null);
    if (generation !== previewGeneration.current) return;
    setComposingCode(false);
    form.setValue('productionCode', preview ?? '');
  }

  const resetPhotoState = useCallback(() => {
    setExistingPhotoPath(null);
    setUploadingPhoto(false);

    // Bebaskan semua object URL variasi agar tidak bocor memori.
    for (const url of Object.values(variationPreviewRef.current)) URL.revokeObjectURL(url);
    variationPreviewRef.current = {};
    setVariationPhotos({});
    setRemovedVariationPhotos({});
    setSavedVariationIds(new Map());

    // Baris sourcing milik sesi ini, bukan sesi sebelumnya.
    setSourcingRows([]);
    setSourcingStage(null);
    setSourcingLoading(false);
    setSourcingBusy(false);
    setSourcingError(null);
  }, []);

  /** Pasang foto ke satu baris variasi. */
  function handleVariationPhotoSelected(key: string, event: ChangeEvent<HTMLInputElement>) {
    const file = Array.from(event.target.files ?? []).find((f) => f.type.startsWith('image/'));
    event.target.value = '';
    if (!file) return;

    if (variationPreviewRef.current[key]) {
      URL.revokeObjectURL(variationPreviewRef.current[key]);
    }
    const previewUrl = URL.createObjectURL(file);
    variationPreviewRef.current[key] = previewUrl;

    setVariationPhotos((current) => ({ ...current, [key]: { file, previewUrl } }));
    // Memilih foto baru membatalkan penandaan hapus foto lama di baris ini.
    setRemovedVariationPhotos((current) => withoutKey(current, key));
  }

  function clearPendingVariationPhoto(key: string) {
    if (variationPreviewRef.current[key]) {
      URL.revokeObjectURL(variationPreviewRef.current[key]);
    }
    variationPreviewRef.current = withoutKey(variationPreviewRef.current, key);

    setVariationPhotos((current) => withoutKey(current, key));
  }

  function markVariationPhotoRemoved(key: string) {
    clearPendingVariationPhoto(key);
    setRemovedVariationPhotos((current) => ({ ...current, [key]: true }));
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([materialCatalogSvc.list({ includeInactive: false }), materialCatalogSvc.listRegister()]).then(([catalogResult, registerResult]) => {
      if (!active) return;
      const prices = mergeCatalogPrices(
        catalogResult.error || !catalogResult.data ? [] : catalogResult.data,
        registerResult.error || !registerResult.data ? [] : registerResult.data,
      );
      if (prices.size === 0) return;
      catalogPricesRef.current = prices;
      setCatalogPrices(prices);
    });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (catalogPrices.size === 0) return;
    setSourcingRows(rows => applyCatalogPrices(rows, catalogPrices));
  }, [catalogPrices]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const sampleGenerationRef = sampleLoadGeneration;
    sampleGenerationRef.current++;
    const galleryGenerationRef = galleryLoadGeneration;
    const galleryGeneration = ++galleryGenerationRef.current;
    previewGeneration.current++;
    setPickerOpen(false);
    setPdff(null);
    setComposingCode(false);
    setClientId(null);
    setSamples([]);
    setSampleSelection(undefined);
    setSampleCursor(null);
    setSampleLoading(false);
    setSampleError(null);
    setGalleryProducts([]);
    setGalleryClients([]);
    setGalleryLoading(false);
    setGalleryError(null);
    setGalleryClientFilter(null);
    sampleSaveIntent.current = null;
    setSaveUnverified(false);
    setPendingStart(null);
    setPhotoWarning(null);
    setError(null);
    setDetail(null);
    setEffectiveMode(mode);
    resetPhotoState();

    if (mode === 'create' || !orderId) {
      form.reset(emptyOrderEntryValues());
      if (mode === 'create') void loadGallery(galleryGeneration);
      return () => {
        sampleGenerationRef.current++;
        galleryGenerationRef.current++;
      };
    }

    setLoading(true);
    productionOrderSvc.fetchById(orderId)
      .then(({ data, error: fetchError }) => {
        if (cancelled) return;
        if (fetchError || !data) {
          setError(fetchError?.message ?? 'Order tidak ditemukan');
          return;
        }
        setDetail(data);
        setEffectiveMode(mode === 'edit' && !data.canEdit && !EDIT_ANY_STAGE ? 'view' : mode);
        setSampleSelection(data.preparation?.snapshot?.source);
        form.reset({ ...orderEntryValuesFromDetail(data), variations: data.variations.map(v => ({ id: v.id, color: v.color ?? '', size: v.size ?? '', ...(v.plannedQuantity != null ? { plannedQuantity: v.plannedQuantity } : {}) })) });
        setExistingPhotoPath(data.productPhotoPath ?? null);

        setSavedVariationIds(mapSavedVariations(data.variations));

        // Sumber material + tahap lifecycle dimuat bersamaan: kegagalan salah
        // satunya tidak boleh membuat detail order dianggap gagal.
        setSourcingLoading(true);
        void Promise.all([
          productionOrderSvc.fetchMaterialSourcing(data.id),
          productionOrderSvc.fetchLifecycleStages(),
        ])
          .then(([sourcingResult, stageResult]) => {
            if (cancelled) return;
            if (sourcingResult.data) {
              const rows = applyCatalogPrices(sourcingRowsFromServer(sourcingResult.data.rows), catalogPricesRef.current);
              const snapshotLines = data.preparation?.snapshot?.lines ?? [];
              setSourcingRows(!sourcingResult.data.saved && snapshotLines.length
                ? applyCatalogPrices(mergeSourcingRowsWithBom(rows, snapshotLines), catalogPricesRef.current)
                : rows);
            } else if (sourcingResult.error) {
              setSourcingError(sourcingResult.error.message);
            }
            const stage = stageResult.data?.[data.id];
            setSourcingStage(typeof stage === 'string' ? stage : null);
            if (data.status === 'DRAFT' && stage === 'REQUEST' && !data.preparation?.snapshot && mode === 'edit') {
              const generation = ++sampleGenerationRef.current;
              setSampleLoading(true);
              void registerClientSvc.fetchAll().then(result => {
                if (cancelled || generation !== sampleGenerationRef.current) return;
                const client = result.data?.find(row => row.namaClient.trim().toLowerCase() === data.brand.trim().toLowerCase());
                if (!client || !Number.isSafeInteger(client.id)) {
                  setSampleError('Client untuk sample tidak ditemukan.');
                  setSampleLoading(false);
                  return;
                }
                const identity = String(client.id);
                setClientId(identity);
                // Sambungan dibaca dulu: sample order Livou atau Cassca bisa milik brand pasangannya.
                void designLinkSvc.list().catch((): DesignLink[] => []).then(links => {
                  if (cancelled || generation !== sampleGenerationRef.current) return;
                  setDesignLinks(links);
                  loadSavedSamples(identity, generation, links);
                });
              });
            }
          })
          .finally(() => {
            if (!cancelled) setSourcingLoading(false);
          });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      sampleGenerationRef.current++;
      galleryGenerationRef.current++;
      resetPhotoState();
    };
  }, [form, mode, open, orderId, resetPhotoState]);

  /** Foto produk hanya dari sample/penyimpanan sebelumnya, tidak diunggah di sini. */
  const displayedPhotoUrl = productPhotoUrl(existingPhotoPath);
  const presentationSampleCode = detail?.preparation?.snapshot?.sampleCode ?? selectedSample?.sampleCode;
  const presentationClientId = sampleSelection?.clientId;
  const presentationProduct = form.watch('product');
  const presentationCode = form.watch('productionCode');
  const presentationClientCode = form.watch('clientProductionCode');
  const namedProducts = useMemo(() => withPdffName(galleryProducts, selectedProductId, pdff), [galleryProducts, selectedProductId, pdff]);
  const selectedGalleryProduct = namedProducts.find(product => product.id === selectedProductId) ?? null;
  const filteredGalleryProducts = galleryClientFilter
    ? namedProducts.filter(product => product.clientId === galleryClientFilter)
    : namedProducts;
  useEffect(() => {
    onPresentationChange?.({ product: presentationProduct, brand: watchedBrand, productionCode: presentationCode, clientProductionCode: presentationClientCode, displayedPhotoUrl,
      sample: presentationClientId && presentationSampleCode ? { clientId: presentationClientId, sampleCode: presentationSampleCode } : undefined });
  }, [onPresentationChange, presentationProduct, watchedBrand, presentationCode, presentationClientCode, displayedPhotoUrl, presentationClientId, presentationSampleCode]);

  /**
   * Unggah foto per variasi setelah order tersimpan.
   *
   * Sama seperti persistPhoto: kegagalan di sini TIDAK membatalkan
   * penyimpanan order. Pasangan file → id variasi dilacak lewat kombinasi
   * warna::size, karena itulah kunci yang dipakai SQL untuk menahan id
   * variasi lintas penyimpanan.
   */
  async function persistVariationPhotos(
    orderIdToUse: string,
    savedVariations: readonly ProductionOrderVariation[],
  ): Promise<boolean> {
    const pendingKeys = Object.keys(variationPhotos);
    const removedKeys = Object.keys(removedVariationPhotos);
    if (pendingKeys.length === 0 && removedKeys.length === 0) return true;

    // Peta terbaru diambil dari hasil simpan, bukan dari state lama —
    // state bisa tertinggal satu render dari apa yang dikembalikan RPC.
    const byCombination = mapSavedVariations(savedVariations);
    let ok = true;

    for (const key of removedKeys) {
      const saved = byCombination.get(key);
      if (!saved?.photoPath) continue;
      const { error: clearError } = await productionOrderSvc.clearVariationPhoto(
        saved.id,
        saved.photoPath,
      );
      if (clearError) ok = false;
    }

    for (const key of pendingKeys) {
      const pending = variationPhotos[key];
      const saved = byCombination.get(key);
      if (!pending || !saved) {
        // Variasi ini tidak ada di hasil simpan — barisnya mungkin baru saja
        // dihapus user. Lewati tanpa menggagalkan seluruh penyimpanan.
        ok = false;
        continue;
      }
      const { error: setError } = await productionOrderSvc.setVariationPhoto(
        saved.id,
        orderIdToUse,
        pending.file,
      );
      if (setError) ok = false;
    }

    return ok;
  }

  /**
   * Simpan sumber material per baris selama order masih Request.
   *
   * Penerimaan material tidak lagi dikirim dari dialog ini; step Receive
   * menangani RPC receipt. Mengembalikan pesan kegagalan (bukan melempar)
   * supaya pemanggil bisa menampilkan pesan server apa adanya dan berhenti
   * tanpa mengklaim submit sukses.
   */
  async function persistMaterialSourcing(orderIdToUse: string): Promise<string | null> {
    if (!sourcingEditable) return null;
    const parsed = materialSourcingPayload(sourcingRows, sizes, catalogPrices);
    if (parsed.error) return parsed.error;

    setSourcingBusy(true);
    setSourcingError(null);
    try {
      const { data, error } = await productionOrderSvc.saveMaterialSourcing({
        orderId: orderIdToUse,
        rows: parsed.rows,
      });
      if (error || !data) {
        const message = error?.message ?? 'Sumber material tidak dikembalikan server';
        setSourcingError(message);
        return message;
      }
      setSourcingRows(sourcingRowsFromServer(data.rows));
      return null;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setSourcingError(message);
      return message;
    } finally {
      setSourcingBusy(false);
    }
  }

  async function refreshAsView(message: string) {
    if (!orderId) return;
    const { data } = await productionOrderSvc.fetchById(orderId);
    if (data) {
      setDetail(data);
      setEffectiveMode('view');
      form.reset(orderEntryValuesFromDetail(data));
    }
    setError(message);
  }

  async function finishSavedOrder(saved: OrderEntryDetail, warning: string | null) {
    // Saving persists Request only. Prepare owns its explicit guarded transition.
    setPendingStart(null);
    onSaved(saved, warning);
  }

  async function retryStart() {
    if (!pendingStart || submitInFlight.current) return;
    submitInFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await finishSavedOrder(pendingStart, photoWarning);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Produksi belum dapat dimulai. Coba lagi.');
    } finally {
      submitInFlight.current = false;
      setSaving(false);
    }
  }

  async function submit(values: OrderFormValues) {
    if ((readOnly && !(saveUnverified && sampleSaveIntent.current)) || pendingStart || submitInFlight.current) return;
    submitInFlight.current = true;
    try {
      await saveOrder(values);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Order belum dapat diproses.';
      // A bare FORBIDDEN comes from the server's role guard; name the rule instead of echoing the code.
      setError(message === 'FORBIDDEN'
        ? 'Akun ini belum berhak menyimpan order produksi. Hanya Owner, Inventory, dan Finance yang dapat menyimpan.'
        : message);
    } finally {
      submitInFlight.current = false;
      setSaving(false);
      setUploadingPhoto(false);
    }
  }

  async function saveOrder(values: OrderFormValues) {
    setSaving(true);
    setError(null);
    const creating = effectiveMode === 'create' && !detail;

    if (!sampleSaveIntent.current && !detail && requiresPdff(values.brand) &&
      (!pdff || pdff.code !== values.clientProductionCode || pdff.brand !== values.brand ||
        productIdFromClientCode(pdff.code) !== values.productId || pdff.product !== values.product)) {
      setError('Pilih PDFF Pancake terlebih dahulu.');
      return;
    }
    if (!sampleSaveIntent.current && creating) {
      if (!sampleSelection) {
        setError('Pilih sample dengan BOM terkonfirmasi terlebih dahulu.');
        return;
      }
      // Re-check the selected sample at submit time: the button state alone is
      // not a guard, and a stale selection must never create an order.
      const chosen = samples.find(sample => sample.id === sampleSelection.requestId);
      const active = chosen?.attempts.find(attempt => attempt.id === sampleSelection.attemptId);
      const bom = active?.bomRevisions.at(-1);
      if (!chosen || !clientId || sampleSelection.clientId !== chosen.clientId
        || sampleMismatch(designLinks, { clientId, productId: values.productId, product: values.product }, chosen) !== null
        || sampleBlocker(chosen) !== null
        || active?.id !== chosen.activeAttemptId
        || !bom || bom.revision !== sampleSelection.bomRevision) {
        setError('Pilih sample Completed yang sesuai dengan client dan produk.');
        return;
      }
    }
    if (!sampleSaveIntent.current && (creating || sampleBacked)) {
      const issue = sampleOrderVariationIssue(values.variations);
      if (issue) {
        setError(issue);
        return;
      }
    }
    if (!sampleSaveIntent.current && values.variations.some(v => v.plannedQuantity != null && (!Number.isSafeInteger(v.plannedQuantity) || v.plannedQuantity <= 0))) {
      setError('Qty rencana produksi yang diisi harus bilangan bulat positif (bukan qty POS client).');
      return;
    }
    // No bypass: Request material completeness is enforced at submit, not only
    // by a disabled button. Create never saves sourcing, so it is skipped.
    if (!sampleSaveIntent.current && sourcingEditable) {
      const issue = materialSourcingPayload(sourcingRows, productionSizes(values.variations), catalogPrices).error;
      if (issue) {
        setError(issue);
        return;
      }
    }
    const retryingIntent = Boolean(sampleSaveIntent.current);
    const input: OrderEntrySaveInput = sampleSaveIntent.current ?? {
      sampleSelection: sampleSelection ? { ...sampleSelection } : undefined,
      ...(sampleSelection ? { actionKey: productionOrderSvc.newSampleOrderActionKey() } : {}),
      id: detail?.id ?? (effectiveMode === 'edit' ? orderId ?? undefined : undefined),
      // Server mengganti teks ini dengan nomor resmi order baru, tetapi menolak teks kosong.
      productionCode: values.productionCode.trim() || '-',
      clientProductionCode: values.clientProductionCode,
      productId: creating ? (productIdFromClientCode(values.clientProductionCode) || null) : values.productId.trim(),
      product: values.product.trim(),
      brand: values.brand.trim(),
      variations: values.variations.filter(v => v.id || v.color.trim() || v.size.trim() || v.plannedQuantity != null).map((variation) => ({
        ...(variation.id ? { id: variation.id } : {}),
        color: variation.color.trim(),
        size: variation.size.trim(),
        // Qty Planning selalu dikirim: order hasil import tidak lewat Sampling
        // tetapi tetap menyimpan rencana qty per variasi.
        plannedQuantity: variation.plannedQuantity ?? null,
      })),
      // [] is the Request RPC's no-price-write sentinel, even on an existing draft.
      components: !detail || detail.status === 'DRAFT' ? [] : (detail.pricing?.components ?? []).filter(component => component.value != null)
        .map(({ key, value }) => ({ key, value })),
      actor,
    };

    if (input.sampleSelection) sampleSaveIntent.current = input;
    let result: Awaited<ReturnType<typeof productionOrderSvc.save>>;
    try { result = await productionOrderSvc.save(input); }
    catch (failure) {
      if (sampleSaveIntent.current) {
        setSaveUnverified(true);
        throw new Error('Hasil simpan belum terverifikasi. Coba lagi memakai intent asli yang sama. Menutup form atau reload menghilangkan kunci pemulihan; periksa daftar Production Order sebelum membuat order baru. Kunci baru tidak mencegah duplikat order yang sama.');
      }
      throw failure;
    }
    const { data, error: saveError } = result;
    if (saveError || !data) {
      const code = saveError && 'code' in saveError ? String(saveError.code) : '';
      // Only explicit validation/constraint/permission rejection proves no create.
      // Connection failures and statement_completion_unknown (40003) remain ambiguous.
      if (!retryingIntent && (code === 'P0001' || code === '42501' || /^(22|23)[0-9A-Z]{3}$/.test(code))) sampleSaveIntent.current = null;
      if (sampleSaveIntent.current) {
        setSaveUnverified(true);
        setError('Hasil simpan belum terverifikasi. Coba lagi memakai intent asli yang sama. Menutup form atau reload menghilangkan kunci pemulihan; periksa daftar Production Order sebelum membuat order baru. Kunci baru tidak mencegah duplikat order yang sama.');
        return;
      }
      setSaveUnverified(false);
      const message = orderEntryErrorMessage(saveError ?? new Error('Order tidak dikembalikan'));
      if (
        saveError?.message.includes('ORDER_EDIT_BLOCKED_BY_PROGRESS') ||
        saveError?.message.includes('ORDER_VARIATIONS_LOCKED_AFTER_PULL')
      ) {
        await refreshAsView(message);
      } else {
        setError(message);
      }
      setSaving(false);
      return;
    }

    sampleSaveIntent.current = null;
    setSaveUnverified(false);
    // Retain identity before any subsequent media/production request can fail.
    setDetail(data);
    // A saved Request is, by definition, still in the Request stage.
    setSourcingStage(current => current ?? 'REQUEST');
    // Do not stage an automatic Pull after saving a Request.
    onPersisted?.(data);
    setUploadingPhoto(true);
    const photoResults = await Promise.allSettled([
      persistVariationPhotos(data.id, data.variations ?? []),
    ]);
    setUploadingPhoto(false);
    const [variationPhotoOk] = photoResults.map(result => result.status === 'fulfilled' && result.value);

    const warnings: string[] = [];
    if (!variationPhotoOk) warnings.push('foto variasi');

    const warning = warnings.length > 0
      ? `Order tersimpan, tetapi ${warnings.join(' dan ')} gagal diunggah.`
      : null;
    setPhotoWarning(warning);

    // Order sudah sah tersimpan. Sourcing hanya disimpan saat Request dibuka
    // kembali; Create New Order tidak pernah mengirim source/rate/shipment.
    // Bila sourcing gagal, berhenti tanpa mengklaim submit selesai.
    const sourcingFailure = sourcingEditable ? await persistMaterialSourcing(data.id) : null;
    if (sourcingFailure) {
      setError(`Order tersimpan, tetapi sumber material gagal disimpan: ${sourcingFailure}`);
      return;
    }

    await finishSavedOrder(data, warning);
  }

  const modeTitle = effectiveMode === 'create'
    ? 'Create New Order'
    : effectiveMode === 'edit'
      ? 'Edit Order'
      : 'Order Detail';

  return (
    <OrderShell embedded={embedded} open={open} onOpenChange={(next) => !saving && !uploadingPhoto && onOpenChange(next)}>
      <OrderContent embedded={embedded}
        showCloseButton={!saving}
        className="flex h-[100dvh] w-screen max-w-none translate-x-[-50%] translate-y-[-50%] flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        {/* Judul dan badge tidak ditampilkan lagi; isi mulai langsung dari atas.
            DialogTitle/Description tetap ada sebagai sr-only untuk a11y Radix. */}
        <DialogHeader className="sr-only">
          <DialogTitle>{modeTitle}</DialogTitle>
          <DialogDescription>{modeTitle}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(values => { if (!sourcingIssue) return submit(values); })} className="flex min-h-0 flex-1 flex-col bg-slate-50/60">
            <div className={cn(
              'min-h-0 flex-1',
              isNewOrder
                ? 'grid grid-cols-1 grid-rows-[minmax(0,40dvh)_minmax(0,1fr)] md:[grid-template-columns:minmax(0,1fr)_min(34vw,clamp(294px,calc(70dvh_-_100px),370px))] md:grid-rows-1'
                : 'flex flex-col',
            )}>
              <div className={cn('flex min-h-0 min-w-0 flex-col', isNewOrder && 'order-2 md:order-1')}>
                <div className={cn('min-h-0 flex-1 overflow-y-auto', embedded ? 'p-4' : 'px-5 py-5 sm:px-6')}>
                  <div className={cn('w-full', !embedded && !isNewOrder && 'mx-auto max-w-5xl')}>
                {error && (
                  <Alert variant="destructive" className="mb-4 bg-red-50 py-3">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-[13px]">Order belum dapat diproses</AlertTitle>
                    <AlertDescription className="text-[12px]">{error}</AlertDescription>
                  </Alert>
                )}

                {loading ? (
                  <ListSkeleton rows={7} className="min-h-[320px] space-y-4" />
                ) : (
                  <div className="space-y-4">
                    {isNewOrder && (
                      <div className="space-y-4">
                        {galleryError && (
                          <Alert variant="destructive" className="bg-red-50 py-3">
                            <AlertCircle className="h-4 w-4" />
                            <AlertTitle className="text-[13px]">Produk eligible tidak dapat dimuat</AlertTitle>
                            <AlertDescription className="text-[12px]">{galleryError}</AlertDescription>
                          </Alert>
                        )}

                        <div className="grid gap-3.5 sm:grid-cols-2">
                          <Field label="Client">
                            <Select
                              value={galleryClientFilter ?? 'all'}
                              onValueChange={changeGalleryClientFilter}
                              disabled={readOnly || saving || galleryLoading}
                            >
                              <SelectTrigger aria-label="Client"><SelectValue placeholder="Semua client" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="all">Semua client</SelectItem>
                                {galleryClients.map(client => (
                                  <SelectItem key={client.id} value={String(client.id)}>{client.namaClient}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field label="Produk">
                            <Select
                              value={selectedProductId ?? ''}
                              onValueChange={applyGalleryProduct}
                              disabled={readOnly || saving || galleryLoading || filteredGalleryProducts.length === 0}
                            >
                              <SelectTrigger aria-label="Produk">
                                <SelectValue placeholder={
                                  galleryLoading
                                    ? 'Memuat produk…'
                                    : filteredGalleryProducts.length > 0
                                      ? 'Pilih produk'
                                      : 'Belum ada produk eligible'
                                } />
                              </SelectTrigger>
                              <SelectContent>
                                {filteredGalleryProducts.map(product => (
                                  <SelectItem key={product.id} value={product.id}>{product.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>

                        {selectedGalleryProduct ? (
                          <div className="flex items-center gap-4 rounded-xl border border-gray-200 bg-white p-3">
                            <OrderProductSummaryPhoto
                              key={selectedGalleryProduct.photo ?? 'no-photo'}
                              path={selectedGalleryProduct.photo}
                              alt={selectedGalleryProduct.name}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <strong className="block truncate text-[15px] text-slate-900">{selectedGalleryProduct.name}</strong>
                                  <span className="text-[12px] text-slate-500">{orderEntryProductVersionLabel(selectedGalleryProduct)}</span>
                                </div>
                                {selectedGalleryProduct.approved && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                    <Check className="h-3 w-3" /> Approved
                                  </span>
                                )}
                              </div>
                              <div className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12px]">
                                <span className="text-slate-500">Product ID</span>
                                <b className="min-w-0 break-words font-medium text-slate-800">
                                  {productIdFromClientCode(presentationClientCode) || '-'}
                                </b>
                                <span className="text-slate-500">Kode Produksi Konveksi</span>
                                <b className={cn('min-w-0 break-words font-medium text-slate-800', T_CODE)}>
                                  {composingCode ? 'Menyusun kode…' : presentationCode || '—'}
                                </b>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-gray-300 bg-white px-4 py-5 text-center text-[12px] text-slate-500">
                            {presentationClientCode.trim() ? (
                              <div className="mb-2 flex justify-between gap-2">
                                <span>Product ID</span>
                                <b className="font-medium text-slate-900">{productIdFromClientCode(presentationClientCode) || '-'}</b>
                              </div>
                            ) : null}
                            {pdff ? `Pilih produk yang sesuai dengan PDFF: ${pdff.product}.` : 'Pilih produk dari galeri atau dropdown.'}
                            {!galleryLoading && galleryProducts.length === 0 ? ' Belum ada produk eligible.' : ''}
                          </div>
                        )}

                        {form.formState.errors.productId?.message && (
                          <p role="alert" className="text-[12px] text-red-600">
                            {form.formState.errors.productId.message}
                          </p>
                        )}

                        <Field
                          label="Kode Produksi Client"
                          required={requiresPdff(watchedBrand)}
                          optional={!requiresPdff(watchedBrand)}
                        >
                          <FormField control={form.control} name="clientProductionCode" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    {...field}
                                    disabled={readOnly}
                                    readOnly={identityLocked}
                                    onChange={event => {
                                      field.onChange(event);
                                      const next = productIdFromClientCode(event.target.value);
                                      if (next !== form.getValues('productId')) {
                                        form.setValue('productId', next, { shouldValidate: true });
                                        if (watchedBrand) void refreshProductionCode(watchedBrand, selectedSample?.sampleCode ?? null);
                                      }
                                    }}
                                    placeholder="Masukkan kode dari client"
                                    data-compact-input
                                    className={cn('h-9 flex-1 text-[13px] font-normal', T_CODE)}
                                  />
                                  {isNewOrder && <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={readOnly || saving}
                                    onClick={() => setPickerOpen(true)}
                                    title="Ambil kode produksi dari POS client"
                                    className="h-9 shrink-0 px-2.5 text-[12px]"
                                  >
                                    <CloudDownload className="h-3.5 w-3.5" />
                                    Pilih PDFF
                                  </Button>}
                                </div>
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                      </div>
                    )}

                    {!isNewOrder && (
                    <Section title="Identitas kode produksi">
                      <div className="grid gap-3.5 sm:grid-cols-2">
                        <Field label="Kode produksi" required>
                          <FormField control={form.control} name="productionCode" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                {/* Read-only: nilainya ditentukan server, bukan diketik. */}
                                <Input
                                  {...field}
                                  readOnly
                                  placeholder={
                                    composingCode
                                      ? 'Menyusun kode…'
                                      : field.value
                                        ? ''
                                        : 'Pilih client terlebih dahulu'
                                  }
                                  data-compact-input
                                  className={`h-8 bg-background text-[13px] font-normal text-foreground ${T_CODE}`}
                                />
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Kode produksi client" required={requiresPdff(watchedBrand)}>
                          <FormField control={form.control} name="clientProductionCode" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    {...field}
                                    disabled={readOnly}
                                    readOnly={identityLocked}
                                    placeholder="Pilih PDFF atau isi kode manual"
                                    data-compact-input
                                    className={`h-8 flex-1 text-[13px] font-normal ${T_CODE}`}
                                  />
                                  {isNewOrder && <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={readOnly || saving}
                                    onClick={() => setPickerOpen(true)}
                                    title="Ambil kode produksi dari POS client"
                                    className="h-8 shrink-0 px-2.5 text-[12px]"
                                  >
                                    <CloudDownload className="h-3.5 w-3.5" />
                                    Pilih PDFF
                                  </Button>}
                                </div>
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Client" required>
                          <FormField control={form.control} name="brand" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                <ClientCombobox
                                  id="order-entry-client"
                                  value={field.value}
                                  onChange={changeClient}
                                  disabled={readOnly || saving || Boolean(detail)}
                                />
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Product ID" required={requiresPdff(watchedBrand)}>
                          <FormField control={form.control} name="productId" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                <Input
                                  {...field}
                                  disabled={readOnly}
                                  readOnly={identityLocked}
                                  placeholder="Product ID"
                                  data-compact-input
                                  className="h-8 text-[13px] font-normal"
                                  onBlur={() => {
                                    field.onBlur();
                                    if (!identityLocked && watchedBrand) void refreshProductionCode(watchedBrand, selectedSample?.sampleCode ?? null);
                                  }}
                                />
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Product" required>
                          <FormField control={form.control} name="product" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl><Input {...field} disabled={readOnly} readOnly={identityLocked || sampleBacked} placeholder="Product" data-compact-input className="h-8 text-[13px] font-normal" /></FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                      </div>

                      {detail?.preparation?.snapshot && <div className="mt-3.5"><Field label="Sample"><Input readOnly value={detail.preparation.snapshot.sampleCode} /></Field></div>}
                      {canChooseSample && (
                        <div className="mt-3.5 space-y-2">
                          <Field label="Sample">
                            <Select value={sampleSelection?.requestId ?? ''} onValueChange={chooseSample} disabled={readOnly || !clientId || sampleLoading}>
                              <SelectTrigger aria-label="Sample" aria-required={isNewOrder}><SelectValue placeholder={sampleLoading ? 'Memuat sample…' : isNewOrder ? 'Pilih sample (wajib)' : 'Pilih sample client'} /></SelectTrigger>
                              <SelectContent>{matchingSamples.map(sample => <SelectItem key={sample.id} value={sample.id}>{sample.attempts.find(attempt => attempt.id === sample.activeAttemptId)?.sampleCode ?? sample.sampleCode}</SelectItem>)}</SelectContent>
                            </Select>
                          </Field>
                          {clientId && !sampleLoading && !sampleError && matchingSamples.length === 0 && (
                            <div role="status" className="max-h-24 overflow-y-auto text-xs text-slate-600">
                              {product.trim() && productSamples.length > 0
                                ? productSamples.map(sample => <p key={sample.id}>{sampleBlocker(sample)}</p>)
                                : !sampleCursor && product.trim()
                                  ? `Tidak ada workcode Sampling untuk ${watchedBrand} · ${product.trim()}${watchedProductId ? ` (${watchedProductId})` : ''}. Periksa nama produk atau buat Sample di Sampling.`
                                  : 'Belum ada sample yang memenuhi syarat pada halaman ini.'}
                            </div>
                          )}
                          {sampleError && <p role="alert" className="text-xs text-rose-600">{sampleError}</p>}
                          {clientId && (sampleCursor || sampleError) && <Button type="button" variant="outline" size="sm" disabled={sampleLoading || readOnly} onClick={() => void loadSamplePage(clientId, sampleCursor, sampleLoadGeneration.current)}>{sampleError ? 'Coba muat sample lagi' : 'Muat sample berikutnya'}</Button>}
                        </div>
                      )}
                    </Section>
                    )}

                    <Section
                      title="Variasi warna dan size"
                      action={!readOnly && !structureLocked ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-[11px]"
                          onClick={() => variationFields.append({ color: '', size: '' })}
                        >
                          <Plus className="h-3.5 w-3.5" /> Tambah variasi
                        </Button>
                      ) : null}
                    >
                      {!embedded && structureLocked && (
                        <Alert className="mb-3.5 border-amber-200 bg-amber-50 py-3 text-amber-900">
                          <LockKeyhole className="h-4 w-4" />
                          <AlertTitle className="text-[13px]">Struktur variasi dikunci</AlertTitle>
                          <AlertDescription className="text-[12px]">
                            Order sudah di-Pull. Warna dan size tidak dapat diubah.
                          </AlertDescription>
                        </Alert>
                      )}

                      {/* Tabel variasi memakai sistem tabel bersama
                          (src/lib/tableStyles.ts) supaya seragam dengan tabel
                          di seluruh aplikasi, bukan gaya sendiri. Ukuran
                          dirapatkan karena ini tabel di dalam dialog. */}
                      <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
                        <Table className={BOM_TABLE}>
                          <TableHeader><TableRow>
                            <TableHead className={cn( 'w-10 px-2 text-center')}>No</TableHead>
                            <TableHead className={cn( 'w-16 px-2 text-center')}>Foto</TableHead>
                            <TableHead className={cn( 'text-left')}>Warna</TableHead>
                            <TableHead className={cn( 'text-left')}>Size</TableHead>
                            <TableHead className={cn( 'text-left')}>Qty Planning</TableHead>
                            {/* Kolom "Quantity" dihapus dari sini — permintaan
                                user (verbatim): "pada saat Create New Order di
                                Order Entry, kOlOm quantity harusnya dihapus
                                aja". Qty datang dari POS client, bukan diketik
                                konveksi, jadi tidak ada input-nya di form ini.
                                Angka yang sudah tersimpan tetap tampil di
                                kolom "Qty Diterima Client" pada Production
                                Monitoring. */}
                            {!isNewOrder && <TableHead className={cn( 'hidden text-left md:table-cell')}>Variation ID</TableHead>}
                          </TableRow></TableHeader>
                          <TableBody>
                            {variationFields.fields.map((field, index) => {
                              const variation = watchedVariations[index];
                              // Kunci baris = warna::size, identitas yang sama
                              // dengan yang dipakai SQL untuk menahan id.
                              // Konsekuensinya: mengganti warna/size sebuah
                              // baris melepaskan foto yang menempel di baris
                              // itu — sama seperti SQL yang memperlakukannya
                              // sebagai variasi baru.
                              const photoKey = variationCombinationKey({
                                color: variation?.color ?? '',
                                size: variation?.size ?? '',
                              });
                              const pendingPhoto = variationPhotos[photoKey];
                              const savedPhoto = savedVariationIds.get(photoKey);
                              const photoRemoved = Boolean(removedVariationPhotos[photoKey]);
                              const savedPhotoUrl = photoRemoved
                                ? null
                                : productPhotoUrl(savedPhoto?.photoPath);
                              const thumbUrl = pendingPhoto?.previewUrl ?? savedPhotoUrl;
                              const canEditPhoto = !readOnly;

                              return (
                                <TableRow key={field.id}>
                                  <TableCell className={cn( 'px-2 text-center text-[12px] text-muted-foreground')}>{index + 1}</TableCell>
                                  <TableCell className={cn( 'px-2')}>
                                    <div className="flex justify-center">
                                      {thumbUrl ? (
                                        <div className="relative h-10 w-10 shrink-0">
                                          <img
                                            src={thumbUrl}
                                            alt={`Foto variasi ${index + 1}`}
                                            className="h-10 w-10 rounded-md border border-gray-200 object-cover"
                                          />
                                          {canEditPhoto && (
                                            <button
                                              type="button"
                                              onClick={() => markVariationPhotoRemoved(photoKey)}
                                              title="Hapus foto variasi"
                                              aria-label={`Hapus foto variasi ${index + 1}`}
                                              className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-white shadow-sm transition-colors hover:bg-rose-700"
                                            >
                                              <X className="h-2.5 w-2.5" />
                                            </button>
                                          )}
                                        </div>
                                      ) : canEditPhoto ? (
                                        <SamplingMediaField
                                          compact
                                          id={`variation-photo-${index}`}
                                          label={`Foto variasi ${index + 1}`}
                                          title="Unggah foto variasi"
                                          photosOnly
                                          accept="image/*"
                                          onChange={(event) => handleVariationPhotoSelected(photoKey, event)}
                                        />
                                      ) : (
                                        <span className="text-[12px] text-muted-foreground">—</span>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell className="px-3 py-1.5">
                                    <FormField control={form.control} name={`variations.${index}.color`} render={({ field: input }) => (
                                      <FormItem className="gap-1">
                                        <FormControl><Input {...input} readOnly={readOnly || structureLocked} placeholder="Black" className="h-8 bg-background text-[13px] text-foreground" /></FormControl>
                                        <FormMessage className="text-[11px]" />
                                      </FormItem>
                                    )} />
                                  </TableCell>
                                  <TableCell className="px-3 py-1.5">
                                    <div className="flex items-start gap-2">
                                      <FormField control={form.control} name={`variations.${index}.size`} render={({ field: input }) => (
                                        <FormItem className="min-w-0 flex-1 gap-1">
                                          <FormControl><Input {...input} readOnly={readOnly || structureLocked} placeholder="M" className="h-8 bg-background text-[13px] text-foreground" /></FormControl>
                                          <FormMessage className="text-[11px]" />
                                        </FormItem>
                                      )} />
                                      {!readOnly && !structureLocked && variationFields.fields.length > 1 && (
                                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => variationFields.remove(index)} aria-label={`Hapus variasi ${index + 1}`}>
                                          <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                        </Button>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell className="px-3 py-1.5">
                                    <FormField control={form.control} name={`variations.${index}.plannedQuantity`} render={({ field: input }) => (
                                      <FormItem className="gap-1"><FormControl><Input type="number" min={1} step={1} aria-label={`Qty rencana variasi ${index + 1}`} value={input.value ?? ''} onChange={event => input.onChange(event.target.value === '' ? undefined : Number(event.target.value))} disabled={readOnly} className="h-8 w-28 text-[13px]" /></FormControl><FormMessage className="text-[11px]" />
                                        {input.value != null && (!Number.isSafeInteger(input.value) || input.value <= 0) && (
                                          <p role="status" className="max-w-[140px] text-[11px] text-destructive">Qty Planning harus bilangan bulat lebih dari 0.</p>
                                        )}
                                      </FormItem>
                                    )} />
                                  </TableCell>
                                  {/* Sel input Quantity dihapus — lihat catatan
                                      pada <th> di atas. */}
                                  {!isNewOrder && (
                                  <TableCell className="hidden max-w-[240px] truncate px-3 py-1.5 text-[12px] text-slate-500 md:table-cell">
                                    {buildVariationId(watchedProductId.trim() || presentationCode, variation?.color ?? '', variation?.size ?? '') || '—'}
                                  </TableCell>
                                  )}
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table></CardContent></Card>
                      {form.formState.errors.variations?.root?.message && (
                        <p className="mt-2 text-[12px] text-red-600">{form.formState.errors.variations.root.message}</p>
                      )}
                      {isNewOrder && (
                        <div className="mt-2 flex items-center justify-between gap-2 text-[12px]">
                          <span className="text-slate-500">{variationFields.fields.length} variasi</span>
                          <strong className="text-slate-700">
                            Total {watchedVariations.reduce((sum, variation) => sum + (Number(variation.plannedQuantity) || 0), 0).toLocaleString('id-ID')} pcs
                          </strong>
                        </div>
                      )}
                    </Section>

                    

                    {variationIssue && (
                      <p role="status" className="text-[12px] text-amber-700">{variationIssue}</p>
                    )}

                    {!isNewOrder && (
                    <Section
                      title="Sumber material"
                      action={sourcingEditable ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-[11px]"
                          disabled={sourcingBusy}
                          onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
                        >
                          <Plus className="h-3.5 w-3.5" /> Tambah material lain
                        </Button>
                      ) : null}
                    >
                      <div className="space-y-3">
                        {sourcingLoading ? (
                          <p className="text-[12px] text-slate-500">
                            <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Memuat material…
                          </p>
                        ) : (
                          <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
                            <datalist id="shipment-units">
                              {['pax', 'roll', 'pcs', 'pack', 'm', 'yard', 'kg', 'lembar'].map(unit => <option key={unit} value={unit} />)}
                            </datalist>
                            <Table className={`${BOM_TABLE} min-w-[940px] table-fixed [&_td]:px-2 [&_th]:px-2 [&_td]:[overflow-wrap:anywhere]`}>
                              <TableHeader><TableRow>
                                <TableHead>Material</TableHead>
                                <TableHead className="w-[13%]">Kategori</TableHead>
                                <TableHead className="w-[150px] !text-right">Qty/pcs</TableHead>
                                <TableHead className="w-[13%] !text-right">Kebutuhan</TableHead>
                                <TableHead className="w-[128px]">Penyedia</TableHead>
                                <TableHead className="w-[12%] !text-right">Qty Kirim</TableHead>
                                <TableHead className="w-[112px]">Satuan Kirim</TableHead>
                                {sourcingEditable && <TableHead className="w-12 !text-right">Aksi</TableHead>}
                              </TableRow></TableHeader>
                              <TableBody>
                                {sourcingRows.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={sourcingEditable ? 8 : 7} className="text-[12px] text-slate-500">
                                      {sourcingEditable ? (
                                        <span className="flex flex-wrap items-center justify-center gap-2">
                                          Belum ada material pada BOM order ini.
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-7 px-2.5 text-[11px]"
                                            disabled={sourcingBusy}
                                            onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
                                          >
                                            <Plus className="h-3.5 w-3.5" /> Tambah material
                                          </Button>
                                        </span>
                                      ) : (
                                        <span className="block text-center">Belum ada material pada BOM order ini.</span>
                                      )}
                                    </TableCell>
                                  </TableRow>
                                )}
                                {sourcingRows.map((row, index) => {
                                  const isClient = row.providedBy === 'CLIENT';
                                  const rowLabel = index + 1;
                                  const rates = sizes.map(size => ({ size, qtyPerPiece: rateForSize(row, size) }));
                                  const needed = row.sizeRates
                                    ? sizedRequirement(rates, watchedVariations)
                                    : materialRequirement(row.qtyPerPiece, materialPlan);
                                  return (
                                    <TableRow key={row.key}>
                                      <TableCell>
                                        {sourcingEditable && row.manual ? (
                                          <Input
                                            aria-label={`Material ${rowLabel}`}
                                            value={row.materialId}
                                            disabled={sourcingBusy}
                                            placeholder="ID material"
                                            className="h-8 text-[13px]"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { materialId: event.target.value }))}
                                          />
                                        ) : (row.materialId || '—')}
                                      </TableCell>
                                      <TableCell className="text-[12px] text-slate-600">
                                        {sourcingEditable && row.manual ? (
                                          <Input
                                            aria-label={`Kategori material ${rowLabel}`}
                                            value={row.category}
                                            disabled={sourcingBusy}
                                            placeholder="fabric / accessories"
                                            className="h-8 text-[12px]"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { category: event.target.value }))}
                                          />
                                        ) : (row.category || '—')}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {sourcingEditable && <Select value={row.sizeRates ? 'sized' : 'shared'} disabled={sourcingBusy}
                                          onValueChange={mode => setSourcingRows(rows => updateSourcingRow(rows, row.key, {
                                            sizeRates: mode === 'sized' ? [] : undefined,
                                          }))}>
                                          <SelectTrigger className="mb-1 h-8 text-xs" aria-label={`Berlaku untuk material ${rowLabel}`}><SelectValue /></SelectTrigger>
                                          <SelectContent>
                                            <SelectItem value="shared">Semua size</SelectItem>
                                            <SelectItem value="sized">Per size</SelectItem>
                                          </SelectContent>
                                        </Select>}
                                        {row.sizeRates ? <div className="space-y-1">
                                          {rates.map(({ size, qtyPerPiece }) => <label key={size} className="flex items-center justify-between gap-1">
                                            <span>{size}</span>
                                            {sourcingEditable ? <Input inputMode="decimal" aria-label={`Qty per pcs material ${rowLabel} size ${size}`}
                                              value={qtyPerPiece} placeholder="—" disabled={sourcingBusy}
                                              className="min-w-0 flex-1 px-2 text-right text-xs tabular-nums md:text-xs"
                                              onChange={event => {
                                                const next = event.target.value;
                                                setSourcingRows(rows => rows.map(item => item.key !== row.key ? item : {
                                                  ...item, sizeRates: [...(item.sizeRates ?? []).filter(rate => rate.size !== size), { size, qtyPerPiece: next }],
                                                }));
                                              }} /> : <span>{qtyPerPiece || '—'}</span>}
                                          </label>)}
                                        </div> : sourcingEditable ? (
                                          <Input
                                            aria-label={`Qty per pcs material ${rowLabel}`}
                                            inputMode="decimal"
                                            value={row.qtyPerPiece}
                                            placeholder="—"
                                            disabled={sourcingBusy}
                                            className="px-2 text-right text-xs tabular-nums md:text-xs"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { qtyPerPiece: event.target.value }))}
                                          />
                                        ) : (row.qtyPerPiece || '—')}
                                      </TableCell>
                                      <TableCell className="text-right tabular-nums">
                                        <div className="flex items-center justify-end gap-1">
                                          <span>{needed}</span>
                                          {sourcingEditable && row.manual ? (
                                            <Input aria-label={`Satuan BOM material ${rowLabel}`} placeholder="Unit"
                                              className="max-w-14 px-1 text-xs md:text-xs" value={row.unit} disabled={sourcingBusy}
                                              onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { unit: event.target.value }))} />
                                          ) : <span>{row.unit}</span>}
                                        </div>
                                      </TableCell>
                                      <TableCell>
                                        {sourcingEditable ? (
                                          <Select
                                            value={row.providedBy}
                                            disabled={sourcingBusy}
                                            onValueChange={(value) => setSourcingRows(rows => updateSourcingRow(rows, row.key, {
                                              providedBy: value as MaterialProvidedBy,
                                              // Harga milik konveksi; pindah ke client mengosongkannya.
                                              ...(value === 'CLIENT' ? { unitPrice: '' } : {}),
                                              // Qty Kirim hanya untuk material yang dikirim client.
                                              ...(value === 'KONVEKSI' ? {
                                                shippedQty: '', shippedUnit: '',
                                                unitPrice: row.unitPrice || catalogPriceText(catalogPrices, row.materialId),
                                              } : {}),
                                            }))}
                                          >
                                            <SelectTrigger aria-label={`Disediakan oleh material ${rowLabel}`} className="h-8 text-[12px]" aria-required>
                                              <SelectValue placeholder="Pilih penyedia" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="CLIENT">Client</SelectItem>
                                              <SelectItem value="KONVEKSI">Konveksi</SelectItem>
                                            </SelectContent>
                                          </Select>
                                        ) : (isClient ? 'Client' : row.providedBy === 'KONVEKSI' ? 'Konveksi' : '—')}
                                      </TableCell>
                                      <TableCell className="text-right tabular-nums">
                                        {sourcingEditable ? (
                                          <Input aria-label={`Qty Kirim material ${rowLabel}`} inputMode="decimal"
                                            className="px-2 text-right text-xs tabular-nums md:text-xs" value={isClient ? row.shippedQty : ''}
                                            disabled={sourcingBusy || !isClient} placeholder="—"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { shippedQty: event.target.value }))} />
                                        ) : (isClient ? (row.shippedQty || '—') : '—')}
                                      </TableCell>
                                      <TableCell>
                                        {sourcingEditable ? (
                                          <Input aria-label={`Satuan Kirim material ${rowLabel}`} list="shipment-units" maxLength={50}
                                            className="px-2 text-xs md:text-xs" value={isClient ? row.shippedUnit : ''} disabled={sourcingBusy || !isClient} placeholder="—"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { shippedUnit: event.target.value }))} />
                                        ) : (isClient ? (row.shippedUnit || '—') : '—')}
                                      </TableCell>
                                      {sourcingEditable && (
                                        <TableCell className="text-right">
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8"
                                            disabled={sourcingBusy}
                                            aria-label={`Hapus material ${rowLabel}`}
                                            onClick={() => setSourcingRows(rows => removeSourcingRow(rows, row.key))}
                                          >
                                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                          </Button>
                                        </TableCell>
                                      )}
                                    </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </CardContent></Card>
                        )}
                        {sourcingEditable && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 w-full text-[12px]"
                            disabled={sourcingBusy}
                            onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
                          >
                            <Plus className="h-3.5 w-3.5" /> Tambah material lain
                          </Button>
                        )}
                        {(sourcingIssue || sourcingError) && <p role="alert" className="text-[12px] text-rose-600">{sourcingIssue || sourcingError}</p>}
                      </div>
                    </Section>
                    )}

                    {readOnly && !embedded && detail?.editBlockReason && (
                      <Alert className="border-slate-200 bg-slate-50 py-3">
                        <LockKeyhole className="h-4 w-4" />
                        <AlertTitle className="text-[13px]">Hanya bisa dilihat</AlertTitle>
                        <AlertDescription className="text-[12px]">{detail.editBlockReason}</AlertDescription>
                      </Alert>
                    )}
                  </div>
                )}
                  </div>
                </div>

                {(!embedded || !readOnly || pendingStart || saveUnverified) && <footer className={cn('shrink-0 border-t border-gray-200 bg-white py-3', embedded ? 'px-4' : 'px-5 sm:px-6')}>
              <div className={cn('flex w-full justify-end', !embedded && 'mx-auto max-w-5xl')}>
                <div className="flex items-center justify-end gap-2">
                  {(!embedded || !readOnly) && <Button type="button" variant="outline" className="h-8 px-4 text-[13px]" onClick={() => onOpenChange(false)} disabled={saving || uploadingPhoto}>
                    {readOnly ? 'Tutup' : 'Batal'}
                  </Button>}
                  {pendingStart ? (
                    <Button type="button" onClick={() => void retryStart()} disabled={saving}>
                      {saving ? 'Memulai produksi…' : 'Coba lagi masuk produksi'}
                    </Button>
                  ) : (!readOnly || saveUnverified) && (
                    <Button type={saveUnverified ? 'button' : 'submit'} onClick={saveUnverified ? () => void submit(form.getValues()) : undefined} className="h-8 px-4 text-[13px]" disabled={saving || uploadingPhoto || loading || composingCode || sourcingLoading || missingSample || Boolean(variationIssue) || (!!sourcingIssue && !saveUnverified)}>
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      {saving ? 'Menyimpan…' : saveUnverified ? 'Coba lagi simpan intent asli' : effectiveMode === 'create' ? 'Simpan Order' : sourcingEditable ? 'Submit' : 'Simpan perubahan'}
                    </Button>
                  )}
                </div>
              </div>
            </footer>}
              </div>

              {isNewOrder && (
                <aside
                  aria-label="Pilih produk"
                  className="order-1 flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-gray-200 bg-white md:order-2 md:border-b-0 md:border-l"
                >
                  <OrderProductGallery
                    items={namedProducts}
                    selectedId={selectedProductId ?? null}
                    onSelect={applyGalleryProduct}
                    disabled={readOnly || saving || galleryLoading}
                    loading={galleryLoading}
                  />
                </aside>
              )}
            </div>
          </form>
        </Form>
      </OrderContent>

      {pickerOpen && isNewOrder && <ClientProductionCodePicker onOpenChange={setPickerOpen} onSelect={choosePdff} />}
    </OrderShell>
  );
}

function orderEntryProductVersionLabel(product: Pick<OrderEntryProduct, 'version' | 'attempt'>): string {
  const parts: string[] = [];
  if (product.version != null) parts.push(`V${product.version}`);
  if (product.attempt != null) parts.push(`AT-${product.attempt}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

/**
 * Foto ringkasan produk V2.
 *
 * Path produk memakai bucket product-photos; foto attempt/design Sampling
 * memakai bucket dan resolver masing-masing. Tidak ada URL karangan bila
 * path tidak dikenal.
 */
function OrderProductSummaryPhoto({ path, alt }: { path: string | null; alt: string }) {
  const [resolved, setResolved] = useState<{ path: string; url: string | null } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path || !isSamplingMediaPath(path)) return;
    let active = true;
    void resolveSamplingMediaUrl(path).catch(() => null).then(url => {
      if (active) setResolved({ path, url });
    });
    return () => { active = false; };
  }, [path]);

  const src = path
    ? isSamplingMediaPath(path)
      ? (resolved?.path === path ? resolved.url : null)
      : isSamplingRequestMediaPath(path)
        ? samplingRequestMediaUrl(path)
        : productPhotoUrl(path)
    : null;

  if (!src || failed) {
    return (
      <div aria-hidden="true" className="grid h-[104px] w-[84px] shrink-0 place-items-center rounded-lg bg-slate-100 text-muted-foreground">
        <Shirt className="h-8 w-8" strokeWidth={1.25} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className="h-[104px] w-[84px] shrink-0 rounded-lg border border-gray-200 object-cover"
    />
  );
}

function OrderShell({ embedded, children, ...props }: React.ComponentProps<typeof Dialog> & { embedded: boolean }) {
  return embedded ? <>{children}</> : <Dialog {...props}>{children}</Dialog>;
}

function OrderContent({ embedded, children, ...props }: React.ComponentProps<typeof DialogContent> & { embedded: boolean }) {
  return embedded
    ? <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    : <DialogContent {...props}>{children}</DialogContent>;
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-2.5">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-slate-700">{title}</h3>
          {description && <p className="mt-0.5 text-[12px] text-slate-500">{description}</p>}
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Field({
  label,
  required,
  optional,
  children,
}: {
  label: string;
  required?: boolean;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <FormLabelStatic required={required} optional={optional}>{label}</FormLabelStatic>
      {children}
    </div>
  );
}

function FormLabelStatic({ required, optional, children }: { required?: boolean; optional?: boolean; children: ReactNode }) {
  return (
    <p className="mb-1 text-[12px] text-slate-500">
      {children}
      {optional && <span className="text-muted-foreground"> (opsional)</span>}
      {required && <span className="sr-only"> (wajib diisi)</span>}
    </p>
  );
}