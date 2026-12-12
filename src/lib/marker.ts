export interface ManualMarkerComposition {
  readonly variationId: string;
  /** Garments produced by ONE layer, not planned order quantity. */
  readonly piecesPerLayer: number;
}

export interface ManualMarkerInput {
  readonly lengthMetres: number;
  readonly widthMetres: number;
  readonly layers: number;
  readonly allowanceMetresPerLayer: number;
  /** Loss fraction: 20 means only 80% of gross length is usable. */
  readonly wastePercent: number;
  readonly composition: readonly ManualMarkerComposition[];
}

export interface ManualMarkerResult {
  readonly allocationRule: 'EQUAL_PIECE';
  readonly grossLengthMetres: number;
  readonly grossAreaSquareMetres: number;
  readonly producedPieces: number;
  readonly lengthMetresPerPiece: number;
  readonly variations: readonly {
    readonly variationId: string;
    readonly producedPieces: number;
    readonly allocatedLengthMetres: number;
    readonly allocatedAreaSquareMetres: number;
  }[];
}

/** Pure estimate only: no nesting, size weighting, stock reservation or stage transition.
 * All length inputs are metres; area outputs are m². No unit conversion or rounding.
 */
export function calculateManualMarker(input: ManualMarkerInput): ManualMarkerResult {
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  const whole = (value: number) => Number.isSafeInteger(value) && value > 0;
  if (!positive(input.lengthMetres) || !positive(input.widthMetres) || !whole(input.layers) ||
    !Number.isFinite(input.allowanceMetresPerLayer) || input.allowanceMetresPerLayer < 0 ||
    !Number.isFinite(input.wastePercent) || input.wastePercent < 0 || input.wastePercent >= 100 ||
    !Array.isArray(input.composition) || input.composition.length === 0) {
    throw new Error('Marker: isi dimensi positif, layer bulat positif, allowance ≥ 0, dan waste 0 ≤ % < 100.');
  }
  const ids = new Set<string>();
  let piecesPerLayer = 0;
  for (const line of input.composition) {
    if (!line || typeof line.variationId !== 'string' || !line.variationId.trim() ||
      ids.has(line.variationId) || !whole(line.piecesPerLayer)) {
      throw new Error('Marker: variasi harus unik dan pcs per layer harus bilangan bulat positif.');
    }
    ids.add(line.variationId);
    piecesPerLayer += line.piecesPerLayer;
    if (!whole(piecesPerLayer)) throw new Error('Marker: total pcs melebihi batas integer aman.');
  }
  const grossLengthMetres = (input.lengthMetres + input.allowanceMetresPerLayer) * input.layers / (1 - input.wastePercent / 100);
  const grossAreaSquareMetres = grossLengthMetres * input.widthMetres;
  const producedPieces = piecesPerLayer * input.layers;
  if (!whole(producedPieces) || !positive(grossLengthMetres) || !positive(grossAreaSquareMetres) ||
    !positive(grossLengthMetres / producedPieces)) {
    throw new Error('Marker: hasil tidak finite/positif atau pcs melebihi batas integer aman.');
  }
  return {
    allocationRule: 'EQUAL_PIECE', grossLengthMetres, grossAreaSquareMetres, producedPieces,
    lengthMetresPerPiece: grossLengthMetres / producedPieces,
    variations: input.composition.map(line => {
      const pieces = line.piecesPerLayer * input.layers;
      const share = pieces / producedPieces;
      const allocatedLengthMetres = grossLengthMetres * share;
      const allocatedAreaSquareMetres = grossAreaSquareMetres * share;
      if (!positive(allocatedLengthMetres) || !positive(allocatedAreaSquareMetres)) {
        throw new Error('Marker: alokasi variasi tidak finite/positif.');
      }
      return { variationId: line.variationId, producedPieces: pieces,
        allocatedLengthMetres, allocatedAreaSquareMetres };
    }),
  };
}
