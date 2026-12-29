import { supabase } from '@/lib/supabase';
import { fetchOrderPriceByProductionOrderId } from '@/services/orderPricing';
import {
  billingTypeCode,
  buildInvoiceCode,
} from '@/lib/invoiceCode';
import { resolveClientByBrand } from '@/services/registerClient';
import { formatMonthYear } from '@/lib/monthYear';
import { computeInvoiceFinancials } from '@/lib/invoiceCompute';
import { SAMPLE_PRODUCTION_QTY_THRESHOLD } from '@/lib/autoInvoice';
import {
  checkGroupInvoiceReadiness,
  deriveBillingTypeForGroup,
  invoiceBlockedReason,
  type ProductionCodeVariation,
} from '@/lib/invoiceGrouping';
import {
  fetchInvoiceByProductionOrderId,
  fetchMaxSequenceNumber,
  createInvoiceAuto,
} from '@/services/invoices';
import { deriveStatus, isProductionInvoiced } from '@/lib/productionStatus';
import type { WorkOrder, InvoiceRow } from '@/types/pipeline';

export interface TransitionResult {
  workOrder: WorkOrder;
  invoiceCreated: boolean;
  invoice?: InvoiceRow;
}

function todayIso(): string {
  return new Date().toISOString().split('T')[0];
}

interface GroupWorkOrder {
  id: string;
  source_variation_id: string | null;
  brand: string;
  product_note: string;
  client_production_code: string | null;
}

/**
 * Muat seluruh variasi satu order produksi beserta total catatan tahapnya.
 * Variasi tanpa Work Order dan Work Order tanpa variasi ikut dikembalikan,
 * supaya keduanya menahan invoice dan bukan hilang dari hitungan.
 */
async function loadGroupVariations(
  productionOrderId: string,
): Promise<{ workOrders: GroupWorkOrder[]; variations: ProductionCodeVariation[] }> {
  const [variationsRes, workOrdersRes] = await Promise.all([
    supabase.from('production_order_variations').select('id').eq('production_order_id', productionOrderId),
    supabase
      .from('work_orders')
      .select('id, source_variation_id, brand, product_note, client_production_code')
      .eq('source_order_id', productionOrderId),
  ]);
  const error = variationsRes.error ?? workOrdersRes.error;
  if (error) throw error;

  const workOrders = (workOrdersRes.data ?? []) as GroupWorkOrder[];
  const variationIds = new Set(((variationsRes.data ?? []) as Array<{ id: string }>).map((row) => row.id));
  const linkedIds = new Set(workOrders.map((wo) => wo.source_variation_id));
  const variations: ProductionCodeVariation[] = await Promise.all(workOrders.map(async (wo) => ({
    variationId: wo.source_variation_id && variationIds.has(wo.source_variation_id) ? wo.source_variation_id : null,
    workOrderId: wo.id,
    ...await loadWorkOrderTotals(wo.id),
  })));
  for (const variationId of variationIds) {
    if (!linkedIds.has(variationId)) {
      variations.push({ variationId, workOrderId: null, cutting: 0, sewing: 0, finishing: 0 });
    }
  }
  return { workOrders, variations };
}

/**
 * Total ketiga tahap satu Work Order, dihitung dari tabel recordnya
 * masing-masing. Angka hilang/tidak valid dihitung 0.
 *
 * Dibuat sebagai satu tempat supaya aturan status tidak perlu tahu bentuk
 * tabelnya, dan supaya pemanggil tidak mengirim angka yang salah tahap.
 */
export interface WorkOrderTotals {
  cutting: number;
  sewing: number;
  finishing: number;
}

export async function loadWorkOrderTotals(workOrderId: string): Promise<WorkOrderTotals> {
  const [cuttingRes, sewingRes, finishingRes] = await Promise.all([
    supabase.from('cutting_records').select('total_cutting').eq('work_order_id', workOrderId),
    supabase.from('sewing_records').select('qty_selesai').eq('work_order_id', workOrderId),
    supabase.from('finishing_records').select('qty_finishing').eq('work_order_id', workOrderId),
  ]);
  const firstError = cuttingRes.error ?? sewingRes.error ?? finishingRes.error;
  if (firstError) throw firstError;

  const sum = (rows: unknown, key: string): number =>
    ((rows ?? []) as Array<Record<string, unknown>>).reduce(
      (total, row) => total + (Number(row[key]) || 0),
      0,
    );

  return {
    cutting: sum(cuttingRes.data, 'total_cutting'),
    sewing: sum(sewingRes.data, 'qty_selesai'),
    finishing: sum(finishingRes.data, 'qty_finishing'),
  };
}

/**
 * Hitung ulang status produksi satu Work Order dari **SELURUH laporannya**
 * (cutting, jahit, finishing), tulis bila berubah, lalu terbitkan invoice bila
 * seluruh variasi Kode Produksinya sudah selesai dijahit tanpa sisa.
 *
 * Dipanggil dari **kedua** form entri produksi (jahit, finishing), supaya
 * aturan "status diturunkan dari laporan" hanya ada di satu tempat.
 *
 * Status FINISHED ditulis setelah harga order dipastikan lengkap. Kalau harga
 * belum lengkap, WO tetap PROGRESS dan errornya dilempar.
 */
export async function syncWorkOrderStatus(workOrderId: string): Promise<TransitionResult> {
  const { data: currentWo, error: woErr } = await supabase
    .from('work_orders')
    .select('*')
    .eq('id', workOrderId)
    .single();
  if (woErr || !currentWo) throw woErr ?? new Error('WO not found');

  let wo = currentWo as Record<string, unknown>;
  const poId = (wo.source_order_id as string | null) ?? null;

  if (isProductionInvoiced(wo.prod_status, wo.invoice_status)) {
    return { workOrder: wo as unknown as WorkOrder, invoiceCreated: false };
  }

  // Status diturunkan dari SELURUH laporan, bukan dari tahap yang baru saja
  // diisi. WO yang sudah FINISHED tidak diturunkan lagi.
  if (wo.prod_status !== 'FINISHED') {
    const totals = await loadWorkOrderTotals(workOrderId);
    const nextStatus = deriveStatus(
      totals.cutting,
      totals.sewing,
      Number(wo.quantity) || 0,
      totals.finishing,
    );
    if (nextStatus === 'FINISHED') {
      if (!poId) throw new Error('Work Order tidak memiliki sumber Order Entry');
      if (!await loadBillablePrice(poId)) throw new Error('Harga Order Entry belum lengkap');
    }
    if (nextStatus !== wo.prod_status) {
      const { data: updated, error: updErr } = await supabase
        .from('work_orders')
        .update({ prod_status: nextStatus })
        .eq('id', workOrderId)
        .select()
        .single();
      if (updErr || !updated) throw updErr ?? new Error('update failed');
      wo = updated as Record<string, unknown>;
    }
  }

  const invoice = poId ? await ensureInvoiceForProductionOrder(poId) : null;
  return {
    workOrder: wo as unknown as WorkOrder,
    invoiceCreated: invoice !== null,
    invoice: invoice ?? undefined,
  };
}

/** Harga order yang sudah lengkap, atau null bila belum bisa dipakai menagih. */
async function loadBillablePrice(productionOrderId: string) {
  const price = await fetchOrderPriceByProductionOrderId(productionOrderId);
  return price?.complete && price.id && price.totalPerPiece > 0 ? price : null;
}

async function lookupInvoice(productionOrderId: string): Promise<InvoiceRow | null> {
  const { data, error } = await fetchInvoiceByProductionOrderId(productionOrderId);
  if (error) throw error;
  return data;
}

/**
 * Terbitkan invoice untuk satu Kode Produksi Konveksi bila sudah layak ditagih
 * dan belum ada invoice-nya. Mengembalikan invoice yang SUDAH ada (bukan null)
 * saat invoice-nya memang sudah terbit — supaya pemanggil tidak salah mengira
 * perlu membuat lagi.
 *
 * Satu invoice mencakup seluruh kode produksi: pcs = total cutting SEMUA
 * variasi, harga satuan = harga per pcs order. Sisa jahit hanya ditoleransi
 * bila `allowRemaining`, yaitu dari tombol Generate Invoice.
 */
export async function ensureInvoiceForProductionOrder(
  productionOrderId: string,
  { allowRemaining = false, report }: { allowRemaining?: boolean; report?: (reason: string) => void } = {},
): Promise<InvoiceRow | null> {
  // Sudah ada invoice untuk kode produksi ini? Jangan buat kedua.
  const existing = await lookupInvoice(productionOrderId);
  if (existing) return existing;

  // Belum siap BUKAN error: pemanggilnya bisa saja baru mencatat satu variasi
  // dari empat.
  const { workOrders, variations } = await loadGroupVariations(productionOrderId);
  const readiness = checkGroupInvoiceReadiness(variations, { allowRemaining });
  const blocked = invoiceBlockedReason(readiness);
  if (blocked) {
    report?.(blocked);
    return null;
  }

  const orderPrice = await loadBillablePrice(productionOrderId);
  if (!orderPrice) {
    report?.('harga belum lengkap.');
    return null;
  }

  // Identitas kode produksi + client sama untuk semua variasi, jadi WO mana pun
  // dalam grup bisa mewakili.
  const representative = workOrders[0];
  const { data: client, error: clientErr } = await resolveClientByBrand(representative.brand);
  if (clientErr) throw clientErr;
  if (!client) {
    // Gagal cepat: pengguna sedang menunggu invoice, jadi brand yang belum
    // terdaftar harus terlihat, bukan dilewati diam-diam.
    throw new Error(
      `Brand "${representative.brand}" belum terdaftar di Register Client. Tambahkan dulu di menu Contact → tab Client.`,
    );
  }

  const totalPcs = readiness.totalPcs;
  const billingType = deriveBillingTypeForGroup(totalPcs, SAMPLE_PRODUCTION_QTY_THRESHOLD);
  const billingTypeCodeValue = billingTypeCode(billingType);
  const invoiceDate = todayIso();
  const monthYear = formatMonthYear(invoiceDate);

  const { sequence: maxSeq, error: sequenceError } = await fetchMaxSequenceNumber();
  if (sequenceError) throw sequenceError;
  const invoiceCode = buildInvoiceCode({
    billingTypeCodeValue,
    clientCode: client.kodeClient,
    invoiceDate,
    sequence: maxSeq + 1,
  });

  const fin = computeInvoiceFinancials({
    pcsLinked: totalPcs,
    unitPrice: orderPrice.totalPerPiece,
    rateManpower: 0,
  });

  const invoiceInput: Omit<InvoiceRow, 'id' | 'createdAt' | 'updatedAt'> = {
    // `work_order_id` masih NOT NULL + UNIQUE di skema, jadi satu WO dari grup
    // ditunjuk sebagai wakil — bukan karena invoicenya milik WO itu, melainkan
    // karena kolomnya belum bisa dikosongkan tanpa memutus rilisan lama.
    workOrderId: representative.id,
    productionOrderId,
    orderPriceId: orderPrice.id,
    autoCreated: true,
    // Judul invoice: Kode Produksi Konveksi, dengan kode client sebagai
    // pendamping. Kolom `work_code` dipakai apa adanya (tanpa kolom baru)
    // supaya rilisan lama dan template yang sudah ada tetap bekerja.
    workCode: representative.product_note,
    clientProductionCode: representative.client_production_code,
    invoiceCode,
    invoiceDate,
    monthYear,
    clientName: client.namaClient,
    clientCode: client.kodeClient,
    billingType,
    billingTypeCodeValue,
    pcsLinked: totalPcs,
    unitPrice: orderPrice.totalPerPiece,
    totalAmount: fin.totalAmount,
    rateOperational: fin.rateOperational,
    totalIncomeManpower: fin.totalIncomeManpower,
    totalIncomeOperational: fin.totalIncomeOperational,
    financeValidation: 'Collect Payment',
  };

  const { data: createdInvoice, error: invErr } = await createInvoiceAuto(invoiceInput);
  if (invErr) {
    if ('code' in invErr && invErr.code === '23505') {
      const winner = await lookupInvoice(productionOrderId);
      // Nomor invoice juga bisa bentrok antar-order. Invoice lama hanya
      // cocok bila WO wakilnya termasuk variasi order yang sedang ditagih.
      if (winner && (winner.productionOrderId === productionOrderId ||
        (winner.productionOrderId === null && workOrders.some(({ id }) => id === winner.workOrderId)))) {
        return winner;
      }
    }
    throw invErr;
  }
  return createdInvoice ?? null;
}

/**
 * Tombol Generate Invoice: terbitkan invoice untuk setiap kode produksi yang
 * sudah layak ditagih tetapi belum punya invoice.
 *
 * Bekerja per **order produksi**, bukan per work order: mengulang per work
 * order akan memanggil `ensureInvoice…` berkali-kali untuk kode yang sama.
 * Calonnya order yang sudah punya catatan cutting, terbaru lebih dulu.
 */
export async function backfillMissingInvoices(report?: (reason: string) => void): Promise<number> {
  const [cuttingRes, workOrdersRes] = await Promise.all([
    supabase.from('cutting_records').select('work_order_id').gt('total_cutting', 0)
      .order('input_at', { ascending: false }),
    supabase.from('work_orders').select('id, source_order_id, product_note').not('source_order_id', 'is', null)
      .order('created_at', { ascending: false }),
  ]);
  const error = cuttingRes.error ?? workOrdersRes.error;
  if (error) throw error;

  const cut = new Set(((cuttingRes.data ?? []) as Array<{ work_order_id: string }>).map((row) => row.work_order_id));
  const candidates = new Map<string, string>();
  for (const row of (workOrdersRes.data ?? []) as Array<{ id: string; source_order_id: string; product_note: string }>) {
    if (cut.has(row.id)) candidates.set(row.source_order_id, row.product_note || row.source_order_id);
  }

  let created = 0;
  for (const [poId, code] of candidates) {
    try {
      const existing = await lookupInvoice(poId);
      if (existing) continue;
      const invoice = await ensureInvoiceForProductionOrder(poId, {
        allowRemaining: true,
        report: (reason) => report?.(`${code}: ${reason}`),
      });
      if (invoice) created += 1;
    } catch (err) {
      // Invoice lama tanpa tautan order hanya dikenali penjaga database.
      if ((err as { message?: string } | null)?.message === 'INVOICE_ALREADY_EXISTS') continue;
      // Satu kode produksi bermasalah tidak boleh menghentikan sisanya.
      report?.(`${code}: gagal memproses invoice. Coba lagi.`);
      console.error('[backfill] gagal untuk', poId, err);
    }
  }
  return created;
}
