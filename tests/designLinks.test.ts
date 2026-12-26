import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  designChoices, findDesignLink, isSameDesign, linkedDesignCodes, parseDesignLinks, productionNamesOf, sampleForPdff, sampleMismatch, sampleNameOf, sharedDesignCode, type DesignLink,
} from '../src/lib/designLinks.ts';
import type { Design } from '../src/lib/designRegister.ts';
import type { SamplingRequest } from '../src/types/sampling.ts';

const base: DesignLink = { clientId: '1', client: 'Livou', productId: 'LVU-PNT-02', product: 'Gena Pants', orders: 3, sampleCode: 'SMPL_LVU-01', sampleProduct: 'Pleats Pants' };
const links: DesignLink[] = [
  base,
  { ...base, productId: 'LVU-PNT-08', product: 'Row Pants', sampleCode: 'SMPL_LVU-14', sampleProduct: 'Row Pants' },
  { ...base, productId: 'LVU-TOP-04', product: 'Seraphine Top', sampleCode: null, sampleProduct: null },
  { ...base, clientId: '2', client: 'Cassca', productId: 'CSC-PNT-02', product: 'Noir Pants', sampleCode: 'SMPL_CSC-14', sampleProduct: 'Mii Pants' },
];
const sample = (sampleCode: string, product: string, clientId = '1') => ({ sampleCode, product, clientId });

test('links are found by client id or client name, ignoring case and spaces', () => {
  assert.equal(findDesignLink(links, '1', ' lvu-pnt-02 ')?.product, 'Gena Pants');
  assert.equal(findDesignLink(links, ' livou', 'LVU-PNT-02')?.sampleProduct, 'Pleats Pants');
  assert.equal(findDesignLink(links, 'Cassca', 'LVU-PNT-02'), undefined);
  assert.equal(findDesignLink(links, '1', ''), undefined);
});

test('the sample name is only shown when it differs from the production name', () => {
  assert.equal(sampleNameOf(links, { brand: 'Livou', productId: 'LVU-PNT-02', product: 'Gena Pants' }), 'Pleats Pants');
  assert.equal(sampleNameOf(links, { brand: 'Livou', productId: 'LVU-PNT-08', product: 'row  pants' }), null);
  assert.equal(sampleNameOf(links, { brand: 'Livou', productId: 'LVU-TOP-04', product: 'Seraphine Top' }), null);
  assert.deepEqual(productionNamesOf(links, { clientId: 1, sampleCode: 'AD_LVU-01_AT-4', product: 'Pleats Pants' }), ['Gena Pants']);
  assert.deepEqual(productionNamesOf(links, { clientId: 1, sampleCode: 'SMPL_LVU-14_AT-2', product: 'Row Pants' }), []);
});

test('searching a production name or Product ID reaches the sample design', () => {
  assert.deepEqual(linkedDesignCodes(links, 'gena'), ['SMPL_LVU-01']);
  assert.deepEqual(linkedDesignCodes(links, 'csc-pnt'), ['SMPL_CSC-14']);
  assert.deepEqual(linkedDesignCodes(links, 'seraphine'), []);
  assert.deepEqual(linkedDesignCodes(links, '  '), []);
});

test('a linked product only accepts its own design; an unlinked one needs a Product ID when names differ', () => {
  const gena = { clientId: '1', productId: 'LVU-PNT-02', product: 'Gena Pants' };
  assert.equal(sampleMismatch(links, gena, sample('SMPL_LVU-01_AT-21', 'Pleats Pants')), null);
  assert.match(sampleMismatch(links, gena, sample('SMPL_LVU-14_AT-2', 'Row Pants'))!, /tersambung ke Pleats Pants \(SMPL_LVU-01\)/);
  assert.match(sampleMismatch(links, gena, sample('SMPL_CSC-14_AT-1', 'Mii Pants', '2'))!, /client lain/);
  const seraphine = { clientId: '1', productId: 'LVU-TOP-04', product: 'Seraphine Top' };
  assert.equal(sampleMismatch(links, seraphine, sample('SMPL_LVU-20_AT-1', 'Tee Top')), null);
  assert.equal(isSameDesign(links, seraphine, sample('SMPL_LVU-20_AT-1', 'Tee Top')), false);
  assert.equal(isSameDesign(links, gena, sample('SMPL_LVU-01_AT-4', 'Pleats Pants')), true);
  assert.match(sampleMismatch(links, { clientId: '1', productId: '', product: 'Lily Dress' }, sample('SMPL_LVU-20_AT-1', 'Tee Top'))!, /beda dengan sample/);
});

test('an unlinked PDFF is only auto-filled when exactly one sample shares its name', () => {
  const card = (sampleName: string, sampleCode: string, attempt: number) => ({ clientId: '1', sampleClientId: '1', sampleName, sampleCode, attempt });
  const order = { clientId: '1', productId: 'LVU-TOP-04', product: 'Seraphine Top' };
  assert.equal(sampleForPdff(links, order, [card('Tee Top', 'SMPL_LVU-20', 1)]), null);
  assert.equal(sampleForPdff(links, order, [card('seraphine top', 'SMPL_LVU-21', 1)])?.sampleCode, 'SMPL_LVU-21');
  assert.equal(sampleForPdff(links, order, [card('Seraphine Top', 'SMPL_LVU-21', 1), card('Seraphine Top', 'SMPL_LVU-22', 1)]), null);
});

test('an unlinked PDFF is matched on the Sampling name, never on the production name shown on the card', () => {
  const card = { clientId: '1', sampleClientId: '1', name: 'Gena Pants', sampleName: 'Pleats Pants', sampleCode: 'SMPL_LVU-01', attempt: 12 };
  const order = { clientId: '1', productId: 'LVU-PNT-99', product: 'Pleats Pants' };
  assert.equal(sampleForPdff(links, order, [card]), card);
  assert.equal(sampleForPdff(links, { ...order, product: 'Gena Pants' }, [card]), null);
});

const lume: DesignLink = { ...base, productId: 'LVU-PNT-05', product: 'Lume Satin Pants', sampleCode: 'SMPL_CSC-04', sampleProduct: 'Satin Pants' };
const satin = sample('SMPL_CSC-04_AT-14', 'Satin Pants', '2');

test('Livou and Cassca share a sample only through an exact link of that Product ID, in both directions', () => {
  const shared = [...links, lume, { ...base, clientId: '2', client: 'Cassca', productId: 'CSC-PNT-09', product: 'Noir Pleats' }];
  const order = { clientId: '1', productId: ' lvu-pnt-05 ', product: 'Lume Satin Pants' };
  assert.equal(sampleMismatch(shared, order, satin), null);
  assert.equal(isSameDesign(shared, order, satin), true);
  assert.equal(sampleMismatch(shared, { clientId: '2', productId: 'CSC-PNT-09', product: 'Noir Pleats' }, sample('AD_LVU-01_AT-4', 'Pleats Pants')), null);
  // Desain pasangan yang lain, produk yang belum tersambung, dan order tanpa Product ID tetap ditolak walau namanya sama.
  for (const [refused, partner] of [
    [order, sample('SMPL_CSC-09_AT-3', 'A-line Skirt', '2')],
    [{ clientId: '1', productId: 'LVU-PNT-02', product: 'Gena Pants' }, satin],
    [{ clientId: '1', productId: 'LVU-TOP-04', product: 'Satin Pants' }, satin],
    [{ clientId: '1', productId: 'LVU-PNT-77', product: 'Satin Pants' }, satin],
    [{ clientId: '1', productId: '', product: 'Satin Pants' }, satin],
    [{ clientId: null, productId: 'LVU-PNT-05', product: 'Lume Satin Pants' }, satin],
  ] as const) {
    assert.equal(sampleMismatch(shared, refused, partner), 'Sample ini milik client lain.');
    assert.equal(isSameDesign(shared, refused, partner), false);
  }
  // Produk yang tersambung ke desain pasangan tidak boleh memakai desain miliknya sendiri.
  assert.match(sampleMismatch(shared, order, sample('SMPL_LVU-01_AT-21', 'Pleats Pants'))!, /tersambung ke Satin Pants \(SMPL_CSC-04\)/);
});

test('other clients never share a sample, even with a link that points at another client', () => {
  const foreign = { ...base, clientId: '3', client: 'Jojocara', productId: 'JCR-PNT-01', product: 'Palazo Pants' };
  assert.equal(sharedDesignCode([foreign], '3', 'JCR-PNT-01'), null);
  assert.equal(sampleMismatch([foreign], { clientId: '3', productId: 'JCR-PNT-01', product: 'Palazo Pants' }, sample('SMPL_LVU-01_AT-21', 'Pleats Pants')), 'Sample ini milik client lain.');
  assert.equal(sharedDesignCode([lume], 'Livou', 'LVU-PNT-05'), 'SMPL_CSC-04');
  assert.equal(sharedDesignCode([lume], '1', 'LVU-PNT-02'), null);
});

test('a PDFF picks the borrowed card of its linked design, and never a partner sample by name', () => {
  const card = (clientId: string, attempt: number) => ({ clientId, sampleClientId: '2', sampleName: 'Satin Pants', sampleCode: 'SMPL_CSC-04', attempt });
  const cards = [card('2', 14), card('1', 11), card('1', 14)];
  assert.equal(sampleForPdff([lume], { clientId: '1', productId: 'LVU-PNT-05', product: 'Lume Satin Pants' }, cards), cards[2]);
  assert.equal(sampleForPdff([lume], { clientId: '1', productId: 'LVU-PNT-30', product: 'Satin Pants' }, [cards[2]]), null);
  assert.equal(sampleForPdff([lume], { clientId: '2', productId: 'CSC-PNT-30', product: 'Satin Pants' }, cards), cards[0]);
});

test('Nama Produksi offers own designs first, then the partner brand; other clients only their own', () => {
  const request = (id: string, sampleCode: string, product: string, clientId: string) => ({ id, sampleCode, product, clientId, attempts: [] }) as unknown as SamplingRequest;
  const design = (id: number, clientId: number, brand: string, sampleCode: string, product: string, sharedFrom?: string) => ({ id, clientId, brand, sampleCode, product, sharedFrom }) as unknown as Design;
  const requests = [
    request('a', 'SMPL_LVU-14_AT-2', 'Row Pants', '1'), request('b', 'SMPL_LVU-01_AT-12', 'Pleats Pants', '1'),
    request('c', 'SMPL_CSC-04_AT-14', 'Satin Pants', '2'), request('d', 'SMPL_CSC-04_AT-11', 'Satin Pants', '2'), request('e', 'SMPL_CSC-02_AT-4', 'Barrel Shirt', '2'),
    request('f', 'SMPL_JCR-01_AT-1', 'Lily Dress', '3'),
  ];
  const register = [
    design(-4, 1, 'Livou', 'SMPL_LVU-30', 'Aruna Top'), design(30, 1, 'Livou', 'SMPL_CSC-04', 'Satin Pants', 'Cassca'),
    design(11, 2, 'Cassca', 'SMPL_CSC-04', 'Satin Pants'), design(31, 2, 'Cassca', 'SMPL_LVU-01', 'Pleats Pants', 'Livou'),
  ];
  const lily = { ...base, clientId: '3', client: 'Jojocara', productId: 'JCR-DRS-02', product: 'Lily Dress', sampleCode: 'SMPL_JCR-01' };
  const own = ['SMPL_LVU-30', 'SMPL_LVU-01', 'SMPL_LVU-14'];
  const partner = ['SMPL_CSC-02', 'SMPL_CSC-04'];
  const choices = designChoices([...links, lily], requests, register);
  assert.deepEqual(choices.get('1')?.map(group => group.code), [...own, ...partner]);
  assert.deepEqual(choices.get('2')?.map(group => group.code), [...partner, ...own]);
  assert.deepEqual(choices.get('3')?.map(group => group.code), ['SMPL_JCR-01']);
  // Brand pasangan yang belum punya produk tetap dikenali dari Register.
  assert.deepEqual(designChoices([base], requests, register).get('1')?.map(group => group.code), [...own, ...partner]);
});

test('the parser rejects a response that lost its codes', () => {
  assert.equal(parseDesignLinks([base]).length, 1);
  assert.throws(() => parseDesignLinks([{ ...base, productId: '' }]));
  assert.throws(() => parseDesignLinks({}));
});

test('the migration guards both the save and the Costing step by code and keeps the tables private', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261224124500_design_product_links.sql', import.meta.url), 'utf8');
  assert.match(sql, /revoke all on public\.design_product_links from public, anon, authenticated/);
  assert.match(sql, /design_product_link_ensure\(s\.client_id, o->>'productId'/);
  assert.match(sql, /unique \(client_id, product_id\)/);
});
