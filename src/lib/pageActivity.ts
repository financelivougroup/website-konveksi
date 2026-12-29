import { sidebarModules } from '../data/navigation.ts';

const stages = ['cutting_records','sewing_records','finishing_records'];
const prices = ['production_order_prices','production_order_price_components','register_harga','kpi_price_versions'];
const clients = ['register_client','register_penjahit','vendors'];
const orders = ['production_orders','production_order_variations','work_orders'];
const receipts = ['receive_deliveries','production_material_receipt_lines'];
const targets = ['target_jahit','target_jahit_detail','target_biaya'];
const payments = ['invoices','invoice_payments','payments'];
const scopes: Record<string,string[]> = {
  'production-monitoring':[...orders,...stages,...prices,...receipts], 'order-entry':orders,'production-data':orders,
  'planning-produksi':['planning_produksi'], 'rekomendasi-jahit':['sewing_packages'], 'sewing-entry':['sewing_records'],
  'finishing-entry':['finishing_records'],'selesai-jahit':['selesai_jahit'],'register-jahit':['sewing_records'],
  'qr-operator':['qr_operator_batch_approvals','qr_operator_enrolled_orders',...stages],
  'receive-barang':receipts, delivery:['delivery_notes','delivery_items','delivery_closures','delivery_logistics'],
  'material-inventory':['material_lots','material_movements','material_counts'], 'register-material':['material_catalog'],
  'target-jahit':targets, 'laporan-target-jahit':[...targets,'bulan_status','kpi_price_versions','daftar_libur','sewing_records'],
  'daftar-libur':['daftar_libur'], 'register-harga':prices, 'master-product':['master_products'],
  pancake:['pancake_stock_items','pancake_products'],'stock-monitoring':['pancake_stock_items','master_products'],
  'kategori-biaya':['expense_categories'], contact:clients,'register-penjahit':['register_penjahit'],'register-client':['register_client'],vendor:['vendors'],
  'kas-kecil':['cash_month_balances','cash_topups'], 'mutasi-bank':['bank_mutation_imports'], rekonsiliasi:['bank_mutation_matches'],
  invoicing:payments, expense:['expense_entries','expense_approvals'],'profit-loss':[...payments,'expense_entries'],
  'complain-penalti':['complain_penalti'],sampling:['sampling_requests','sampling_attempts','sampling_bom_revisions','sampling_invoices'],
  'approval-center':['control_requests','material_counts','expense_approvals','production_orders'],
  'atur-akses':['dashboard_access_roles','dashboard_access_members','profiles'],
};
const labels = new Map(sidebarModules.flatMap(m => m.items.map(i => [i.id,i.label] as const)));
labels.set('approval-center','Approval Center'); labels.set('atur-akses','Atur Akses');
export function activityScope(view:string,role:string) {
  if ((role !== 'owner' && role !== 'finance') || !Object.hasOwn(scopes,view)) return null;
  return {title:labels.get(view) ?? view.split('-').map(w=>w[0].toUpperCase()+w.slice(1)).join(' '),entities:scopes[view]};
}

/** ID buatan sistem: UUID, `WO-9f18d95b`, `PO-7180a4ed/1`, atau nomor baris. Kode produksi `PO/…` bukan. */
export function isInternalId(value: unknown): boolean {
  return typeof value === 'string' && /^(?:\d+|(?:[A-Z]{2}-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[A-Z]{2}-[0-9a-f]{8}(?:\/\d+)?)$/i.test(value);
}

/** Referensi yang bisa dibaca; kosong bila server hanya punya ID-nya (mis. akun yang sudah dihapus). */
export function readableRef(row: { ref: string; label?: string | null }): string {
  return row.label || (isInternalId(row.ref) ? '' : row.ref);
}
