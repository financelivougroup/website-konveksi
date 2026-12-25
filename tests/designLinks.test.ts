import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  findDesignLink, isSameDesign, linkedDesignCodes, parseDesignLinks, productionNamesOf, sampleForPdff, sampleMismatch, sampleNameOf, type DesignLink,
} from '../src/lib/designLinks.ts';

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
  assert.match(sampleMismatch(links, gena, sample('SMPL_LVU-01_AT-21', 'Pleats Pants', '2'))!, /client lain/);
  const seraphine = { clientId: '1', productId: 'LVU-TOP-04', product: 'Seraphine Top' };
  assert.equal(sampleMismatch(links, seraphine, sample('SMPL_LVU-20_AT-1', 'Tee Top')), null);
  assert.equal(isSameDesign(links, seraphine, sample('SMPL_LVU-20_AT-1', 'Tee Top')), false);
  assert.equal(isSameDesign(links, gena, sample('SMPL_LVU-01_AT-4', 'Pleats Pants')), true);
  assert.match(sampleMismatch(links, { clientId: '1', productId: '', product: 'Lily Dress' }, sample('SMPL_LVU-20_AT-1', 'Tee Top'))!, /beda dengan sample/);
});

test('an unlinked PDFF is only auto-filled when exactly one sample shares its name', () => {
  const card = (name: string, sampleCode: string, attempt: number) => ({ clientId: '1', name, sampleCode, attempt });
  const order = { clientId: '1', productId: 'LVU-TOP-04', product: 'Seraphine Top' };
  assert.equal(sampleForPdff(links, order, [card('Tee Top', 'SMPL_LVU-20', 1)]), null);
  assert.equal(sampleForPdff(links, order, [card('seraphine top', 'SMPL_LVU-21', 1)])?.sampleCode, 'SMPL_LVU-21');
  assert.equal(sampleForPdff(links, order, [card('Seraphine Top', 'SMPL_LVU-21', 1), card('Seraphine Top', 'SMPL_LVU-22', 1)]), null);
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
