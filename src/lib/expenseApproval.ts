import { childrenOf, type ExpenseCategory } from './expenseCategories.ts';
import type { ExpenseEntry } from './expenseEntries.ts';
import { computeTotalPayment } from './expenseTotals.ts';

export const approvalStages = ['REVISION', 'REVIEW', 'PAYMENT', 'RECEIVE', 'FINANCE'] as const;
export type ActiveStage = typeof approvalStages[number];
export type ApprovalStage = ActiveStage | 'POSTED' | 'REJECTED';
export const stageNames = {
  REVISION: 'Perlu Revisi', REVIEW: 'Review Approval', PAYMENT: 'Awaiting Payment', RECEIVE: 'Receive Confirmation',
  FINANCE: 'Finance Validate', POSTED: 'Posted', REJECTED: 'Rejected',
};
/** Warna status, sama di papan, tabel, dan detail. */
export const stageTones: Record<ApprovalStage, string> = {
  REVISION: 'rose', REVIEW: 'amber', PAYMENT: 'violet', RECEIVE: 'blue', FINANCE: 'slate', POSTED: 'emerald', REJECTED: 'red',
};
export const flowOptions = ['LIVOU TRANSFER', 'REIMBURSEMENT', 'SALDO SHOPEE', 'SALDO LALAMOVE', 'DEPOSIT CASH'];

// SALDO SHOPEE sudah dibayai saldo, jadi tahap PAYMENT dilewati.
export function isShopeeFlow(flow: string | null | undefined) {
  return (flow ?? '').trim().toUpperCase() === 'SALDO SHOPEE';
}

function assignedTo(stage: ApprovalStage, role: string) {
  switch (stage) {
    case 'REVIEW': case 'PAYMENT': return role === 'owner';
    case 'RECEIVE': return role === 'inventory' || role === 'owner';
    case 'FINANCE': return role === 'finance';
    default: return false;
  }
}

// Keep the existing call signature; request ownership does not affect stage permissions.
export const canAdvance: (stage: ApprovalStage, role: string, own: boolean) => boolean = assignedTo;

export function canReject(stage: ApprovalStage, role: string) {
  return assignedTo(stage, role);
}

export function approvalTotal(row: {quantity: number; unit_price: number; shipping_admin: number; discount_cashback: number}) {
  return computeTotalPayment({ quantity: Number(row.quantity), unitPrice: Number(row.unit_price),
    shippingAdmin: Number(row.shipping_admin), discountCashback: Number(row.discount_cashback) });
}

const keys = ['typeName', 'mainCategoryName', 'subCategoryName', 'itemName'] as const;
export function categoryFields(master: readonly ExpenseCategory[], history: readonly Pick<ExpenseEntry, typeof keys[number]>[], values: string[]) {
  let parent: number | null = null;
  let matches = history;
  return keys.map((key, index) => {
    const choices = index && parent === null ? [] : childrenOf(master, parent);
    const options = [...new Set([...choices.map(row => row.name), ...matches.map(row => row[key].trim())].filter(Boolean))];
    const value = values[index].trim();
    parent = choices.find(row => row.name === value)?.id ?? null;
    matches = matches.filter(row => row[key].trim() === value);
    return { options, id: parent };
  });
}

export const acceptedFiles = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export function validateAttachment(file: Pick<File, 'type' | 'size'>) {
  if (!acceptedFiles.includes(file.type) || !file.size || file.size > 3 * 1024 * 1024) {
    throw new Error('Gunakan JPG, PNG, WebP atau PDF, maksimal 3 MB.');
  }
}

// Bukti Barang hanya foto (bukan PDF) dengan batas ukuran yang sama.
export const receivePhotoFiles = ['image/jpeg', 'image/png', 'image/webp'];
export function validateReceivePhoto(file: Pick<File, 'type' | 'size'>) {
  if (!receivePhotoFiles.includes(file.type) || !file.size || file.size > 3 * 1024 * 1024) {
    throw new Error('Bukti Barang harus foto JPG, PNG, atau WebP maks. 3 MB.');
  }
}