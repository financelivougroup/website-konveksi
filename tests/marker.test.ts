import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateManualMarker } from '../src/lib/marker.ts';

const input = {
  lengthMetres: 10, widthMetres: 1.5, layers: 2,
  allowanceMetresPerLayer: 1, wastePercent: 20,
  composition: [{ variationId: 'small', piecesPerLayer: 1 }, { variationId: 'large', piecesPerLayer: 3 }],
};

test('manual marker uses per-layer composition, extra length and loss fraction, with equal-piece allocation', () => {
  const before = structuredClone(input);
  const result = calculateManualMarker(input);
  assert.equal(result.allocationRule, 'EQUAL_PIECE');
  assert.equal(result.grossLengthMetres, 27.5);
  assert.equal(result.grossAreaSquareMetres, 41.25);
  assert.equal(result.producedPieces, 8);
  assert.equal(result.lengthMetresPerPiece, 3.4375);
  assert.deepEqual(result.variations, [
    { variationId: 'small', producedPieces: 2, allocatedLengthMetres: 6.875, allocatedAreaSquareMetres: 10.3125 },
    { variationId: 'large', producedPieces: 6, allocatedLengthMetres: 20.625, allocatedAreaSquareMetres: 30.9375 },
  ]);
  assert.deepEqual(input, before);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('rejects invalid dimensions, loss, composition, and unsafe derived quantities', () => {
  for (const field of ['lengthMetres', 'widthMetres', 'layers'] as const) {
    for (const value of [0, -1, NaN, Infinity, -Infinity]) {
      assert.throws(() => calculateManualMarker({ ...input, [field]: value }), /marker/i);
    }
  }
  for (const layers of [0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => calculateManualMarker({ ...input, layers }), /marker/i);
  }
  for (const allowanceMetresPerLayer of [-1, NaN, Infinity]) {
    assert.throws(() => calculateManualMarker({ ...input, allowanceMetresPerLayer }), /marker/i);
  }
  for (const wastePercent of [-1, 100, 101, NaN, Infinity]) {
    assert.throws(() => calculateManualMarker({ ...input, wastePercent }), /marker/i);
  }
  for (const composition of [[], [{ variationId: '', piecesPerLayer: 1 }], [{ variationId: ' ', piecesPerLayer: 1 }],
    [input.composition[0], input.composition[0]],
    ...[0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(piecesPerLayer => [{ variationId: 'v', piecesPerLayer }]),
    [{ variationId: 'v', piecesPerLayer: Number.MAX_SAFE_INTEGER }],
    [{ variationId: 'v', piecesPerLayer: Number.MAX_SAFE_INTEGER }, { variationId: 'w', piecesPerLayer: 1 }],
  ]) assert.throws(() => calculateManualMarker({ ...input, composition }), /marker/i);
  for (const overrides of [
    { lengthMetres: Number.MAX_VALUE }, { widthMetres: Number.MAX_VALUE },
    { lengthMetres: Number.MIN_VALUE, widthMetres: Number.MIN_VALUE, allowanceMetresPerLayer: 0 },
  ]) assert.throws(() => calculateManualMarker({ ...input, ...overrides }), /marker/i);
});

test('zero allowance/loss are explicit, fractional metres remain unrounded, plan quantity is not consumed', () => {
  const result = calculateManualMarker({ ...input, lengthMetres: 1, widthMetres: 0.5, layers: 1,
    allowanceMetresPerLayer: 0, wastePercent: 0, composition: [{ variationId: 'v', piecesPerLayer: 3 }], plannedQuantity: 999 } as typeof input);
  assert.equal(result.grossLengthMetres, 1);
  assert.equal(result.grossAreaSquareMetres, 0.5);
  assert.equal(result.producedPieces, 3);
  assert.equal(result.lengthMetresPerPiece, 1 / 3);
});
