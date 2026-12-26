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
  const inventory = profile.role === 'inventory';
  const visible = approvals.filter(row => {
    if (!allowed(row.payload.staff_id, row.payload.sub_category_name)) return false;
    if (row.creatorId === profile.id) return true;
    return inventory && row.stage === 'RECEIVE' && row.receiptOnly === true;
  });
  const history = entries.filter(row => allowed(row.staffId, row.subCategoryName));
  if (!inventory) return { entries: history, approvals: visible };
  const ownPosted = new Set(visible.filter(row => row.stage === 'POSTED').map(row => row.id));
  return {
    // Legacy ledger records have no verified requester. Keep their history, not their attachments.
    entries: history.filter(row => !row.approvalId || ownPosted.has(row.approvalId)).map(row => row.approvalId ? row : {
      ...row, proofPath: null, proofUrl: null, proofPaymentPath: null, proofPaymentUrl: null,
    }),
    approvals: visible,
  };
}

export function canReviseRequest(row: ExpenseApproval, profile: Pick<Profile, 'id' | 'role'>) {
  if (row.receiptOnly || row.expenseId != null || profile.role === 'inventory') return false;
  if (row.stage === 'FINANCE') return profile.role === 'finance'; // Legacy validation, not direct revision.
  if (row.paymentName || row.receiveName || row.receiveDate) return false;
  if (row.stage === 'REVISION' && row.creatorId === profile.id) return true;
  // New requests are stored as REVIEW. Saving PAYMENT restarts owner review.
  return (profile.role === 'finance' || profile.role === 'owner')
    && (row.stage === 'REVIEW' || row.stage === 'REVISION' || row.stage === 'PAYMENT');
}

export function requestFields(approval: ExpenseApproval) {
  const p = approval.payload;
  return {
    categoryId: p.category_id, itemId: p.item_id, vendorId: p.vendor_id, staffId: p.staff_id,
    createdAt: approval.createdAt, inputBy: approval.createdBy, entryDate: p.entry_date,
    mainCategoryName: p.main_category_name, subCategoryName: p.sub_category_name, itemName: p.item_name,
    categoryPath: p.category_path, typeName: p.type_name, namaBarang: p.nama_barang, vendorName: p.vendor_name,
    quantity: Number(p.quantity), unitPrice: Number(p.unit_price), total: computeTotal(Number(p.quantity), Number(p.unit_price)),
    shippingAdmin: Number(p.shipping_admin), discountCashback: Number(p.discount_cashback), totalPayment: approvalTotal(p),
    flowTransaction: p.flow_transaction, invoiceNumber: p.invoice_number ?? null, pic: p.pic, note: p.note,
  };
}

/** Baris impor Excel tidak punya PIC; kolomnya berisi penanda impor, bukan nama orang. */
export function shownPic(pic: string): string {
  return pic === 'excel-import' ? '' : pic;
}

// Requests have string keys and cannot be passed to ledger-only APIs.
export function expenseList(entries: ExpenseEntry[], approvals: ExpenseApproval[], mine?: string) {
  const posted = new Set(entries.map(row => row.approvalId).filter(Boolean));
  const requests = new Map(approvals.map(row => [row.id, row]));
  const ledger = entries.flatMap(entry => {
    const approval = entry.approvalId ? requests.get(entry.approvalId) : undefined;
    if (mine && approval?.creatorId !== mine) return [];
    return [{ ...entry, pic: shownPic(entry.pic), stageLabel: stageNames.POSTED, approval: approval?.stage === 'POSTED' ? approval : undefined }];
  });
  const pending = approvals.flatMap(approval => {
    if (approval.stage === 'POSTED' || posted.has(approval.id) || (mine && approval.creatorId !== mine)) return [];
    return [{
      id: `request:${approval.id}`, approvalId: approval.id, approval, stageLabel: stageNames[approval.stage],
      ...requestFields(approval),
    }];
  });
  return [...pending, ...ledger].sort((a, b) => b.entryDate.localeCompare(a.entryDate)
    || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
