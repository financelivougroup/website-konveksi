import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  describeDesignError,
  eligiblePoOptions,
  isTailorEligible,
  requiresDraftReset,
  unqualifiedApprovalRows,
} from '../src/lib/planningDesignGate.ts';

const source = readFileSync(
  new URL('../src/pages/PlanningProduksiPage.tsx', import.meta.url),
  'utf8',
);

const record = (
  id: string,
  tailor: string,
  designKey: string,
  product: string,
  status: 'pending' | 'approved' | 'rejected',
) => ({
  id,
  tailorId: tailor === 'Rina' ? 2 : 1,
  tailor,
  designKey,
  product,
  brand: 'Livou',
  testDate: '2026-12-01',
  qty: 3,
  note: '',
  status,
  feedback: '',
  reviewer: null,
  reviewedAt: null,
  photoCount: 2,
});

const bundle = {
  canReview: true,
  tailors: [
    { id: 1, name: 'Asni' },
    { id: 2, name: 'Rina' },
  ],
  designs: [
    {
      key: 'sample:LILY:v1',
      product: 'Lily Dress',
      brand: 'Livou',
      photo: null,
      orders: [
        'PO/02-LVU/2612/P001/B01',
        'PO/02-LVU/2612/P001/B02',
        'PO/02-LVU/2612/P001/B03',
      ],
    },
    {
      key: 'order:sora',
      product: 'Sora Skirt',
      brand: 'Cassca',
      photo: null,
      orders: ['PO/02-CSC/2612/P002/B01'],
    },
    {
      key: 'sample:LEGACY:v1',
      product: 'Elodie Coat',
      brand: 'Cassca',
      photo: null,
      // Snapshot terbalik: PO internal dan PDFF lama untuk order yang sama.
      orders: ['PO/02-CSC/2612/P003/B01', 'PDFF_CSC-TOP-08_B-00_PRDN'],
    },
    {
      key: 'sample:PDFFONLY:v1',
      product: 'Nara Jeans',
      brand: 'Jojocara',
      photo: null,
      orders: ['PDFF_JCR-TOP-01_B-00_PRDN'],
    },
  ],
  records: [
    record('a1', 'Asni', 'sample:LILY:v1', 'Lily Dress', 'approved'),
    record('a2', 'Asni', 'sample:LEGACY:v1', 'Elodie Coat', 'approved'),
    record('a3', 'Asni', 'sample:PDFFONLY:v1', 'Nara Jeans', 'approved'),
    record('a4', 'Rina', 'order:sora', 'Sora Skirt', 'approved'),
    record('a5', 'Asni', 'order:sora', 'Sora Skirt', 'pending'),
    // Record approved untuk nama yang tidak lagi ada di daftar penjahit aktif.
    record('a6', 'Dewi', 'sample:LILY:v1', 'Lily Dress', 'approved'),
  ],
};

test('PO Lily Dress B01/B02/B03 tetap terpisah walau kode client-nya sama', () => {
  const sameClient = () => 'PDFF_LVU-TOP-01_B-00_PRDN';
  const options = eligiblePoOptions(bundle, 'Asni', sameClient)
    .filter((option) => option.designKey === 'sample:LILY:v1');
  assert.deepEqual(
    options.map((option) => option.value),
    ['PO/02-LVU/2612/P001/B03', 'PO/02-LVU/2612/P001/B02', 'PO/02-LVU/2612/P001/B01'],
  );
  assert.equal(new Set(options.map((option) => option.value)).size, 3);
  assert.ok(options.every((option) => option.clientCode === sameClient()));
});

test('hanya record approved milik penjahit itu yang menghasilkan PO', () => {
  const asni = eligiblePoOptions(bundle, 'Asni').map((option) => option.product);
  assert.ok(asni.includes('Lily Dress'));
  assert.equal(asni.includes('Sora Skirt'), false, 'record pending tidak boleh lolos');
  const rina = eligiblePoOptions(bundle, 'Rina').map((option) => option.product);
  assert.deepEqual(rina, ['Sora Skirt']);
  assert.equal(eligiblePoOptions(bundle, 'Dewi').length, 0, 'bukan penjahit aktif');
  assert.equal(eligiblePoOptions(null, 'Asni').length, 0);
});

test('PO internal dipilih sebagai kunci; PDFF hanya dipakai bila tidak ada PO internal', () => {
  const clientFor = (productNote: string) =>
    /^PO\//.test(productNote) ? 'PDFF_CSC-TOP-08_B-00_PRDN' : productNote;
  const elodie = eligiblePoOptions(bundle, 'Asni', clientFor)
    .filter((option) => option.designKey === 'sample:LEGACY:v1');
  assert.deepEqual(elodie.map((option) => option.value), ['PO/02-CSC/2612/P003/B01']);

  const nara = eligiblePoOptions(bundle, 'Asni')
    .filter((option) => option.designKey === 'sample:PDFFONLY:v1');
  assert.deepEqual(nara.map((option) => option.value), ['PDFF_JCR-TOP-01_B-00_PRDN']);

  // Kolom tertukar: work order menyimpan PO internal di kode client, jadi
  // clientCodeFor(PO) kosong dan clientCodeFor(PDFF) justru PO internal.
  const reversed = (productNote: string) =>
    productNote === 'PDFF_CSC-TOP-08_B-00_PRDN' ? 'PO/02-CSC/2612/P003/B01' : '';
  const elodieReversed = eligiblePoOptions(bundle, 'Asni', reversed)
    .filter((option) => option.designKey === 'sample:LEGACY:v1');
  assert.deepEqual(elodieReversed.map((option) => option.value), ['PO/02-CSC/2612/P003/B01']);
});

test('kelayakan cocok pada penjahit, PO, dan nama produk yang persis', () => {
  assert.equal(isTailorEligible(bundle, 'Asni', 'PO/02-LVU/2612/P001/B01', 'Lily Dress'), true);
  assert.equal(isTailorEligible(bundle, 'Asni', ' PO/02-LVU/2612/P001/B02 ', ' lily dress '), true);
  assert.equal(isTailorEligible(bundle, 'Asni', 'PO/02-LVU/2612/P001/B01', 'Lily Dress B01'), false);
  assert.equal(isTailorEligible(bundle, 'Rina', 'PO/02-LVU/2612/P001/B01', 'Lily Dress'), false);
  assert.equal(isTailorEligible(bundle, 'Asni', 'PO/02-CSC/2612/P002/B01', 'Sora Skirt'), false);
  assert.equal(isTailorEligible(bundle, 'Dewi', 'PO/02-LVU/2612/P001/B01', 'Lily Dress'), false);
  assert.equal(isTailorEligible(null, 'Asni', 'PO/02-LVU/2612/P001/B01', 'Lily Dress'), false);
});

test('legacy dan sample setara hanya sesuai kunci per PO, termasuk prefill, ACC dan bulk', () => {
  const legacy = 'legacy:["Livou", "LVU-PNT-02", "Gena Pants"]';
  const sample = 'sample:gena:v1';
  const latest = 'PO/01-LVU/2612/P003/B10/G0023';
  const older = 'PO/01-LVU/2612/P003/B09/G0020';
  const foreign = 'PO/02-CSC/2612/P003/B10/G0023';
  const client = 'PDFF_LVU-PNT-02_B-10_PRDN';
  const data = {
    ...bundle,
    designs: [
      { key: legacy, version: 1, product: 'Gena Pants', orders: [older] },
      { key: sample, version: 1, product: 'Pleats Pants', orders: [latest, foreign] },
      { key: 'sample:gena:v2', product: 'Gena Pants', orders: ['V2'] },
    ],
    records: [{ ...record('1', 'Asni', legacy, 'Gena Pants', 'approved'), version: 1 }],
    orderDesignKeys: { [latest]: [sample, legacy], [foreign]: [sample], [older]: [legacy, sample] },
  };
  const options = eligiblePoOptions(data, 'Asni', () => client);
  const active = { sourceOrderId: 'id10', productionCode: latest, product: 'Gena Pants', clientCode: client };
  assert.deepEqual(eligiblePoOptions(data, 'Asni', []), []);
  assert.deepEqual(eligiblePoOptions(data, 'Asni', [active], legacy), [{ ...options[0], product: 'Gena Pants' }]);
  const activeOlder = { ...active, sourceOrderId: 'id9', productionCode: older, product: 'Gena Pants' };
  assert.deepEqual(eligiblePoOptions(data, 'Asni', [
    { ...activeOlder, createdAt: '2026-12-08' }, { ...active, createdAt: '2026-12-10' },
  ]).map(o => o.value), [latest, older]);
  const idOnly = { ...data, orderDesignKeys: { id10: [sample, legacy] } };
  assert.deepEqual(eligiblePoOptions(idOnly, 'Asni', [active], legacy), [{ ...options[0], product: 'Gena Pants' }]);
  const differentProduct = 'PO/01-LVU/2612/P004/B11/G0024';
  const unrelated = { ...data, designs: [{ ...data.designs[1], orders: [differentProduct] }],
    orderDesignKeys: { [differentProduct]: [sample] } };
  assert.equal(isTailorEligible(unrelated, 'Asni', differentProduct, active.product), false);
  assert.deepEqual(eligiblePoOptions(unrelated, 'Asni'), []);
  const nextVersion = { ...data, designs: [{ ...data.designs[1], key: 'sample:gena:v2', version: 2 }],
    orderDesignKeys: { [latest]: ['sample:gena:v2', legacy], [foreign]: ['sample:gena:v2'] } };
  const draft = { namaPenjahit: 'Asni', productNote: latest, product: active.product, clientProductionCode: client,
    warna: 'Black', size: 'M', qty: 20, bulanTarget: '2026-12', status: 'draft' };
  for (const snapshot of [data, nextVersion]) {
    assert.equal(isTailorEligible(snapshot, draft.namaPenjahit, latest, draft.product), true);
    assert.deepEqual(unqualifiedApprovalRows(snapshot, [draft]), []);
    assert.deepEqual(eligiblePoOptions(snapshot, 'Asni', [active], legacy).map(o => o.product), [draft.product]);
    assert.deepEqual(eligiblePoOptions(snapshot, 'Asni', [active]).map(o => o.value), [latest]);
    assert.equal(isTailorEligible(snapshot, 'Asni', foreign, draft.product), false);
    assert.equal(isTailorEligible(snapshot, 'Asni', latest, ''), false);
  }
  assert.equal(isTailorEligible(idOnly, 'Asni', latest, 'Pleats Pants'), false);
  assert.equal(isTailorEligible({ ...data, orderDesignKeys: { [latest]: [sample] } }, 'Asni', latest, draft.product), false);
  assert.deepEqual(options.map(o => o.value), [latest, older]);
  assert.equal(options[0].product, 'Pleats Pants');
  assert.equal(options[0].clientCode, client);
  assert.equal(isTailorEligible(data, 'Asni', latest, 'Pleats Pants'), true);
  assert.equal(isTailorEligible(data, 'Asni', foreign, 'Pleats Pants'), false);
  assert.equal(isTailorEligible(data, 'Asni', 'V2', 'Gena Pants'), false);
  assert.equal(isTailorEligible({ ...data, orderDesignKeys: undefined }, 'Asni', latest, 'Pleats Pants'), false);
  assert.equal(isTailorEligible({ ...data, tailors: [{ id: 4, name: 'Asni' }] }, 'Asni', latest, 'Pleats Pants'), false);
  assert.equal(isTailorEligible({ ...data, tailors: [...data.tailors, { id: 4, name: 'Asni' }] }, 'Asni', latest, 'Pleats Pants'), false);
  const rows = [latest, foreign].map(productNote => ({ productNote, product: 'Pleats Pants', namaPenjahit: 'Asni' }));
  assert.deepEqual(unqualifiedApprovalRows(data, rows), [rows[1]]);
  const samplePass = { ...record('2', 'Asni', sample, 'Pleats Pants', 'approved'), version: 1 };
  assert.equal(isTailorEligible({ ...data, records: [samplePass] }, 'Asni', older, 'Gena Pants'), true);
  const both = { ...data, records: [samplePass, ...data.records] };
  assert.deepEqual(eligiblePoOptions(both, 'Asni', () => client, legacy).map(o => o.value), [latest, older]);
  assert.equal(eligiblePoOptions(both, 'Asni').filter(o => o.value === latest).length, 1);
});

test('baris bulk yang belum layak dikembalikan untuk memblokir approval', () => {
  const rows = [
    { id: 1, namaPenjahit: 'Asni', productNote: 'PO/02-LVU/2612/P001/B01', product: 'Lily Dress' },
    { id: 2, namaPenjahit: 'Asni', productNote: 'PO/02-LVU/2612/P001/B02', product: 'Lily Dress' },
    { id: 3, namaPenjahit: 'Rina', productNote: 'PO/02-LVU/2612/P001/B03', product: 'Lily Dress' },
    { id: 4, namaPenjahit: 'Asni', productNote: 'PO/02-CSC/2612/P002/B01', product: 'Sora Skirt' },
  ];
  const blocked = unqualifiedApprovalRows(bundle, rows);
  assert.deepEqual(blocked.map((row) => row.id), [3, 4]);
});

test('penolakan backend menjadi kalimat biasa tanpa kode maupun emoji', () => {
  assert.match(describeDesignError('TAILOR_DESIGN_REQUIRED'), /belum lolos tes/);
  assert.match(describeDesignError('TAILOR_ORDER_INVALID'), /tidak sesuai desain/);
  assert.match(describeDesignError('TAILOR_REAPPROVAL_REQUIRED'), /setujui lagi/);
  for (const code of ['TAILOR_DESIGN_REQUIRED', 'TAILOR_ORDER_INVALID', 'TAILOR_REAPPROVAL_REQUIRED']) {
    assert.doesNotMatch(describeDesignError(code), /TAILOR_|❌/);
  }
  assert.equal(describeDesignError('koneksi putus'), 'koneksi putus');
  assert.equal(describeDesignError('TypeError: Failed to fetch'), 'Koneksi terputus. Coba lagi.');
});

test('baris approved yang berganti PO/bulan/penjahit wajib kembali ke draft', () => {
  const base = {
    namaPenjahit: 'Asni',
    productNote: 'PO/02-LVU/2612/P001/B01',
    bulanTarget: '2026-12',
    status: 'approved',
    product: 'Lily Dress',
    clientProductionCode: 'PDFF_LVU-TOP-01_B-00_PRDN',
  };
  assert.equal(requiresDraftReset(base, { ...base, productNote: 'PO/02-LVU/2612/P001/B02' }), true);
  assert.equal(requiresDraftReset(base, { ...base, bulanTarget: '2027-01' }), true);
  assert.equal(requiresDraftReset(base, { ...base, namaPenjahit: 'Rina' }), true);
  assert.equal(requiresDraftReset(base, { ...base, product: 'Lily Dress 2' }), true);
  assert.equal(requiresDraftReset(base, { ...base }), false);
  assert.equal(requiresDraftReset({ ...base, status: 'draft' }, { ...base, bulanTarget: '2027-01' }), false);
});

test('halaman memakai tab shadcn dan panel Register Design tanpa UI simulasi scan', () => {
  assert.match(source, /import \{ Tabs, TabsList, TabsTrigger, TabsContent \} from '@\/components\/ui\/tabs';/);
  assert.match(source, /import \{ TailorDesignPanel \} from '@\/components\/TailorDesign\/TailorDesignPanel';/);
  assert.match(source, /import \{ listTailorDesigns, type TailorDesignBundle \} from '@\/services\/tailorDesign';/);
  assert.match(source, /<TabsTrigger value="planning"[^>]*>Planning Jahit<\/TabsTrigger>/);
  assert.match(source, /<TabsTrigger value="design"[^>]*>Register Design<\/TabsTrigger>/);
  assert.match(source, /<TailorDesignPanel[\s\S]*?canManage=\{canManage\}[\s\S]*?onChange=\{\(\) => \{ void refreshDesigns\(\); \}\}[\s\S]*?onPlan=\{\(tailor: string, designKey: string\) => \{ void openPlanForDesign\(tailor, designKey\); \}\}/);
  assert.doesNotMatch(source, /Simulasi Scan|startScan|<TabsTrigger value="scan"/);
});

test('pilihan PO memakai product_note dan disaring desain approved penjahit terpilih', () => {
  assert.match(source, /eligiblePoOptions\(designBundle, form\.namaPenjahit, codeOptions, planSeed\?\.designKey\)/);
  assert.match(source, /options=\{poChoiceOptions\}/);
  assert.match(source, /value=\{form\.productionCode\}/);
  assert.match(source, /value: option\.value,/);
  assert.doesNotMatch(source, /clientCodeChoices|konveksiCodeFor/, 'kode client tidak lagi menjadi kunci pilihan');
});

test('tab tidak aktif tidak memakan tinggi layar dan panel Register Design tetap ber-padding', () => {
  const tabs = [...source.matchAll(/<TabsContent value="(planning|design)" className="([^"]+)">/g)];
  assert.equal(tabs.length, 2);
  for (const tab of tabs) {
    assert.ok(
      tab[2].includes('data-[state=inactive]:hidden'),
      `TabsContent ${tab[1]} harus menyembunyikan state inactive`,
    );
  }
  assert.match(
    source,
    /<TabsContent value="design"[^>]*>\s*<div className=\{cn\('flex flex-col flex-1 min-h-0 overflow-y-auto pt-2 pb-3', TABLE_TEMPLATE_EDGE_PAD\)\}>\s*<TailorDesignPanel/,
  );
});

test('approval tunggal, bulk, dan simpan memblokir serta menampilkan penolakan backend', () => {
  assert.match(source, /unqualifiedApprovalRows\(designBundle, selected\)/);
  assert.match(source, /if \(status === 'approved'\)/);
  assert.match(source, /isTailorEligible\(designBundle, row\.namaPenjahit, row\.productNote, row\.product\)/);
  assert.match(source, /describeDesignError\(error\.message\)/);
  assert.match(source, /requiresDraftReset\(editTarget, payload\)/);
  assert.match(source, /resetDraft \? \{ \.\.\.payload, status: 'draft' \} : payload/);
  assert.match(source, /role="alert"/);
});
