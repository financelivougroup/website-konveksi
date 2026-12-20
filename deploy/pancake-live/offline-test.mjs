// Run from deploy/pancake-live after npm ci. Never invoke a real provider or DB.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = mkdtempSync(resolve('.offline-'));
try {
  const file = `${dir}/live.env`;
  const config = `PANCAKE_API_KEY=fake-only
PANCAKE_SHOP_ID=1
PGHOST=127.0.0.1
PGPORT=5432
PGDATABASE=postgres
PGUSER=konveksi_pancake_sync
PG_PASSWORD=fake-only
`;
  writeFileSync(file, config, { mode: 0o600 });
  writeFileSync(`${dir}/run.mjs`, readFileSync('run.mjs', 'utf8').replaceAll('/etc/konveksi-pancake', dir));
  const script = readFileSync('../../scripts/pancake-sync.mjs', 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(`${dir}/pancake-sync.mjs`, `
    if (!process.argv.includes('--dry-run')) process.exit(99);
    pg.Client.prototype.connect = () => { throw new Error('unexpected DB access'); };
    globalThis.fetch = async url => {
      const name = new URL(url).pathname.split('/').pop();
      const rows = { purchases: [{id:1, tags:[1229000046], inserted_at:'2025-01-01', items:[{id:1, product_id:1}]}],
        products:[{id:1}], variations:[{id:1, product_id:1}], brand:[] }[name];
      return Response.json({success:true, total_entries:rows.length, total_pages:1, data:rows});
    };
  ` + script);
  function test(mode, status, pattern) {
    const result = spawnSync(process.execPath, [`${dir}/run.mjs`, mode], {
      env: { PGUSER: 'postgres' }, encoding: 'utf8', timeout: 15000,
    });
    const output = result.stdout + result.stderr;
    assert.doesNotMatch(output, /fake-only/);
    assert.equal(result.status, status, output);
    assert.match(output, pattern);
  }
  test('check', 0, /checks passed/);
  test('dry', 0, /dry stock_items=1/);
  test('sync', 78, /not approved/);
  test('invalid', 78, /invalid mode/);
  writeFileSync(file, config.replace('konveksi_pancake_sync', 'postgres'));
  test('check', 78, /unexpected database/);
  chmodSync(file, 0o644);
  test('check', 78, /0600/);
  console.log('offline checks passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
