import type { AppRole } from './pipeline';

export interface SamplingAudit<DateValue extends string | null = string> {
  readonly recordedBy: string;
  readonly recordedAt: string;
  readonly clientReportedDate: DateValue;
  readonly note: string;
  readonly evidenceRef: string | null;
}

export interface SamplingDecision {
  readonly value: 'APPROVED' | 'REJECTED';
  readonly audit: SamplingAudit<string | null>;
}

export interface RecordSamplingDecisionInput {
  readonly expectedRevision: number;
  readonly attemptId: string;
  readonly role: AppRole;
  readonly decision: SamplingDecision['value'];
  readonly audit: SamplingAudit<string | null>;
}

export type SamplingStage = 'REQUEST' | 'PROGRESS' | 'WAITING_CONFIRMATION' | 'COMPLETED';

export interface SamplingRequestIdentity {
  readonly id: string;
  readonly sampleCode: string;
  readonly clientId: string;
  readonly product: string;
}

/** Quantities are for one garment. Units are explicit labels; no implicit conversion. */
export type SamplingMaterialSource = 'CLIENT' | 'KONVEKSI';

export interface SamplingBomLine {
  readonly category?: string;
  readonly id: string;
  readonly materialId: string;
  /** Null for names-only Sampling; production Request assigns rates later. */
  readonly quantity: number | null;
  /** Legacy/optional per-size rates when Sampling stored them. */
  readonly sizeRates?: readonly { readonly size: string; readonly qtyPerPiece: number | null }[];
  readonly unit: string;
}

export interface SamplingBomRevision {
  readonly revision: number;
  readonly materialSource?: SamplingMaterialSource | null;
  readonly lines: readonly SamplingBomLine[];
  readonly confirmation: SamplingAudit | null;
}

export interface SaveSamplingBomDraftInput {
  readonly expectedRevision: number;
  readonly attemptId: string;
  readonly expectedBomRevision: number;
  readonly materialSource: SamplingMaterialSource;
  readonly lines: readonly (SamplingBomLine & { readonly category: string })[];
}

export interface ConfirmSamplingBomInput {
  readonly expectedRevision: number;
  readonly attemptId: string;
  readonly bomRevision: number;
  readonly role: AppRole;
  readonly audit: SamplingAudit;
}

export interface SamplingProductionSelection {
  readonly clientId: string;
  readonly requestId: string;
  readonly attemptId: string;
  readonly bomRevision: number;
}

export interface SamplingProgressMediaRef {
  readonly path: string;
  readonly contentType: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/webm';
  readonly mediaType: 'PHOTO' | 'VIDEO';
  readonly sizeBytes: number;
}
export interface SamplingAttempt {
  readonly evidenceWaivedForTesting?: boolean;
  readonly evidenceWaivedBy?: string | null;
  readonly evidenceWaivedAt?: string | null;
  readonly id: string;
  readonly sequence: number;
  readonly designVersion?: number | null;
  readonly sampleCode?: string;
  readonly completionDate?: string | null;
  readonly proofPola?: string | null;
  readonly polaMaster?: string | null;
  readonly workNote: string | null;
  readonly mediaRefs: readonly SamplingProgressMediaRef[];
  readonly progressRecordedBy: string | null;
  readonly progressRecordedAt: string | null;
  readonly decision: SamplingDecision | null;
  readonly bomRevisions: readonly SamplingBomRevision[];
  readonly stage: Exclude<SamplingStage, 'REQUEST'>;
}

/** Total requested material quantities, never per-garment BOM consumption. */
export interface SamplingRequestMaterial {
  readonly materialId: string;
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly unit: string;
}
/** A verified design photo persisted for this REQUEST-stage Sampling. */
export interface SamplingDesignPhoto {
  path: string;
  fileName: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
}

export interface SamplingRequestDetails {
  /** Manual client contact, optional only for legacy payload compatibility. */
  readonly picClient?: string;
  readonly size: string;
  readonly requestDate: string;
  readonly materialSource: SamplingMaterialSource;
  readonly materials: readonly SamplingRequestMaterial[];
  readonly additionalItems: string;
  /** Verified Photo Design Sample; path must belong to this request. */
  readonly designPhoto?: SamplingDesignPhoto;
}
export interface SamplingRequest extends SamplingRequestIdentity {
  /** Missing legacy details are unknown, not inferred from a BOM. */
  readonly requestDetails: SamplingRequestDetails | null;
  readonly revision: number;
  readonly stage: SamplingStage;
  readonly activeAttemptId: string | null;
  readonly attempts: readonly SamplingAttempt[];
}

export interface StartSamplingAttemptInput {
  readonly expectedRevision: number;
  readonly attemptId: string;
}