import type { SamplingAudit, SamplingBomLine, SamplingMaterialSource, SamplingProductionSelection } from './sampling';

/** Evidence references are opaque; this pure contract does not attest upload or authorization. */
export interface PreparationReadinessItem {
  readonly ready: boolean;
  readonly picId: string | null;
  readonly date: string | null;
  readonly evidenceRef: string | null;
}

export interface ProductionPreparationReadiness {
  readonly fabric: PreparationReadinessItem;
  readonly material: PreparationReadinessItem;
  readonly marker: PreparationReadinessItem;
}

export type PreparationStep = 'PREPARATION' | 'CUTTING';

/** Production-owned per-garment copy, not a live reference to the sample. */
export interface ProductionBomSnapshot {
  readonly productionOrderId: string;
  readonly materialSource?: SamplingMaterialSource | null;
  readonly source: SamplingProductionSelection & {
    readonly sampleCode: string;
    readonly requestRevision: number;
  };
  readonly lines: readonly SamplingBomLine[];
  readonly confirmation: SamplingAudit;
}

/** Deliberately distinct from client/POS received quantity. */
export interface VariationPlannedQuantity {
  readonly variationId: string;
  readonly plannedQuantity: number;
}
