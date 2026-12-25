import assert from 'node:assert/strict';
import test from 'node:test';
import { orderEntryProducts } from '../src/lib/orderEntryProducts.ts';
import type { SamplingAttempt, SamplingRequest } from '../src/types/sampling.ts';

const attempt: SamplingAttempt = {
  id: 'attempt-1',
  sequence: 2,
  designVersion: 2,
  sampleCode: 'SMPL_LVU-09_AT-2',
  stage: 'COMPLETED',
  decision: {
    value: 'APPROVED',
    audit: {
      recordedBy: 'owner',
      recordedAt: '2026-12-01T00:00:00Z',
      clientReportedDate: '2026-12-01',
      note: '',
      evidenceRef: null,
    },
  },
  bomRevisions: [{
    revision: 3,
    materialSource: 'CLIENT',
    lines: [{ id: 'line-1', materialId: 'cotton', quantity: 1, unit: 'm' }],
    confirmation: {
      recordedBy: 'owner',
      recordedAt: '2026-12-01T00:00:00Z',
      clientReportedDate: '2026-12-01',
      note: '',
      evidenceRef: null,
    },
  }],
  completionDate: '2026-12-01',
  proofPola: null,
  polaMaster: null,
  workNote: null,
  mediaRefs: [{
    path: '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.jpg',
    contentType: 'image/jpeg',
    mediaType: 'PHOTO',
    sizeBytes: 10,
  }],
  progressRecordedBy: 'owner',
  progressRecordedAt: '2026-12-01T00:00:00Z',
};

const request = (overrides: Partial<SamplingRequest> = {}): SamplingRequest => ({
  id: 'request-1',
  sampleCode: 'SMPL_LVU-09_AT-2',
  clientId: '1',
  product: 'Lily Dress',
  requestDetails: null,
  revision: 4,
  stage: 'COMPLETED',
  activeAttemptId: 'attempt-1',
  attempts: [attempt],
  ...overrides,
});

const clients = [{ id: 1, namaClient: 'Livou' }];
const master = {
  id: 7,
  client_id: 1,
  kode_produk: 'P004',
  product_id: 'LVU-09',
  nama_produk: 'Lily Dress',
  foto_url: null,
  sampling_attempt_id: 'attempt-1',
};

test('links the approved active attempt, photo, version and master product identity', () => {
  const products = orderEntryProducts({
    requests: [request()],
    clients,
    masterProducts: [master],
  });
  assert.equal(products.length, 1);
  assert.deepEqual(products[0], {
    id: 'request-1',
    name: 'Lily Dress',
    brand: 'Livou',
    code: 'LVU-09',
    sampleCode: 'SMPL_LVU-09',
    photo: attempt.mediaRefs[0].path,
    version: 2,
    attempt: 2,
    approved: true,
    clientId: '1',
    productId: 'LVU-09',
    requestId: 'request-1',
    attemptId: 'attempt-1',
    bomRevision: 3,
  });
});

test('does not offer incomplete, rejected, unconfirmed, or client-less requests', () => {
  const cases = [
    request({ stage: 'PROGRESS' }),
    request({ attempts: [{ ...attempt, decision: { ...attempt.decision!, value: 'REJECTED' } }] }),
    request({ attempts: [{ ...attempt, stage: 'WAITING_CONFIRMATION' }] }),
    request({ attempts: [{ ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], confirmation: null }] }] }),
    request({ attempts: [{ ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], lines: [] }] }] }),
    request({ activeAttemptId: null }),
    request({ clientId: '99' }),
  ];
  for (const candidate of cases) {
    assert.deepEqual(orderEntryProducts({ requests: [candidate], clients, masterProducts: [master] }), []);
  }
});

test('master identity is linked by attempt id, never by a same-named product on another attempt', () => {
  const products = orderEntryProducts({
    requests: [request()],
    clients,
    masterProducts: [{ ...master, sampling_attempt_id: 'other-attempt' }],
  });
  assert.equal(products.length, 1);
  assert.equal(products[0].productId, 'SMPL_LVU-09');
  assert.equal(products[0].code, 'SMPL_LVU-09');
});

test('a mismatched master row cannot lend its Product ID', () => {
  const products = orderEntryProducts({
    requests: [request()],
    clients,
    masterProducts: [{ ...master, client_id: 2 }],
  });
  assert.equal(products[0].productId, 'SMPL_LVU-09');
});

test('photo falls back to design photo, then master photo, and never invents one', () => {
  const design = '11111111-1111-4111-8111-111111111111/design/33333333-3333-4333-8333-333333333333.jpg';
  const withoutEvidence = { ...attempt, mediaRefs: [] };
  const withDesign = orderEntryProducts({
    requests: [request({
      attempts: [withoutEvidence],
      requestDetails: {
        size: 'M',
        requestDate: '2026-12-01',
        materialSource: 'CLIENT',
        materials: [{ materialId: 'cotton', name: 'Cotton', category: 'fabric', quantity: 1, unit: 'm' }],
        additionalItems: '',
        designPhoto: { path: design, fileName: 'design.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
      },
    })],
    clients,
    masterProducts: [{ ...master, foto_url: 'product.jpg' }],
  });
  assert.equal(withDesign[0].photo, design);

  const withMaster = orderEntryProducts({
    requests: [request({ attempts: [withoutEvidence] })],
    clients,
    masterProducts: [{ ...master, foto_url: 'product.jpg' }],
  });
  assert.equal(withMaster[0].photo, 'product.jpg');

  const withoutPhoto = orderEntryProducts({
    requests: [request({ attempts: [withoutEvidence] })],
    clients,
    masterProducts: [master],
  });
  assert.equal(withoutPhoto[0].photo, null);
});

test('sorts products across clients by brand, product, then code', () => {
  const products = orderEntryProducts({
    requests: [
      request({ id: 'b', product: 'Zeta', clientId: '1' }),
      request({ id: 'a', product: 'Alpha', clientId: '2' }),
    ],
    clients: [{ id: 1, namaClient: 'Livou' }, { id: 2, namaClient: 'Cassca' }],
    masterProducts: [],
  });
  assert.deepEqual(products.map(product => [product.brand, product.name]), [
    ['Cassca', 'Alpha'],
    ['Livou', 'Zeta'],
  ]);
});
