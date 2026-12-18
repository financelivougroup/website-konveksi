import { childrenOf, type ExpenseCategory } from './expenseCategories.ts';
import type { ExpenseEntry } from './expenseEntries.ts';
import { computeTotalPayment } from './expenseTotals.ts';

export const approvalStages = ['REVIEW', 'PAYMENT', 'RECEIVE', 'FINANCE'] as const;
export type ActiveStage = typeof approvalStages[number];
export type ApprovalStage = ActiveStage | 'POSTED' | 'REJECTED';
export const stageNames = {
  REVIEW: 'Review Approval', PAYMENT: 'Awaiting Payment', RECEIVE: 'Receive Confirmation',
  FINANCE: 'Finance Validate', POSTED: 'Posted', REJECTED: 'Rejected',
};
export const flowOptions = ['LIVOU TRANSFER', 'REIMBURSEMENT', 'SALDO SHOPEE', 'SALDO LALAMOVE', 'DEPOSIT CASH'];

export function canAdvance(stage: ApprovalStage, role: string, own: boolean) {
  switch (stage) {
    case 'REVIEW': return role === 'owner';
    case 'PAYMENT': case 'FINANCE': return role === 'owner' || role === 'finance';
    case 'RECEIVE': return own || role === 'owner';
    default: return false;
  }
}

export function canReject(stage: ApprovalStage, role: string) {
  return stage !== 'POSTED' && stage !== 'REJECTED' && (role === 'finance' || role === 'owner');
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
