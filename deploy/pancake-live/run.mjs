import { readFileSync, lstatSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const file = '/etc/konveksi-pancake/live.env';
const script = fileURLToPath(new URL('./pancake-sync.mjs', import.meta.url));
const mode = process.argv[2];
function fail(reason) {
  console.error(`pancake: ${reason}`);
  process.exit(78);
}

if (process.argv.length !== 3 || !['check', 'dry', 'sync'].includes(mode)) fail('invalid mode');
if (!process.getuid()) fail('refusing root');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) fail('Node 22.18+ required');

// Do not source shell code or import arbitrary options into the Node environment.
const config = new Map();
try {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
    fail('expected dedicated account-owned 0600 regular env file');
  }
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const pair = /^([A-Z_]+)=([^\s'"\x00]+)$/.exec(line);
    if (!pair || config.has(pair[1])) fail('invalid or duplicate setting');
    config.set(pair[1], pair[2]);
  }
} catch {
  fail('cannot read live.env');
}
const required = ['PANCAKE_API_KEY', 'PANCAKE_SHOP_ID', 'PG_PASSWORD', 'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER'];
if (required.some((name) => !config.has(name)) || config.size !== required.length) fail('unexpected or missing settings');
if (config.get('PGHOST') !== '127.0.0.1' || !/^[1-9]\d{0,4}$/.test(config.get('PGPORT')) ||
    Number(config.get('PGPORT')) > 65535 || config.get('PGDATABASE') !== 'postgres' ||
    config.get('PGUSER') !== 'konveksi_pancake_sync' || !/^\d+$/.test(config.get('PANCAKE_SHOP_ID'))) {
  fail('unexpected database target, role or shop format');
}
const env = { PATH: '/usr/bin:/bin', NODE_ENV: 'production', PANCAKE_ENV_FILE: file,
  PANCAKE_CONCURRENCY: '2', PGCONNECT_TIMEOUT: '10', PGOPTIONS: '-c lock_timeout=5s' };
function child(args, timeout) {
  const result = spawnSync(process.execPath, args, { env, timeout, killSignal: 'SIGKILL',
    encoding: 'utf8', maxBuffer: 128 * 1024 });
  // Never forward raw provider or driver errors to journald.
  if (result.status !== 0) {
    console.error(`pancake: ${mode} failed (${result.error?.code ?? result.signal ?? result.status})`);
    process.exit(1);
  }
  return result.stdout;
}
child(['--check', script], 5000);
child(['--input-type=module', '-e', "import pg from 'pg'; if (!pg.Client) process.exit(1)"], 5000);
if (mode === 'check') {
  console.log('pancake: offline configuration and dependency checks passed');
  process.exit(0);
}
if (mode === 'sync') {
  try {
    const approval = lstatSync('/etc/konveksi-pancake/allow-sync');
    if (!approval.isFile() || approval.uid !== 0 || (approval.mode & 0o022)) fail('unsafe approval file');
  } catch {
    fail('writes not approved');
  }
}
const output = child(['--max-old-space-size=768', script, ...(mode === 'dry' ? ['--dry-run'] : [])], 570000);
for (const name of ['products', 'variations', 'purchases']) {
  if (!new RegExp(`^pancake-sync fetch ${name}: rows=[1-9]\\d* pages=\\d+ reported=\\d+ complete=true `, 'm').test(output)) {
    fail('incomplete or empty collection; inspect mirror before continuing');
  }
}
if (mode === 'dry') {
  const summary = JSON.parse(output.match(/^pancake-sync dry-run ok: (\{[\d\w":,]+\}) /m)?.[1] ?? '{}');
  for (const key of ['products', 'variations', 'purchases', 'stock_items']) {
    if (!(Number.isSafeInteger(summary[key]) && summary[key] > 0)) fail('empty dry-run scope');
    console.log(`dry ${key}=${summary[key]}`);
  }
} else {
  const count = output.match(/^pancake-sync ok: .* items_synced=(\d+) duration=/m)?.[1];
  if (!count) fail('missing sync summary');
  console.log(`pancake: items_synced=${count}`);
}
