import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  CloudDownload,
  Loader2,
  LockKeyhole,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';

import { ClientCombobox } from '@/components/OrderEntry/ClientCombobox';
import { priceDraftIssue } from '@/lib/orderEntryPriceDraft';
import { ClientProductionCodePicker } from '@/components/OrderEntry/ClientProductionCodePicker';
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
import type { SamplingRequest, SamplingProductionSelection, SamplingBomLine } from '@/types/sampling';
import { cn } from '@/lib/utils';
import { EDIT_ANY_STAGE } from '@/lib/stageEditing';
import { T_CODE, BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent } from '@/components/ui/card';
import {
  emptyOrderEntryValues,
  hasDuplicateVariations,
  mergeOrderPriceComponents,
  orderEntryErrorMessage,
  orderEntryValuesFromDetail,
  totalOrderPrice,
  variationCombinationKey,
} from '@/lib/orderEntry';
import { buildVariationId } from '@/lib/workOrderIdentity';
import { productPhotoUrl } from '@/services/productPhotos';
import * as productionOrderSvc from '@/services/productionOrders';
import type { MaterialProvidedBy, MaterialSourcingRow } from '@/services/productionOrders';
import { fetchLastPrice } from '@/services/registerHarga';
import type {
  LastPriceMatch,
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

const componentSchema = z.object({
  id: z.string().optional(),
  key: z.enum([
    'potong',
    'jahit',
    'obras',
    'finishing',
    'operational',
    'material_basic',
    'margin',
    'jasa_pasang_kancing',
  ]),
  label: z.string(),
  value: z.number().int('Harga harus bilangan bulat').min(0, 'Harga tidak boleh negatif').nullable(),
  sortOrder: z.number().optional(),
});

const orderSchema = z.object({
  productionCode: z.string().trim().min(1, 'Kode produksi wajib diisi'),
  clientProductionCode: z.string(),
  productId: z.string().trim().min(1, 'Product ID wajib diisi'),
  product: z.string().trim().min(1, 'Product wajib diisi'),
  brand: z.string().trim().min(1, 'Client wajib diisi'),
  variations: z.array(variationSchema),
  components: z.array(componentSchema).length(8, 'Delapan komponen harga wajib tersedia'),
}).superRefine((value, context) => {
  if (hasDuplicateVariations(value.variations.filter(v => v.color && v.size))) {
    context.addIssue({
      code: 'custom',
      path: ['variations'],
      message: 'Kombinasi warna dan size tidak boleh duplikat',
    });
  }
  // A Request draft may be saved before any price is known: all-zero (or empty)
  // components mean "belum diisi", not "harga Rp0". Completeness is only
  // enforced once the user actually starts entering a price.
  const priceIssue = priceDraftIssue(value.components, totalOrderPrice(value.components));
  if (priceIssue) {
    context.addIssue({
      code: 'custom',
      path: ['components'],
      message: priceIssue,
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
 * Satu baris = satu material BOM: siapa penyedianya, harga satuan (hanya
 * Konveksi), dan — untuk material client — qty yang benar-benar diterima.
 * Angka disimpan sebagai teks karena input yang belum valid tidak boleh
 * dipaksa jadi 0; konversi dan penolakan terjadi saat baris dikirim.
 */
interface SourcingDraftRow {
  key: string;
  materialId: string;
  category: string;
  unit: string;
  qtyPerPiece: string;
  providedBy: MaterialProvidedBy;
  unitPrice: string;
  /** Baris tambahan buatan user: materialId boleh diketik. */
  manual: boolean;
}

let sourcingRowSequence = 0;

/** Default yang sama dengan server: fabric dari client, sisanya dari konveksi. */
function defaultMaterialProvidedBy(category: string): MaterialProvidedBy {
  return category.toLowerCase().includes('fabric') ? 'CLIENT' : 'KONVEKSI';
}

function newSourcingRow(seed: Partial<Omit<SourcingDraftRow, 'key'>> = {}): SourcingDraftRow {
  sourcingRowSequence += 1;
  return {
    key: `sourcing-row-${sourcingRowSequence}`,
    materialId: '',
    category: '',
    unit: '',
    qtyPerPiece: '',
    providedBy: 'KONVEKSI',
    unitPrice: '',
    manual: true,
    ...seed,
  };
}

/** Baris dari BOM sample yang dipilih, dipakai sebelum order baru punya id. */
function sourcingRowsFromBom(lines: readonly SamplingBomLine[]): SourcingDraftRow[] {
  return lines.map(line => newSourcingRow({
    materialId: line.materialId,
    category: line.category ?? '',
    unit: line.unit,
    qtyPerPiece: String(line.quantity),
    providedBy: defaultMaterialProvidedBy(line.category ?? ''),
    manual: false,
  }));
}

/** Sourcing rows as saved by the server; received qty lives in the Receive step. */
function sourcingRowsFromServer(rows: readonly MaterialSourcingRow[]): SourcingDraftRow[] {
  return rows.map((row) => newSourcingRow({
    materialId: row.materialId,
    category: row.category,
    unit: row.unit,
    qtyPerPiece: String(row.qtyPerPiece),
    providedBy: row.providedBy,
    unitPrice: row.unitPrice == null ? '' : String(row.unitPrice),
    manual: false,
  }));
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
 * `unitPrice` selalu null untuk CLIENT (input-nya memang disabled); untuk
 * KONVEKSI harga kosong berarti "belum diisi" dan dikirim sebagai null.
 */
function materialSourcingPayload(rows: readonly SourcingDraftRow[]): { rows: MaterialSourcingRow[]; error: string | null } {
  const payload: MaterialSourcingRow[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const materialId = row.materialId.trim();
    const unit = row.unit.trim();
    const qtyText = row.qtyPerPiece.trim();
    // Baris manual yang belum disentuh sama sekali tidak dikirim.
    if (!materialId && !unit && !qtyText) continue;
    if (!materialId) return { rows: [], error: `Material baris ${index + 1} wajib diisi` };
    if (seen.has(materialId)) return { rows: [], error: `Material baris ${index + 1} duplikat: ${materialId}` };
    seen.add(materialId);
    if (!unit) return { rows: [], error: `Satuan baris ${index + 1} wajib diisi` };
    const qtyPerPiece = Number(qtyText);
    if (!qtyText || !Number.isFinite(qtyPerPiece) || qtyPerPiece <= 0) {
      return { rows: [], error: `Qty/pcs baris ${index + 1} harus angka lebih dari 0` };
    }
    const priceText = row.providedBy === 'CLIENT' ? '' : row.unitPrice.trim();
    let unitPrice: number | null = null;
    if (priceText) {
      unitPrice = Number(priceText);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        return { rows: [], error: `Harga satuan baris ${index + 1} tidak boleh negatif` };
      }
    }
    payload.push({ materialId, category: row.category.trim(), unit, qtyPerPiece, providedBy: row.providedBy, unitPrice });
  }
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
  /**
   * Dialog "Ambil kode produksi client" dari POS client.
   *
   * Datanya masih fixture — keputusan user: **"UI dulu, API menyusul"**. Lihat
   * `ClientProductionCodePicker` untuk alasan lengkapnya (kredensial belum ada,
   * dan `api_key` Pancake dikirim sebagai query param sehingga wajib lewat
   * proxy server-side).
   */
  const [pickerOpen, setPickerOpen] = useState(false);

  // ===== Sumber material (step Request) =====
  // Satu tabel per-material: penyedia dan harga satuan (Konveksi). Penerimaan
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
  /** Sedang mencari harga produksi terakhir untuk Product ID yang diketik. */
  const [, setLookingUpPrice] = useState(false);
  /** Asal harga hasil auto-fill, untuk keterangan di bawah grid komponen. */
  const [, setPriceSource] = useState<LastPriceMatch | null>(null);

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
  const watchedBrand = form.watch('brand');
  const watchedProductId = form.watch('productId');
  const readOnly = saveUnverified || Boolean(pendingStart) || effectiveMode === 'view' || (!EDIT_ANY_STAGE && !detail?.canEdit && effectiveMode === 'edit');
  const structureLocked = detail?.structureLocked ?? false;
  /** Kode produksi hanya disusun untuk order baru; order lama mempertahankan kodenya. */
  const isNewOrder = effectiveMode === 'create' && !detail;

  const sampleBacked = isNewOrder || Boolean(sampleSelection) || Boolean(detail?.preparation?.snapshot);

  /**
   * Sumber material hanya boleh diubah saat order masih Request (atau sebelum
   * order baru disimpan) dan user memang boleh menulis. Penerimaan material
   * tidak lagi hidup di sini; step Receive memilikinya.
   */
  const sourcingEditable = !readOnly && (EDIT_ANY_STAGE || isNewOrder || (sourcingStage === 'REQUEST' && detail?.canEdit === true));

  function eligibleSample(sample: SamplingRequest, identity: string): boolean {
    const attempt = sample.attempts.find(entry => entry.id === sample.activeAttemptId);
    return sample.clientId === identity && sample.stage === 'COMPLETED' && attempt?.stage === 'COMPLETED'
      && attempt.decision?.value === 'APPROVED' && Boolean(attempt.bomRevisions.at(-1)?.confirmation);
  }

  async function loadSamplePage(identity: string, afterRequestId: string | null, generation: number) {
    setSampleLoading(true);
    setSampleError(null);
    try {
      const result = await samplingSvc.list({ clientId: identity, stage: 'COMPLETED', afterRequestId, limit: 100 });
      if (generation !== sampleLoadGeneration.current) return;
      if (result.error) { setSampleError(result.error.message); return; }
      const eligible = result.data.items.filter(sample => eligibleSample(sample, identity));
      setSamples(current => afterRequestId ? [...current, ...eligible.filter(sample => !current.some(item => item.id === sample.id))] : eligible);
      setSampleCursor(result.data.nextRequestId);
    } catch (failure) {
      if (generation === sampleLoadGeneration.current) setSampleError(failure instanceof Error ? failure.message : 'Sample tidak dapat dimuat');
    } finally {
      if (generation === sampleLoadGeneration.current) setSampleLoading(false);
    }
  }

  function changeClientIdentity(identity: string | null) {
    const generation = ++sampleLoadGeneration.current;
    setClientId(identity);
    setSampleSelection(undefined);
    setSamples([]);
    setSampleCursor(null);
    setSampleLoading(false);
    setSampleError(identity ? null : 'ID client tidak aman; muat ulang data client sebelum memilih sample.');
    if (!isNewOrder) return;
    form.setValue('product', '');
    if (identity) void loadSamplePage(identity, null, generation);
  }

  function chooseSample(requestId: string) {
    const sample = samples.find(item => item.id === requestId);
    if (!sample || !clientId || !eligibleSample(sample, clientId)) return;
    const attempt = sample.attempts.find(item => item.id === sample.activeAttemptId)!;
    const bom = attempt.bomRevisions.at(-1)!;
    setSampleSelection({ clientId, requestId, attemptId: attempt.id, bomRevision: bom.revision });
    form.setValue('product', sample.product, { shouldValidate: true, shouldDirty: true });
    // Order baru belum punya id, jadi baris material disemai dari BOM sample
    // yang dipilih — default penyedia sama dengan yang diturunkan server.
    setSourcingRows(sourcingRowsFromBom(bom.lines));
  }

  /**
   * Susun kode produksi dari client yang dipilih.
   *
   * Dipanggil dari handler perubahan client, bukan dari efek: memanggil RPC di
   * dalam efek memicu render cascading dan dilarang aturan
   * `react-hooks/set-state-in-effect`. Nomor di sini hanya pratinjau — kode
   * yang berlaku ditentukan server saat menyimpan.
   */
  async function refreshProductionCode(brand: string) {
    if (!isNewOrder) return;
    setComposingCode(true);
    // Product ID ikut dikirim supaya pratinjau P/B memakai counter produk yang benar.
    const preview = await productionOrderSvc.previewProductionCode(brand, form.getValues('productId'));
    setComposingCode(false);
    form.setValue('productionCode', preview ?? '', { shouldValidate: true });
  }

  /**
   * Isi komponen harga dari produksi terakhir yang Product ID-nya sama.
   *
   * Dipanggil dari `onBlur` field Product ID dan dari tombol "Isi dari
   * produksi terakhir", bukan dari efek — alasannya sama dengan
   * `refreshProductionCode` di atas: memanggil RPC di dalam efek memicu render
   * cascading dan dilarang aturan `react-hooks/set-state-in-effect`.
   *
   * `force = false` (pemicu onBlur) hanya mengisi bila seluruh komponen masih
   * 0, supaya angka yang sudah diketik user tidak pernah tertimpa saat ia
   * mengganti Product ID. `force = true` (tombol) selalu mengisi.
   */
  async function fillPriceFromLastProduction(force: boolean) {
    if (readOnly) return;

    const values = form.getValues();
    const productId = values.productId.trim();
    const brand = values.brand.trim();
    const product = values.product.trim();
    if (!productId && !product) return;

    // Penjaga: jangan timpa harga yang sudah diisi, kecuali diminta lewat tombol.
    if (!force && totalOrderPrice(form.getValues('components')) !== 0) return;

    setLookingUpPrice(true);
    const { data } = await fetchLastPrice({
      productId,
      brand,
      product,
      excludeOrderId: effectiveMode === 'edit' ? orderId : null,
    });
    setLookingUpPrice(false);

    if (!data) {
      if (force) setPriceSource(null);
      return;
    }

    form.setValue('components', mergeOrderPriceComponents(data.components), {
      shouldValidate: true,
    });
    setPriceSource(data);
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
    let cancelled = false;
    const sampleGenerationRef = sampleLoadGeneration;
    sampleGenerationRef.current++;
    setClientId(null);
    setSamples([]);
    setSampleSelection(undefined);
    setSampleCursor(null);
    setSampleLoading(false);
    setSampleError(null);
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
      setPriceSource(null);
      return () => { sampleGenerationRef.current++; };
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
        setPriceSource(null);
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
              setSourcingRows(sourcingRowsFromServer(sourcingResult.data.rows));
            } else if (sourcingResult.error) {
              setSourcingError(sourcingResult.error.message);
            }
            const stage = stageResult.data?.[data.id];
            setSourcingStage(typeof stage === 'string' ? stage : null);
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
      resetPhotoState();
    };
  }, [form, mode, open, orderId, resetPhotoState]);

  /** Foto produk hanya dari sample/penyimpanan sebelumnya, tidak diunggah di sini. */
  const displayedPhotoUrl = productPhotoUrl(existingPhotoPath);
  const presentationProduct = form.watch('product');
  const presentationCode = form.watch('productionCode');
  const presentationClientCode = form.watch('clientProductionCode');
  useEffect(() => {
    onPresentationChange?.({ product: presentationProduct, brand: watchedBrand, productionCode: presentationCode, clientProductionCode: presentationClientCode, displayedPhotoUrl });
  }, [onPresentationChange, presentationProduct, watchedBrand, presentationCode, presentationClientCode, displayedPhotoUrl]);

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
    const parsed = materialSourcingPayload(sourcingRows);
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
      setPriceSource(null);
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

    if (!sampleSaveIntent.current && !detail && !sampleSelection) {
      setError('Pilih sample Completed dengan BOM terkonfirmasi sebelum menyimpan order baru.');
      return;
    }
    if (!sampleSaveIntent.current && values.variations.some(v => v.plannedQuantity != null && (!Number.isSafeInteger(v.plannedQuantity) || v.plannedQuantity <= 0))) {
      setError('Qty rencana produksi yang diisi harus bilangan bulat positif (bukan qty POS client).');
      return;
    }
    const retryingIntent = Boolean(sampleSaveIntent.current);
    const input: OrderEntrySaveInput = sampleSaveIntent.current ?? {
      sampleSelection: sampleSelection ? { ...sampleSelection } : undefined,
      ...(sampleSelection ? { actionKey: productionOrderSvc.newSampleOrderActionKey() } : {}),
      id: detail?.id ?? (effectiveMode === 'edit' ? orderId ?? undefined : undefined),
      productionCode: values.productionCode.trim(),
      clientProductionCode: values.clientProductionCode,
      productId: values.productId.trim(),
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
      components: values.components.filter(component => component.value != null).map((component) => ({
        key: component.key,
        value: component.value!,
      })),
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

    // Order sudah sah tersimpan. Sourcing tetap disimpan di sini; penerimaan
    // material client dicatat terpisah di step Receive. Bila sourcing gagal,
    // berhenti tanpa mengklaim submit selesai.
    const sourcingFailure = await persistMaterialSourcing(data.id);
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
          <form onSubmit={form.handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col bg-slate-50/60">
            <div className={cn('min-h-0 flex-1 overflow-y-auto', embedded ? 'p-4' : 'px-5 py-5 sm:px-6')}>
              <div className={cn('w-full', !embedded && 'mx-auto max-w-5xl')}>
                {error && (
                  <Alert variant="destructive" className="mb-4 bg-red-50 py-3">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-[13px]">Order belum dapat diproses</AlertTitle>
                    <AlertDescription className="text-[12px]">{error}</AlertDescription>
                  </Alert>
                )}

                {loading ? (
                  <div className="flex min-h-[320px] items-center justify-center text-[13px] text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Memuat detail order…
                  </div>
                ) : (
                  <div className="space-y-4">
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
                                  className={`h-8 bg-background text-[13px] text-foreground ${T_CODE}`}
                                />
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Kode produksi client">
                          <FormField control={form.control} name="clientProductionCode" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                {/* Masih bisa diketik manual — kode ini milik
                                    client, dan tidak semua client memakai POS
                                    yang sama. Tombol di sebelah kanan adalah
                                    jalan pintas untuk mengambilnya dari POS
                                    client (permintaan user: "harus ada tOmbOl
                                    buat ambil kde prduksi client yang dari
                                    external"). */}
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    {...field}
                                    disabled={readOnly}
                                    placeholder="Contoh: PDFF_LVU-PNT-02_B-00_PRDN"
                                    className={`h-8 flex-1 text-[13px] ${T_CODE}`}
                                  />
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={readOnly}
                                    onClick={() => setPickerOpen(true)}
                                    title="Ambil kode produksi dari POS client"
                                    className="h-8 shrink-0 px-2.5 text-[12px]"
                                  >
                                    <CloudDownload className="h-3.5 w-3.5" />
                                    Ambil
                                  </Button>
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
                                  onChange={(namaClient) => {
                                    field.onChange(namaClient);
                                    void refreshProductionCode(namaClient);
                                  }}
                                  onClientIdentityChange={isNewOrder ? changeClientIdentity : undefined}
                                  disabled={readOnly || Boolean(detail?.preparation?.snapshot)}
                                />
                              </FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                        <Field label="Product ID" required>
                          <FormField control={form.control} name="productId" render={({ field }) => (
                            <FormItem className="gap-1">
                              <FormControl>
                                <Input
                                  {...field}
                                  disabled={readOnly}
                                  placeholder="Contoh: LVU-TOP-06"
                                  className="h-8 text-[13px]"
                                  // Auto-fill saat fokus lepas, bukan saat
                                  // mengetik: mengetik akan memicu RPC per
                                  // karakter sebelum Product ID selesai.
                                  onBlur={() => {
                                    field.onBlur();
                                    void fillPriceFromLastProduction(false);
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
                              <FormControl><Input {...field} disabled={readOnly || sampleBacked} placeholder={isNewOrder ? "Terisi dari sample" : "Contoh: Mina Top"} className="h-8 text-[13px]" /></FormControl>
                              <FormMessage className="text-[11px]" />
                            </FormItem>
                          )} />
                        </Field>
                      </div>

                      {isNewOrder && (
                        <div className="mt-4 space-y-2 border-t border-gray-100 pt-3.5">
                          <Field label="Sample" required>
                            <Select value={sampleSelection?.requestId ?? ''} onValueChange={chooseSample} disabled={readOnly || !clientId || sampleLoading}>
                              <SelectTrigger aria-label="Sample"><SelectValue placeholder={sampleLoading ? 'Memuat sample…' : 'Pilih sample client'} /></SelectTrigger>
                              <SelectContent>{samples.map(sample => <SelectItem key={sample.id} value={sample.id}>{sample.sampleCode} — {sample.product}</SelectItem>)}</SelectContent>
                            </Select>
                          </Field>
                          {!clientId && <p className="text-xs text-slate-500">Pilih client untuk memuat sample yang memenuhi syarat.</p>}
                          {clientId && !sampleLoading && !sampleError && samples.length === 0 && <p className="text-xs text-slate-500">Belum ada sample Completed dengan approval dan BOM terkonfirmasi untuk client ini.</p>}
                          {sampleError && <p role="alert" className="text-xs text-rose-600">{sampleError}</p>}
                          {clientId && (sampleCursor || sampleError) && <Button type="button" variant="outline" size="sm" disabled={sampleLoading || readOnly} onClick={() => void loadSamplePage(clientId, sampleCursor, sampleLoadGeneration.current)}>{sampleError ? 'Coba muat sample lagi' : 'Muat sample berikutnya'}</Button>}
                        </div>
                      )}
                    </Section>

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
                            Order sudah di-Pull. Identitas dan harga masih dapat diedit selama belum ada progres, tetapi warna dan size tidak dapat diubah.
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
                            <TableHead className={cn( 'w-10 px-2 text-center')}>#</TableHead>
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
                            <TableHead className={cn( 'hidden text-left md:table-cell')}>Variation ID</TableHead>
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
                                  <TableCell className={cn( 'px-2 text-center text-[12px] text-slate-400')}>{index + 1}</TableCell>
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
                                        <span className="text-[12px] text-gray-300">—</span>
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
                                      <FormItem className="gap-1"><FormControl><Input type="number" min={1} step={1} aria-label={`Qty rencana variasi ${index + 1}`} value={input.value ?? ''} onChange={event => input.onChange(event.target.value === '' ? undefined : Number(event.target.value))} disabled={readOnly} className="h-8 w-28 text-[13px]" /></FormControl><FormMessage className="text-[11px]" /></FormItem>
                                    )} />
                                  </TableCell>
                                  {/* Sel input Quantity dihapus — lihat catatan
                                      pada <th> di atas. */}
                                  <TableCell className="hidden max-w-[240px] truncate px-3 py-1.5 text-[12px] text-slate-500 md:table-cell">
                                    {buildVariationId(watchedProductId, variation?.color ?? '', variation?.size ?? '') || '—'}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table></CardContent></Card>
                      {form.formState.errors.variations?.root?.message && (
                        <p className="mt-2 text-[12px] text-red-600">{form.formState.errors.variations.root.message}</p>
                      )}
                    </Section>

                    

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
                            <Table className={BOM_TABLE}>
                              <TableHeader><TableRow>
                                <TableHead>Material</TableHead>
                                <TableHead className="w-24">Kategori</TableHead>
                                <TableHead className="w-20 !text-right">Qty/pcs</TableHead>
                                <TableHead className="w-32">Penyedia</TableHead>
                                <TableHead className="w-28 !text-right">Harga</TableHead>
                                <TableHead className="w-16">Satuan</TableHead>
                                {sourcingEditable && <TableHead className="w-10 !text-right">Aksi</TableHead>}
                              </TableRow></TableHeader>
                              <TableBody>
                                {sourcingRows.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={sourcingEditable ? 7 : 6} className="text-[12px] text-slate-500">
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
                                        {sourcingEditable ? (
                                          <Input
                                            aria-label={`Qty per pcs material ${rowLabel}`}
                                            type="number"
                                            min={0}
                                            step="any"
                                            value={row.qtyPerPiece}
                                            disabled={sourcingBusy}
                                            className="ml-auto h-8 w-20 text-right text-[13px] tabular-nums"
                                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { qtyPerPiece: event.target.value }))}
                                          />
                                        ) : (row.qtyPerPiece || '—')}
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
                                            }))}
                                          >
                                            <SelectTrigger aria-label={`Disediakan oleh material ${rowLabel}`} className="h-8 text-[12px]">
                                              <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="CLIENT">Client</SelectItem>
                                              <SelectItem value="KONVEKSI">Konveksi</SelectItem>
                                            </SelectContent>
                                          </Select>
                                        ) : (isClient ? 'Client' : 'Konveksi')}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {sourcingEditable && !isClient ? (
                                          <div className="relative">
                                            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">Rp</span>
                                            <Input
                                              aria-label={`Harga satuan material ${rowLabel}`}
                                              type="number"
                                              min={0}
                                              step="any"
                                              value={row.unitPrice}
                                              disabled={sourcingBusy}
                                              placeholder="opsional"
                                              className="h-8 w-28 pl-7 text-right text-[13px] tabular-nums"
                                              onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { unitPrice: event.target.value }))}
                                            />
                                          </div>
                                        ) : isClient ? (
                                          <Input
                                            aria-label={`Harga satuan material ${rowLabel}`}
                                            value=""
                                            readOnly
                                            disabled
                                            placeholder="—"
                                            title="Harga satuan hanya untuk material Konveksi"
                                            className="ml-auto h-8 w-28 text-right text-[13px] tabular-nums"
                                          />
                                        ) : (row.unitPrice ? `Rp${row.unitPrice}` : '—')}
                                      </TableCell>
                                      <TableCell className="text-[12px] text-slate-600">{row.unit || '—'}</TableCell>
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
                        {sourcingError && <p role="alert" className="text-[12px] text-rose-600">{sourcingError}</p>}
                      </div>
                    </Section>

                    {detail?.editBlockReason && (
                      <Alert className="border-slate-200 bg-slate-50 py-3">
                        <LockKeyhole className="h-4 w-4" />
                        <AlertTitle className="text-[13px]">View only</AlertTitle>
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
                    <Button type={saveUnverified ? 'button' : 'submit'} onClick={saveUnverified ? () => void submit(form.getValues()) : undefined} className="h-8 px-4 text-[13px]" disabled={saving || uploadingPhoto || loading}>
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      {saving ? 'Menyimpan…' : saveUnverified ? 'Coba lagi simpan intent asli' : effectiveMode === 'create' ? 'Simpan Order' : 'Simpan perubahan'}
                    </Button>
                  )}
                </div>
              </div>
            </footer>}
          </form>
        </Form>
      </OrderContent>

      {/* Dialog pemilih kode produksi client dari POS client.
          Diletakkan di luar <Form> karena ia bukan bagian dari form: ia hanya
          menulis satu nilai ke field `clientProductionCode` saat user menekan
          "Pakai kode ini". Bentuknya dialog (bukan combobox di dalam form)
          supaya tidak menambah field Zod dan tidak ikut tervalidasi. */}
      <ClientProductionCodePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        clientName={watchedBrand}
        onSelect={(productNote) => {
          form.setValue('clientProductionCode', productNote, {
            shouldValidate: true,
            shouldDirty: true,
          });
          setPickerOpen(false);
        }}
      />
    </OrderShell>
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
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <FormLabelStatic required={required}>{label}</FormLabelStatic>
      {children}
    </div>
  );
}

function FormLabelStatic({ required, children }: { required?: boolean; children: ReactNode }) {
  return (
    <p className="mb-1 text-[12px] text-slate-500">
      {children}
      {required && <span className="sr-only"> (wajib diisi)</span>}
    </p>
  );
}
