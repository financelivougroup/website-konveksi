import type { Profile } from './auth.ts';
import type { ExpenseEntry } from './expenseEntries.ts';
import type { ExpenseApproval } from '../services/expenseApprovals.ts';
import { approvalTotal, stageNames } from './expenseApproval.ts';
import { computeTotal } from './expenseTotals.ts';

// Never widen the service/RLS result, even when a previously privileged account changes role.
export function visibleExpenses(entries: ExpenseEntry[], approvals: ExpenseApproval[], profile: Pick<Profile, 'id' | 'orangId' | 'role'>) {
  if (profile.role === 'finance' || profile.role === 'owner') return { entries, approvals };
  const allowed = (staff: number | null, sub: string) => staff != null
    ? staff === profile.orangId : sub?.trim().toUpperCase() !== 'SALARY';
  return {
    entries: entries.filter(row => allowed(row.staffId, row.subCategoryName)),
    approvals: approvals.filter(row => row.creatorId === profile.id && allowed(row.payload.staff_id, row.payload.sub_category_name)),
  };
}

// Requests have string keys and cannot be passed to ledger-only APIs.
export function expenseList(entries: ExpenseEntry[], approvals: ExpenseApproval[], mine?: string) {
  const posted = new Set(entries.map(row => row.approvalId).filter(Boolean));
  const requests = new Map(approvals.map(row => [row.id, row]));
  const ledger = entries.flatMap(entry => {
    const approval = entry.approvalId ? requests.get(entry.approvalId) : undefined;
    if (mine && approval?.creatorId !== mine) return [];
    return [{ ...entry, stageLabel: stageNames.POSTED, approval: approval?.stage === 'POSTED' ? approval : undefined }];
  });
  const pending = approvals.flatMap(approval => {
    if (approval.stage === 'POSTED' || posted.has(approval.id) || (mine && approval.creatorId !== mine)) return [];
    const p = approval.payload;
    return [{
      id: `request:${approval.id}`, approvalId: approval.id, approval, stageLabel: stageNames[approval.stage],
      createdAt: approval.createdAt, inputBy: approval.createdBy, entryDate: p.entry_date,
      mainCategoryName: p.main_category_name, subCategoryName: p.sub_category_name, itemName: p.item_name,
      categoryPath: p.category_path, typeName: p.type_name, namaBarang: p.nama_barang, vendorName: p.vendor_name,
      quantity: Number(p.quantity), unitPrice: Number(p.unit_price), total: computeTotal(Number(p.quantity), Number(p.unit_price)),
      shippingAdmin: Number(p.shipping_admin), discountCashback: Number(p.discount_cashback), totalPayment: approvalTotal(p),
      flowTransaction: p.flow_transaction, pic: p.pic, note: p.note,
    }];
  });
  return [...pending, ...ledger].sort((a, b) => b.entryDate.localeCompare(a.entryDate)
    || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
