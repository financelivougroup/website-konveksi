import type { AppRole } from './pipeline';

/** Only real, already-started attempts may be supplied by the authoritative candidate loader. */
export interface SamplingBillingCandidate {
  readonly attemptId: string;
  readonly requestId: string;
  readonly sampleCode: string;
  readonly clientId: string;
  readonly amountRupiah: number;
  readonly billed: boolean;
}

export interface SamplingInvoiceItem {
  readonly attemptId: string;
  readonly requestId: string;
  readonly sampleCode: string;
  readonly amountRupiah: number;
}

/** A validated charge preview, not a persisted or numbered invoice. */
export interface SamplingInvoiceDraft {
  readonly clientId: string;
  readonly items: readonly SamplingInvoiceItem[];
  readonly totalRupiah: number;
}

export interface SamplingBillingPanelProps {
  readonly candidates: readonly SamplingBillingCandidate[];
  readonly role: AppRole;
  readonly pending: boolean;
  readonly error?: string;
  /** Parent must atomically revalidate eligibility/role and persist; resolution is not readback. */
  readonly onIssue: (draft: SamplingInvoiceDraft) => void | Promise<void>;
}
