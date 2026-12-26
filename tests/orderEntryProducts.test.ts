import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignLink } from '../src/lib/designLinks.ts';
import { orderEntryProducts, orderProductId, withPdffName } from '../src/lib/orderEntryProducts.ts';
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
    links: [],
  });
  assert.equal(products.length, 1);
  assert.deepEqual(products[0], {
    id: '1:request-1',
    name: 'Lily Dress',
    sampleName: 'Lily Dress',
    brand: 'Livou',
    code: 'LVU-09',
    sampleCode: 'SMPL_LVU-09',
    photo: attempt.mediaRefs[0].path,
    version: 2,
    attempt: 2,
    approved: true,
    clientId: '1',
    sampleClientId: '1',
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
    assert.deepEqual(orderEntryProducts({ requests: [candidate], clients, masterProducts: [master], links: [] }), []);
  }
});

test('master identity is linked by attempt id, never by a same-named product on another attempt', () => {
  const products = orderEntryProducts({
    requests: [request()],
    clients,
    masterProducts: [{ ...master, sampling_attempt_id: 'other-attempt' }],
    links: [],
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
    links: [],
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
    links: [],
  });
  assert.equal(withDesign[0].photo, design);

  const withMaster = orderEntryProducts({
    requests: [request({ attempts: [withoutEvidence] })],
    clients,
    masterProducts: [{ ...master, foto_url: 'product.jpg' }],
    links: [],
  });
  assert.equal(withMaster[0].photo, 'product.jpg');

  const withoutPhoto = orderEntryProducts({
    requests: [request({ attempts: [withoutEvidence] })],
    clients,
    masterProducts: [master],
    links: [],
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
    links: [],
  });
  assert.deepEqual(products.map(product => [product.brand, product.name]), [
    ['Cassca', 'Alpha'],
    ['Livou', 'Zeta'],
  ]);
});

const brands = [{ id: 1, namaClient: 'Livou' }, { id: 2, namaClient: 'Cassca' }, { id: 3, namaClient: 'Jojocara' }];
const pleats = { id: 'pleats', product: 'Pleats Pants', sampleCode: 'SMPL_LVU-01_AT-12' };
const gena: DesignLink = { clientId: '1', client: 'Livou', productId: 'LVU-PNT-02', product: 'Gena Pants', orders: 7, sampleCode: 'SMPL_LVU-01', sampleProduct: 'Pleats Pants' };
const named = (requests: SamplingRequest[], links: DesignLink[]) =>
  orderEntryProducts({ requests, clients: brands, masterProducts: [], links }).map(product => [product.name, product.sampleName]);

test('Livou and Cassca products carry their production name and keep the Sampling name for matching', () => {
  const noir = { ...gena, clientId: '2', client: 'Cassca', productId: 'CSC-PNT-02', product: 'Noir Pants', sampleCode: 'SMPL_CSC-14', sampleProduct: 'Mii Pants' };
  assert.deepEqual(named([
    request({ ...pleats, sampleCode: 'AD_LVU-01_AT-4' }),
    request({ id: 'mii', clientId: '2', product: 'Mii Pants', sampleCode: 'SMPL_CSC-14_AT-2' }),
  ], [gena, noir]), [['Noir Pants', 'Mii Pants'], ['Gena Pants', 'Pleats Pants']]);
});

test('other clients always keep the Sampling name, even when their link has another one', () => {
  const lily = { ...gena, clientId: '3', client: 'Jojocara', productId: 'JCR-DRS-02', product: 'Lily Midi Dress', sampleCode: 'SMPL_JCR-01', sampleProduct: 'Lily Dress' };
  assert.deepEqual(named([request({ clientId: '3', sampleCode: 'SMPL_JCR-01_AT-1' })], [lily]), [['Lily Dress', 'Lily Dress']]);
});

test('an unlinked design, a link without a name and another client\'s link all fall back to the Sampling name', () => {
  for (const links of [[], [{ ...gena, sampleCode: null }], [{ ...gena, product: null }], [{ ...gena, clientId: '3', client: 'Jojocara' }], [{ ...gena, sampleCode: 'SMPL_LVU-14' }]]) {
    assert.deepEqual(named([request(pleats)], links), [['Pleats Pants', 'Pleats Pants']]);
  }
});

test('a design behind several products lists every distinct production name once', () => {
  assert.deepEqual(named([request(pleats)], [
    gena, { ...gena, productId: 'LVU-PNT-12' }, { ...gena, productId: 'LVU-PNT-13', product: 'Pleats Pants' },
  ]), [['Gena Pants, Pleats Pants', 'Pleats Pants']]);
});

test('products are sorted by the name on screen, not by the Sampling name', () => {
  const products = orderEntryProducts({
    requests: [request({ id: 'aluna', product: 'Aluna', sampleCode: 'SMPL_LVU-30_AT-1' }), request(pleats), request({ id: 'mizo', product: 'Mizo Pants', sampleCode: 'SMPL_LVU-19_AT-1' })],
    clients: brands, masterProducts: [], links: [gena, { ...gena, productId: 'LVU-TOP-06', product: 'Zoya Top', sampleCode: 'SMPL_LVU-30' }],
  });
  assert.deepEqual(products.map(product => product.name), ['Gena Pants', 'Mizo Pants', 'Zoya Top']);
});

test('the product selected with a PDFF takes that PDFF name; identity, other cards and other clients stay put', () => {
  const products = orderEntryProducts({
    requests: [request(pleats), request({ id: 'tee', product: 'Tee Top', sampleCode: 'SMPL_LVU-20_AT-5' })],
    clients: brands, masterProducts: [], links: [gena, { ...gena, productId: 'LVU-PNT-12', product: 'Wide Gena Pants' }],
  });
  assert.deepEqual(products.map(product => product.name), ['Gena Pants, Wide Gena Pants', 'Tee Top']);
  const pdff = { clientId: '1', product: 'Wide Gena Pants' };
  const selected = withPdffName(products, '1:pleats', pdff);
  assert.deepEqual(selected.map(product => product.name), ['Tee Top', 'Wide Gena Pants']);
  assert.deepEqual({ ...selected[1], name: products[0].name }, products[0]);
  assert.deepEqual(withPdffName(products, '1:tee', { clientId: '1', product: 'Seraphine Top' }).map(product => [product.name, product.sampleName]),
    [['Gena Pants, Wide Gena Pants', 'Pleats Pants'], ['Seraphine Top', 'Tee Top']]);
  assert.deepEqual(withPdffName(products, undefined, pdff), products);
  assert.deepEqual(withPdffName(products, '1:pleats', null), products);
  assert.deepEqual(withPdffName(products, '1:pleats', { ...pdff, clientId: '2' }), products);
});

const satin = { id: 'satin', clientId: '2', product: 'Satin Pants', sampleCode: 'SMPL_CSC-04_AT-14' };
const sheen: DesignLink = { clientId: '2', client: 'Cassca', productId: 'CSC-PNT-05', product: 'Sheen Pants', orders: 1, sampleCode: 'SMPL_CSC-04', sampleProduct: 'Satin Pants' };
const lume: DesignLink = { ...sheen, clientId: '1', client: 'Livou', productId: 'LVU-PNT-05', product: 'Lume Satin Pants' };

test('a sample shared by Livou and Cassca gives one card per brand: own name and code, same photo, attempt and BOM', () => {
  const products = orderEntryProducts({
    requests: [request(satin)], clients: brands, links: [sheen, lume],
    // Dua baris master untuk attempt yang sama: kartu tiap brand memakai baris brand itu sendiri.
    masterProducts: [
      { ...master, id: 11, client_id: 2, kode_produk: 'P005', product_id: 'P005', nama_produk: 'Satin Pants' },
      { ...master, id: 30, client_id: 1, kode_produk: 'P004', product_id: 'P004', nama_produk: 'Satin Pants' },
    ],
  });
  assert.deepEqual(products.map(({ id, brand, name, code, clientId, sampleClientId }) => ({ id, brand, name, code, clientId, sampleClientId })), [
    { id: '2:satin', brand: 'Cassca', name: 'Sheen Pants', code: 'P005', clientId: '2', sampleClientId: '2' },
    { id: '1:satin', brand: 'Livou', name: 'Lume Satin Pants', code: 'P004', clientId: '1', sampleClientId: '2' },
  ]);
  const own = ({ id, brand, name, code, productId, clientId, ...rest }: typeof products[number]) => { void [id, brand, name, code, productId, clientId]; return rest; };
  assert.deepEqual(own(products[1]), own(products[0]));
  assert.equal(products[1].photo, attempt.mediaRefs[0].path);
  assert.equal(orderProductId('1', 'satin'), '1:satin');
});

test('a borrowed card also works the other way round and shares the owner\'s fallback photo', () => {
  const noir = { ...gena, clientId: '2', client: 'Cassca', productId: 'CSC-PNT-02', product: 'Noir Pants' };
  const products = orderEntryProducts({
    requests: [request({ ...pleats, attempts: [{ ...attempt, mediaRefs: [] }] })], clients: brands, links: [gena, noir],
    masterProducts: [{ ...master, nama_produk: 'Pleats Pants', foto_url: 'pleats.jpg' }, { ...master, id: 31, client_id: 2, kode_produk: 'P004', product_id: 'P004', nama_produk: 'Pleats Pants' }],
  });
  assert.deepEqual(products.map(product => [product.brand, product.name, product.sampleClientId, product.photo]), [
    ['Cassca', 'Noir Pants', '1', 'pleats.jpg'], ['Livou', 'Gena Pants', '1', 'pleats.jpg'],
  ]);
});

test('only a real Livou or Cassca link borrows a sample: no link, another design and other clients give no extra card', () => {
  const cards = (links: DesignLink[], sample = satin) => orderEntryProducts({ requests: [request(sample)], clients: brands, masterProducts: [], links }).map(product => product.id);
  assert.deepEqual(cards([sheen]), ['2:satin']);
  assert.deepEqual(cards([sheen, { ...lume, product: 'Satin Pants', sampleCode: null }]), ['2:satin']);
  assert.deepEqual(cards([sheen, { ...lume, sampleCode: 'SMPL_CSC-09' }]), ['2:satin']);
  assert.deepEqual(cards([sheen, { ...lume, clientId: '3', client: 'Jojocara' }]), ['2:satin']);
  assert.deepEqual(cards([{ ...lume, sampleCode: 'SMPL_JCR-01' }], { ...satin, clientId: '3', sampleCode: 'SMPL_JCR-01_AT-1' }), ['3:satin']);
  // Beberapa produk brand yang sama tetap satu kartu.
  assert.deepEqual(cards([sheen, lume, { ...lume, productId: 'LVU-PNT-15' }]), ['2:satin', '1:satin']);
});

test('a PDFF renames only the card of its own brand', () => {
  const products = orderEntryProducts({ requests: [request(satin)], clients: brands, masterProducts: [], links: [sheen, lume] });
  const names = (selectedId: string, clientId: string) => withPdffName(products, selectedId, { clientId, product: 'Lume Baru' }).map(product => product.name);
  assert.deepEqual(names('1:satin', '1'), ['Sheen Pants', 'Lume Baru']);
  assert.deepEqual(names('2:satin', '1'), ['Sheen Pants', 'Lume Satin Pants']);
});
