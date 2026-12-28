#!/usr/bin/env node
/**
 * UAT tulis HANYA untuk dev lokal. Jalankan dari root dengan Vite --strictPort
 * 127.0.0.1:5184 (VITE_SUPABASE_URL=http://127.0.0.1:54421), Playwright dan
 * Chromium. FINANCE_MCP_ROOT boleh menunjuk checkout berisi deploy.ops.phase1mcp;
 * FINANCE_SHOTS harus di luar repo. Python sistem perlu bcrypt; tidak ada kata
 * sandi tetap. Cadangan + manifest privat ada di TMPDIR. control_events adalah
 * jurnal append-only: hanya hitung perubahan, jangan matikan pemicunya.
 */
'use strict';
const assert = require('node:assert/strict');
const { randomUUID: uuid, randomBytes, randomInt } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, openSync, closeSync, realpathSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve, sep } = require('node:path');
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:5184', API = 'http://127.0.0.1:54421';
const ROOT = resolve(__dirname, '..');
const DESK = ['kas-kecil', 'mutasi-bank', 'rekonsiliasi'];
const LOCKED = 'Transaksi ini sudah direkonsiliasi. Lepas pasangannya dulu di Rekonsiliasi.';
const tables = `cash_accounts cash_month_balances cash_topups cash_topup_comments bank_mutations
 bank_mutation_imports bank_mutation_matches expense_entries invoice_payments invoices bulan_status
 profiles dashboard_access_members dashboard_access_roles control_events auth.users auth.identities
 auth.sessions auth.refresh_tokens auth.audit_log_entries auth.mfa_amr_claims staff_benefit_payments
 staff_settlement_release invoice_payment_files register_penjahit audit_logs kpi_audit deletion_cleanup_jobs
 deleted_business_references`.split(/\s+/);
const tag = 'uji' + randomBytes(5).toString('hex');
const calendar = {}, who = {}, writes = [], faults = [];
const ids = {
  finance: uuid(), staff: uuid(), viewer: uuid(), role: uuid(), invoice: uuid(), payment: uuid(), file: uuid(),
  benefit: uuid(), operator: randomInt(800000000, 900000000), expense: randomInt(910000000, 920000000),
  wage: randomInt(930000000, 940000000),
};
const account = '000' + randomInt(1000000, 9999999);
const users = ['finance', 'staff', 'viewer'];
const passwords = Object.fromEntries(users.map(k => [k, randomBytes(24).toString('base64url')]));
const userIds = users.map(k => `'${ids[k]}'`).join(',');
let dir, shots, browser, before, lastStage, active = false;
const log = message => { lastStage = message; console.log(message); };
const save = (name, data) => writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2), { mode: 0o600 });
const guard = `do $$ begin if current_database() <> 'konveksi_local' or current_user <> 'konveksi_local_admin'
  then raise exception 'BUKAN_DEV_LOKAL'; end if; end $$;`;
function sql(query) {
  // Tidak mengirim SQL/rahasia lewat argv atau log. Hanya helper dev, termasuk saat membersihkan.
  const proc = spawnSync('python3', ['-B', '-c', `import sys, json
from deploy.ops.phase1mcp import call
print(json.dumps(call(sys.stdin.read(), False)))`], {
    cwd: process.env.FINANCE_MCP_ROOT || ROOT, input: guard + query, encoding: 'utf8', timeout: 80000,
  });
  if (proc.status !== 0) {
    const hint = proc.stderr?.match(/(?:ValueError|ModuleNotFoundError): ([^\n]+)/)?.[1] ?? '';
    throw Error(`MCP lokal gagal: ${hint.replace(/['"].*/g, '').slice(0, 90)}`);
  }
  return JSON.parse(proc.stdout);
}
function one(query) { const rows = sql(query); assert.equal(rows.length, 1); return rows[0]; }
function digest(table, where = '') {
  return `select '${table}' tbl,count(*) n,md5(coalesce(string_agg(h,'' order by h),'')) digest
    from (select md5(to_jsonb(t)::text) h from ${table} t ${where}) z`;
}
function snapshot(name) {
  const rows = sql(tables.map(t => digest(t)).join(' union all '));
  assert.equal(rows.length, tables.length);
  const data = Object.fromEntries(rows.map(r => [r.tbl, r]));
  save(name, data);
  return data;
}
async function preflight() {
  for (const [value, wanted] of [[process.env.VITE_SUPABASE_URL, API], [process.env.BASE_URL, APP], [process.env.SUPABASE_URL, API]]) {
    if (value && value !== wanted) throw Error('Menolak target selain dev lokal.');
  }
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) throw Error('Gunakan Docker lokal standar.');
  if (process.argv.length > 2) throw Error('Tidak menerima target dari argumen.');
  const resp = await fetch(APP + '/src/lib/supabase.ts', { redirect: 'error' });
  const code = await resp.text();
  if (!resp.ok || !/"DEV":\s*true/.test(code) || !/"VITE_SUPABASE_URL":\s*"http:\/\/127\.0\.0\.1:54421"/.test(code)) {
    throw Error('Vite lokal tidak menunjuk API dev loopback.');
  }
  const db = one(`select current_database() db,to_char(now() at time zone 'Asia/Jakarta','YYYY-MM-DD') today,
    to_char((now() at time zone 'Asia/Jakarta')-interval '1 month','YYYY-MM') prev,
    to_char((now() at time zone 'Asia/Jakarta')+interval '1 month','YYYY-MM') future,
    exists(select from pg_proc where proname='finance_desk_require') ready`);
  assert.equal(db.db, 'konveksi_local'); assert.ok(db.ready);
  Object.assign(calendar, db, { period: db.today.slice(0, 7), date: db.today.split('-').reverse().join('/') });
  const inRepo = d => d === ROOT || d.startsWith(ROOT + sep);
  assert.ok(!inRepo(realpathSync(tmpdir())), 'TMPDIR harus di luar repo');
  dir = mkdtempSync(join(tmpdir(), 'finance-desk-'));
  shots = realpathSync(process.env.FINANCE_SHOTS || dir);
  assert.ok(!inRepo(shots), 'Simpan gambar di luar repo');
  console.log('Bukti privat:', dir);
  const dump = join(dir, 'dev.dump'), file = openSync(dump, 'wx', 0o600);
  try {
    const res = spawnSync('docker', ['exec', 'konveksi-postgres-test', 'pg_dump', '-U', 'konveksi_local_admin', '-d', 'konveksi_local', '-Fc'],
      { stdio: ['ignore', file, 'pipe'], timeout: 120000 });
    assert.equal(res.status, 0, 'pg_dump gagal');
  } finally { closeSync(file); }
  assert.ok(statSync(dump).size > 1000);
  const check = openSync(dump, 'r');
  try {
    assert.equal(spawnSync('docker', ['exec', '-i', 'konveksi-postgres-test', 'pg_restore', '-l'],
      { stdio: [check, 'ignore', 'pipe'] }).status, 0, 'Cadangan tidak terbaca');
  } finally { closeSync(check); }
  before = snapshot('before');
  const [cutoff] = sql("select coalesce(max(at),'-infinity')::text as at from control_events");
  calendar.auditCutoff = cutoff.at;
  save('audit-before', cutoff);
  const free = one(`select not exists (select from cash_month_balances where account_id='deposit-cash'
    and period in ('${calendar.prev}','${calendar.period}')) and not exists(select from bank_mutations where account_no='${account}')
    and not exists(select from expense_entries where id in (${ids.wage},${ids.expense})) and not exists(select from register_penjahit where id=${ids.operator})
    and not exists(select from auth.users where id in (${userIds}))
    and not exists(select from dashboard_access_roles where id='${ids.role}')
    and not exists(select from invoices where id='${ids.invoice}')
    and not exists(select from invoice_payments where id='${ids.payment}')
    and not exists(select from invoice_payment_files where id='${ids.file}')
    and not exists(select from staff_benefit_payments where id='${ids.benefit}') as ok`);
  assert.ok(free.ok, 'Data tidak kosong untuk kasus uji ini; tidak akan menimpa data.');
  console.log('Baseline', before.expense_entries.n, 'expense,', before.invoice_payments.n, 'pembayaran,', before.control_events.n, 'audit');
}
function provision() {
  const hashes = spawnSync('/usr/bin/python3', ['-B', '-c', `import bcrypt,sys,json
print(json.dumps([bcrypt.hashpw(p.encode(),bcrypt.gensalt(rounds=10)).decode() for p in json.load(sys.stdin)]))`],
    { input: JSON.stringify(Object.values(passwords)), encoding: 'utf8' });
  assert.equal(hashes.status, 0, 'bcrypt Python diperlukan');
  const digests = JSON.parse(hashes.stdout);
  const values = users.map((key, i) => {
    const name = `${tag}_${key}`, role = key === 'staff' ? 'staff' : 'finance';
    const display = { finance: 'Finance Contoh', viewer: 'Pembaca Contoh', staff: 'Staf Contoh' }[key];
    const meta = { provider: 'email', providers: ['email'], dashboard_provision: { username: name, displayName: display, role, actor: ids.owner } };
    return `('00000000-0000-0000-0000-000000000000','${ids[key]}','authenticated','authenticated','${name}@konveksi.local',
      '${digests[i]}',now(),'${JSON.stringify(meta)}','{}',now(),now(),'','','','')`;
  });
  const { today, period } = calendar;
  save('ids', { tag, account, ids });
  active = true;
  const seeded = one(`insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,
    raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new) values ${values.join(',')};
    insert into auth.identities(provider_id,user_id,identity_data,provider,created_at,updated_at)
    select id::text,id,jsonb_build_object('sub',id::text,'email',email,'email_verified',true),'email',now(),now() from auth.users where id in (${userIds});
    insert into dashboard_access_roles(id,name,base,system_role,builtin,rules) values ('${ids.role}','Baca ${tag}','finance',false,false,
      '{"kas-kecil":"view","mutasi-bank":"view","rekonsiliasi":"view"}');
    insert into dashboard_access_members(user_id,role_id,base) values ('${ids.viewer}','${ids.role}','finance');
    insert into register_penjahit(id,pic_penjahit,posisi,status,tanggal_mulai_bekerja) values (${ids.operator},'Contoh ${tag}','Penjahit','Aktif','${today}');
    insert into expense_entries(id,entry_date,invoice_number,nama_barang,flow_transaction,pic,vendor_name,quantity,unit_price,shipping_admin,
      discount_cashback,type_name,main_category_name,sub_category_name,item_name,created_at,updated_at,staff_id,benefit_payment_id) values
      (${ids.expense},'${today}','EXP-${tag}','Benang ${tag}','BANK TRANSFER','Contoh','Toko Contoh',1,35000,0,0,'BIAYA','BAHAN','JAHIT','BENANG',now(),now(),null,null),
      (${ids.wage},'${today}','BNF-${tag}','Benefit ${tag}','BANK TRANSFER','Contoh','Contoh ${tag}',1,55000,0,0,'BIAYA','MANPOWER','BENEFIT','BENEFIT',now(),now(),${ids.operator},'${ids.benefit}');
    insert into staff_benefit_payments(id,staff_id,expense_id,actor,amount,paid_date,cutoff_month,reason,request_id,allocations)
      values ('${ids.benefit}',${ids.operator},${ids.wage},'${ids.finance}',55000,'${today}','${period}-01','Uji ${tag}',gen_random_uuid(),'[]');
    insert into invoices(id,invoice_code,invoice_date,month_year,client_name,client_code,billing_type,billing_type_code,pcs_linked,unit_price,
      total_amount,finance_validation,created_at,updated_at,auto_created,work_code)
      values ('${ids.invoice}','INV-${tag}','${today}','${period}','Toko ${tag}','UJI','Manpower','MP',1,90000,90000,'Paid',now(),now(),false,'PO-${tag}');
    insert into invoice_payments(id,invoice_id,payment_date,payment_type,amount,created_at,updated_at)
      values ('${ids.payment}','${ids.invoice}','${today}','cash',90000,now(),now());
    insert into invoice_payment_files(id,payment_id,file_name,file_path,file_url,uploaded_at) values
      ('${ids.file}','${ids.payment}','contoh.pdf','${ids.invoice}/${ids.payment}/contoh.pdf','https://example.invalid/contoh.pdf',now());
    select (select count(*) from profiles where id in (${userIds})) n, (select count(*) from finance_desk_sources where ref in
      ('${ids.expense}','${ids.wage}','${ids.payment}')) sources, (select count(*) from dashboard_access_members where user_id='${ids.viewer}') members`);
  assert.deepEqual(seeded, { n: 3, sources: 3, members: 1 });
}

// Ambil ID juga bila respons putus sesudah commit. Jangan menyapu berdasarkan waktu atau nomor urut.
function inventory() {
  const owned = {
    balances: `cash_month_balances where recorded_by='${ids.finance}' and account_id='deposit-cash' and period in ('${calendar.prev}','${calendar.period}') and note like '${tag} %'`,
    topups: `cash_topups where submitted_by='${ids.finance}' and note like '${tag} %'`,
    comments: `cash_topup_comments where author in (${userIds}) and body like '${tag} %'`,
    imports: `bank_mutation_imports where imported_by='${ids.finance}' and account_no='${account}'`,
    mutations: `bank_mutations where imported_by='${ids.finance}' and account_no='${account}'`,
    matches: `bank_mutation_matches where matched_by='${ids.finance}' and mutation_id in (select id from bank_mutations where imported_by='${ids.finance}' and account_no='${account}')`,
    authLogs: `auth.audit_log_entries where payload->>'actor_id' in (${userIds})`,
  };
  return one('select ' + Object.entries(owned).map(([key, from]) =>
    `array(select id from ${from}) as "${key}"`).join(','));
}
const list = arr => arr.map(id => { assert.match(id, /^[0-9a-f-]{36}$/); return `'${id}'`; }).join(',') || 'null';
function cleanup() {
  if (!active) return;
  const made = inventory();
  save('ids', { tag, ids, account, made });
  const targets = [
    ['bank_mutation_matches', made.matches], ['bank_mutations', made.mutations], ['bank_mutation_imports', made.imports],
    ['cash_topup_comments', made.comments], ['cash_topups', made.topups], ['cash_month_balances', made.balances],
    ['invoice_payment_files', [ids.file]], ['invoice_payments', [ids.payment]], ['invoices', [ids.invoice]],
    ['staff_benefit_payments', [ids.benefit]], ['expense_entries', [ids.expense, ids.wage]], ['register_penjahit', [ids.operator]],
    ['dashboard_access_members', [ids.viewer], 'user_id'], ['dashboard_access_roles', [ids.role]],
    ['auth.audit_log_entries', made.authLogs], ['auth.users', users.map(k => ids[k])],
  ];
  const deletes = `update invoices set finance_validation='Collect Payment' where id='${ids.invoice}' and invoice_code='INV-${tag}';` + targets.map(([table, keys, field = 'id']) => {
    const values = keys.length && keys.every(Number.isSafeInteger) ? keys.join(',') : list(keys);
    return `delete from ${table} where ${field} in (${values});`;
  }).join('\n');
  const result = one(`${deletes} select (select count(*) from auth.users where id in (${userIds})) n`);
  assert.equal(result.n, 0);
  const after = snapshot('after');
  // Isolasi hanya ref dummy, bukan seluruh aktivitas Owner atau semua baris baru.
  const excluded = `where not ((
    (entity in ('profiles','dashboard_access_members') and ref in (${userIds})) or
    (entity='dashboard_access_roles' and ref='${ids.role}') or (entity='register_penjahit' and ref='${ids.operator}') or
    (entity='expense_entries' and ref in ('EXP-${tag}','BNF-${tag}')) or (entity='invoices' and ref='INV-${tag}') or
    (entity='invoice_payments' and ref='${ids.invoice}') or (entity='cash_topups' and ref in (${list(made.topups)})) or
    (entity='cash_month_balances' and ref in (${list(made.balances)})) or (entity='bank_mutation_imports' and ref in (${list(made.imports)})) or
    (entity='bank_mutation_matches' and coalesce(post->>'mutation_id',prev->>'mutation_id') in (${list(made.mutations)}))
  ) is true)`;
  const original = one(digest('control_events', `where at <= '${calendar.auditCutoff}'`));
  const other = one(`select count(*) n from control_events ${excluded} and at > '${calendar.auditCutoff}'`);
  console.log('Jurnal non-uji baru:', other.n);
  save('original-audit', original);
  const changed = tables.filter(t => {
    const current = t === 'control_events' ? original : after[t];
    return before[t].n !== current.n || before[t].digest !== current.digest;
  });
  console.log(`Pulih: ${tables.length - changed.length - (changed.includes('control_events') ? 0 : 1)} tabel. Audit append-only: ${before.control_events.n} → ${after.control_events.n}; hash audit lama sama: ${before.control_events.digest === original.digest}.`);
  assert.equal(changed.length, 0, 'Periksa perubahan: ' + changed.join(', '));
  active = false;
}
const desktop = { width: 1440, height: 900 }, phone = { width: 390, height: 844 };
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const dialog = p => p.locator('[role=dialog][data-state=open]').last();
const row = (scope, text) => scope.locator('tbody tr').filter({ hasText: text });
const tab = (p, name) => p.getByRole('tab', { name, exact: true }).click();
const show = locator => locator.waitFor({ state: 'visible' });
const absent = async locator => assert.equal(await locator.count(), 0);
const close = async p => { await p.keyboard.press('Escape'); await dialog(p).waitFor({ state: 'hidden' }); };
const rpcPath = name => `/rest/v1/rpc/${name}`;
const keys = new WeakMap();
function permit(req, url) {
  const route = url.pathname;
  // Font aplikasi, supaya ukuran pada gambar bukti sama dengan yang dilihat pengguna.
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return req.method() === 'GET';
  if (![APP, API].includes(url.origin)) return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return true;
  if (url.origin === APP) return route === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password';
  if (req.method() === 'PATCH') {
    const target = { '/rest/v1/expense_entries': ids.expense, '/rest/v1/invoice_payments': ids.payment }[route];
    return !!target && url.searchParams.get('id') === 'eq.' + target;
  }
  if (!route.startsWith('/rest/v1/rpc/') || req.method() !== 'POST') return false;
  const rpc = route.split('/').pop();
  if (/^(dashboard_access_me|cash_overview|cash_file|cash_movements|cash_topup_comments|bank_mutation_list|bank_reconcile_candidates|staff_settlement_read|expense_approval_list|control_audit|control_approvals|qr_customer_unpublished|production_lifecycle_states|production_preparation_get|order_entry_list|design_product_links)$/.test(rpc)) return true;
  const body = req.postDataJSON() || {}, input = body.p_input;
  const owns = id => typeof id === 'string' && Object.values(ids).includes(id);
  switch (rpc) {
    case 'cash_month_close': return input?.accountId === 'deposit-cash' && input.note.startsWith(tag + ' ') && [calendar.period, calendar.prev].includes(input.period);
    case 'cash_topup_submit': return input?.note.startsWith(tag + ' ') && owns(input.balanceId);
    case 'cash_topup_step': return owns(input?.id);
    case 'cash_topup_comment_add': return owns(body.p_topup) && body.p_body.startsWith(tag + ' ');
    case 'bank_mutation_import': return input?.accountNo === account && input.fileName.startsWith(tag);
    case 'bank_mutation_match': return owns(body.p_mutation) && Object.values(ids).map(String).includes(body.p_ref);
    case 'bank_mutation_unmatch': return owns(body.p_match);
    case 'bank_mutation_ignore': return body.p_ids?.length === 1 && owns(body.p_ids[0]);
    case 'permanent_delete_preview': case 'permanent_delete_execute':
      return body.p_ids?.length === 1 && ((body.p_module === 'expense_entries' && body.p_ids[0] === String(ids.expense)) ||
        (body.p_module === 'invoice_payments' && body.p_ids[0] === ids.payment));
    case 'staff_benefit_void': return body.p_payment === ids.benefit;
    default: return false;
  }
}
async function newPage(key, context) {
  if (!context) {
    context = await browser.newContext({ viewport: desktop, timezoneId: 'Asia/Jakarta', locale: 'id-ID', serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (permit(req, url)) {
        if (['POST','PATCH'].includes(req.method())) writes.push(url.pathname);
        return route.continue();
      }
      if (req.method() !== 'GET' && [APP, API].includes(url.origin)) console.log('Diblokir:', req.method(), url.pathname);
      return route.abort();
    });
  }
  const p = await context.newPage();
  p.setDefaultTimeout(30000); p.setDefaultNavigationTimeout(45000);
  p.on('pageerror', e => faults.push(e.name));
  keys.set(p, key);
  return p;
}
async function identity(p) {
  const { id, role, rules } = await p.evaluate(async () => {
    const { supabase } = await import('/src/lib/supabase.ts');
    const { data } = await supabase.rpc('dashboard_access_me');
    return data || {};
  });
  const key = keys.get(p);
  assert.equal(role, key === 'viewer' ? 'finance' : key);
  if (key === 'owner' && !ids.owner) {
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.ok(one(`select exists(select from profiles where id='${id}' and role='owner') ok`).ok);
    ids.owner = id;
  }
  assert.equal(id, ids[key], 'Sesi berubah saat navigasi');
  if (key === 'viewer') for (const view of DESK) assert.equal(rules[view], 'view');
}
async function login(key) {
  const p = await newPage(key);
  who[key] = p;
  await p.goto(APP + (key === 'owner' ? '/kas-kecil' : '/?login=1'), { waitUntil: 'domcontentloaded' });
  if (key !== 'owner') {
    await p.fill('#login-username', tag + '_' + key);
    await p.fill('#login-password', passwords[key]);
    const pending = p.waitForResponse(r => r.url().startsWith(APP + '/auth/v1/token?'));
    await button(p, 'Masuk').click();
    const auth = await pending;
    console.log('Login', key, auth.status());
    assert.ok(auth.ok(), 'Login akun uji gagal: ' + key);
  }
  await show(p.locator('nav[aria-label="Modul"]').first());
  await identity(p);
  return p;
}
async function visit(p, view, reload = false) {
  const url = APP + '/' + view + (keys.get(p) === 'owner' ? '' : '?login=1');
  if (reload && p.url() === url) await p.reload({ waitUntil: 'domcontentloaded' });
  else await p.goto(url, { waitUntil: 'domcontentloaded' });
  await show(p.locator('nav[aria-label="Modul"], [data-mobile-page-title], [data-mobile-title-fallback]').first());
  if (keys.get(p) === 'staff') await show(p.getByText(/Tidak ada akses ke modul ini/));
  else if (view === 'kas-kecil') await show(button(p, /^Deposit Cash/));
  else await show(p.getByRole('tab', { name: /^Semua \(/ }));
  await identity(p);
}
async function nav(p, name) {
  await p.locator('nav[aria-label="Modul"] button[aria-label="Keuangan"]').first().hover();
  await p.getByText(name, { exact: true }).last().click();
  await p.mouse.move(1200, 5); await p.keyboard.press('Escape');
}
async function shot(p, name) {
  await p.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))); });
  const size = await p.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
    dialogs: [...document.querySelectorAll('[role="dialog"][data-state="open"]')].map(el => [el.clientWidth, el.scrollWidth]) }));
  assert.ok(size.scroll <= size.width + 1, 'Halaman meluber');
  for (const [client, content] of size.dialogs) assert.ok(content <= client + 1, `Dialog meluber ${client}/${content}`);
  if (name.endsWith('-hp')) {
    const overflow = await p.evaluate(() => {
      const root = document.querySelector('[role=dialog][data-state=open]') ?? document.querySelector('main main');
      return [...root.querySelectorAll('table, [role=tablist]')].some(el =>
        el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().width > el.parentElement.clientWidth + 1);
    });
    assert.ok(!overflow, 'Tabel atau tab terpotong: ' + name);
  }
  await p.screenshot({ path: join(shots, `finance-${name}.png`), animations: 'disabled' });
}
// Tombol dialog harus bisa ditekan tanpa menggulir isinya.
async function inView(p, names) {
  for (const name of names) assert.ok(await button(dialog(p), name).first().evaluate(el => {
    const box = el.getBoundingClientRect(), hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.top >= 0 && box.bottom <= innerHeight && (el === hit || el.contains(hit));
  }), `Tombol ${name} tidak terlihat tanpa menggulir`);
}
async function pair(p, key, interact, visible = []) {
  await shot(p, key + '-desktop'); await inView(p, visible);
  await p.setViewportSize(phone); await shot(p, key + '-hp'); await inView(p, visible);
  await interact();
  await p.setViewportSize(desktop);
}

const proofInput = p => dialog(p).locator('input[type=file]');
const rupiah = amount => amount.toLocaleString('id-ID');
const monthName = ym => new Date(ym + '-01T00:00:00Z').toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Baris label dan nilainya di dialog yang hanya dibaca.
const detailRow = (p, label, value) => dialog(p).locator('div').filter({ hasText: new RegExp(`^${label}${value}$`) }).first();
async function nominal(p, label, amount) {
  const field = dialog(p).getByLabel(label);
  await field.fill(String(amount));
  assert.equal(await field.inputValue(), rupiah(amount), 'Nominal harus bertitik ribuan');
}
async function monthButton(p, ym) {
  const wanted = Number(ym.slice(0, 4)), field = p.locator('#cash-month');
  let year = Number((await field.innerText()).slice(-4));
  await field.click();
  for (; year !== wanted; year += Math.sign(wanted - year)) await button(p, year < wanted ? 'Tahun berikutnya' : 'Tahun sebelumnya').click();
  return button(p, monthName(ym));
}
const cashRead = () => sql(`select id,period,ending_balance amount,revision,md5(proof::text) checksum,
  split_part(proof->>'dataUrl',';',1) mime,length(proof->>'dataUrl') bytes from cash_month_balances
  where recorded_by='${ids.finance}' order by period`);
async function files(p) {
  const jpg = await p.evaluate(() => {
    const c = document.createElement('canvas'), ctx = c.getContext('2d'); c.width=2800; c.height=2100;
    const image = ctx.createImageData(c.width, c.height);
    // Foto sintetis bertekstur; ukuran aktual diukur, bukan mengganti metadata file.
    for (let i=0; i<image.data.length; i+=4) {
      image.data[i]=Math.random()*255; image.data[i+1]=Math.random()*255;
      image.data[i+2]=Math.random()*255; image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0); ctx.fillStyle='#fff'; ctx.fillRect(0,0,1600,280);
    ctx.font='90px sans-serif'; ctx.fillStyle='#000'; ctx.fillText('BUKTI UJI • DEPOSIT CASH',40,180);
    return c.toDataURL('image/jpeg',0.90).split(',')[1];
  });
  const photo = { name: 'kamera.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') };
  assert.ok(photo.buffer.length > 4_000_000 && photo.buffer.length < 7_000_000);
  const page = await p.context().newPage();
  await page.setContent('<h1>Bukti saldo contoh</h1>');
  const pdf = { name: 'contoh.pdf', mimeType: 'application/pdf', buffer: await page.pdf() };
  await page.close();
  console.log('Foto HP', photo.buffer.length, 'byte; PDF', pdf.buffer.length, 'byte');
  return { photo, pdf };
}
async function saveDialog(p, name, twice = false) {
  const b = button(dialog(p), name);
  if (twice) await b.dblclick(); else await b.click();
  await dialog(p).waitFor({ state: 'hidden', timeout: 11500 });
}
async function openProof(p, target, name, pdf) {
  await button(target, name).click();
  const popup = p.getByRole('dialog', { name, exact: true });
  assert.ok(await popup.getByRole('link', { name: 'Unduh bukti', exact: true }).getAttribute('download'));
  if (pdf) {
    assert.ok(await popup.locator('iframe').evaluate(el => atob(el.getAttribute('src').split(',')[1]).startsWith('%PDF-')));
  } else {
    assert.ok(await popup.locator('img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
  }
  await button(popup,'Tutup').click(); await popup.waitFor({ state: 'hidden' });
}
async function cash(p, media) {
  log('Tutup bulan, ganti nominal, buka bukti');
  await visit(p, 'kas-kecil', true);
  await button(p, 'Tutup bulan').click();
  const month = p.locator('#cash-month');
  const sent = () => writes.filter(path=>path===rpcPath('cash_month_close')).length, before = sent();
  await button(dialog(p),'Simpan').click();
  await show(dialog(p).getByText('Isi saldo akhir.')); await show(dialog(p).getByText('Lampirkan bukti saldo.'));
  // Isian lain sah, tetapi bulan depan tetap tidak bisa dipilih. Tidak boleh ada RPC tulis.
  await nominal(p, 'Saldo akhir', 125000);
  await dialog(p).getByLabel('Catatan').fill(tag+' masa depan');
  await proofInput(p).setInputFiles(media.pdf);
  const future = await monthButton(p, calendar.future);
  assert.ok(await future.isDisabled(), 'Bulan depan bisa dipilih');
  await future.evaluate(el => el.click());
  assert.equal(await month.innerText(), monthName(calendar.period));
  await p.keyboard.press('Escape'); await future.waitFor({ state: 'hidden' });
  assert.ok(await (await monthButton(p, calendar.period)).isEnabled());
  await p.keyboard.press('Escape');
  await (await monthButton(p, calendar.prev)).click();
  assert.equal(await month.innerText(), monthName(calendar.prev));
  assert.equal(sent(), before);
  const form = async (amount, note, file, evidence) => {
    await nominal(p, 'Saldo akhir', amount);
    await dialog(p).getByLabel('Catatan').fill(tag + ' ' + note);
    if (file) { await proofInput(p).setInputFiles(file); await show(dialog(p).getByText(file.name, { exact: true })); }
    const store = () => saveDialog(p, 'Simpan');
    if (evidence) await pair(p, evidence, store, ['Batal', 'Simpan']); else await store();
    await show(row(p, tag + ' ' + note));
  };
  await form(125000, 'foto', media.photo, 'tutup');
  const [first] = cashRead();
  assert.equal(first.amount,125000); assert.equal(first.mime,'data:image/jpeg'); assert.ok(first.bytes < 500000);
  await visit(p, 'kas-kecil', true);
  await button(row(p, tag + ' foto'), 'Ubah').click();
  await form(155000, 'foto', null);
  const [edited] = cashRead();
  assert.equal(edited.amount,155000); assert.equal(edited.id, first.id); assert.equal(edited.checksum, first.checksum);
  assert.equal(edited.revision, first.revision+1);
  await button(p, 'Tutup bulan').click();
  await form(185000, 'PDF', media.pdf);
  const all = cashRead();
  assert.equal(all.length, 2); assert.equal(all[1].mime, 'data:application/pdf'); assert.equal(all[1].amount,185000);
  ids.balance = all[1].id; ids.prev = all[0].id;
  await visit(p,'kas-kecil',true);
  await show(row(p,tag + ' foto').getByText(/155[.]000/).first());
  await show(row(p,tag + ' PDF').getByText(/185[.]000/).first());
  await openProof(p, row(p, tag + ' foto'), 'Bukti saldo', false);
  await openProof(p, row(p, tag + ' PDF'), 'Bukti saldo', true);
  console.log('Saldo', all.map(r=>[r.period,r.amount,r.mime,r.revision]), 'bukti lama utuh');
}
function topups() {
  return sql(`select id,request_no no,status,amount,revision,rejection_reason reason,
    reviewed_by='${ids.owner}' approved,paid_by='${ids.owner}' paid,received_by='${ids.finance}' received,
    validated_by='${ids.finance}' validated, payment_proof is not null transfer, receipt_proof is not null receipt
    from cash_topups where submitted_by='${ids.finance}' order by submitted_at desc`);
}
async function cashList(p, reload = true) {
  if (reload) await visit(p, 'kas-kecil', true);
  await tab(p, 'Table List');
  await p.getByPlaceholder('Cari top up semua dompet').fill(tag);
}
async function request(p, no, stage) {
  await cashList(p);
  await show(row(p,no).getByText(stage, {exact:true}));
  await button(p,no).click();
  await show(dialog(p).getByText('Diskusi'));
}
async function reject(p, reason, locked=false) {
  const win = dialog(p);
  await button(win,'Tolak').click();
  assert.ok(await button(win,'Konfirmasi tolak').isDisabled());
  await win.getByLabel('Alasan penolakan').fill(reason);
  if (!locked) return saveDialog(p, 'Konfirmasi tolak');
  await button(win,'Konfirmasi tolak').click();
  await show(win.getByText(/sudah direkonsiliasi/));
  await close(p);
}
async function submit(p, amount, note, lose) {
  await button(p,'Ajukan top up').click();
  await nominal(p, 'Nominal', amount);
  await dialog(p).getByLabel('Catatan').fill(tag + ' ' + note);
  const target = rpcPath('cash_topup_submit');
  const count = () => writes.filter(x => x === target).length, start = count();
  if (lose) {
    // Server tetap memproses POST; putuskan hanya balasan ke browser.
    let committed = false;
    await p.route(API + target, async route => {
      assert.ok(permit(route.request(), new URL(route.request().url())));
      const response = await route.fetch({maxRedirects:0}); committed = response.ok();
      await route.abort('failed');
    }, { times:1 });
    await button(dialog(p),'Simpan').click();
    await show(dialog(p).getByRole('alert'));
    assert.ok(committed);
    const saved = topups().filter(t => t.amount === amount); assert.equal(saved.length,1);
    await saveDialog(p,'Simpan');
    assert.equal(topups().find(t=>t.amount === amount).id,saved[0].id);
  } else await saveDialog(p,'Simpan',true);
  assert.equal(count()-start,1,'Hanya satu POST biasa');
  await show(button(p,'Ajukan top up'));
}
async function approvals(owner, p, media) {
  log('Pengajuan: klik ganda, respons hilang, komentar dan dua tab');
  await submit(p,150000,'Setoran pertama',false);
  await submit(p,170000,'Setoran kedua',true);
  const list = topups(); assert.equal(list.length,2);
  const [second, first] = list;
  assert.equal(first.amount,150000); assert.equal(second.amount,170000);
  ids.first = first.id; ids.second = second.id;
  await visit(p,'kas-kecil',true); await tab(p,'Kanban');
  await p.getByPlaceholder('Cari top up semua dompet').fill(tag);
  assert.deepEqual(await p.locator('section button').filter({hasText:/KK-/}).evaluateAll(els=>els.map(el=>el.firstElementChild.textContent)),[second.no,first.no]);
  await cashList(p,false);
  assert.deepEqual(await p.locator('tbody button').allTextContents(),[second.no,first.no]);
  await show(row(p,first.no).getByText(monthName(calendar.period),{exact:true}));
  await button(p, first.no).click();
  await absent(button(dialog(p), /Setujui|Tolak|Validasi/));
  const body = tag + ' periksa bukti';
  await dialog(p).getByPlaceholder('Tambah komentar').fill(body);
  await button(dialog(p),'Kirim').click(); await show(dialog(p).getByText(body));
  assert.equal(one(`select count(*) n from cash_topup_comments where topup_id='${first.id}' and author='${ids.finance}' and body='${body}'`).n,1);
  const other = await newPage('owner',owner.context());
  await Promise.all([request(other,first.no,'Review Approval'),request(owner,first.no,'Review Approval')]);
  await show(dialog(owner).getByText(body));
  await saveDialog(owner,'Setujui');
  await button(dialog(other),'Setujui').click();
  await show(dialog(other).getByText(/Data sudah berubah/)); await other.close();
  const approved = topups()[1]; assert.ok(approved.approved && approved.status === 'APPROVED');
  await request(p,first.no,'Awaiting Payment');
  await absent(button(dialog(p), /Konfirmasi pembayaran|Tolak/)); await close(p);
  await request(owner,first.no,'Awaiting Payment');
  assert.ok(await button(dialog(owner),'Konfirmasi pembayaran').isDisabled());
  await proofInput(owner).setInputFiles(media.pdf);
  await saveDialog(owner,'Konfirmasi pembayaran');
  const paid = topups()[1]; assert.ok(paid.paid && paid.transfer && paid.status === 'PAID');
  await request(owner,first.no,'Receive Confirmation');
  await absent(button(dialog(owner),'Konfirmasi penerimaan'));
  await openProof(owner,dialog(owner),'Bukti transfer',true);
  await request(owner,second.no,'Review Approval');
  await reject(owner,'Pengajuan ganda');
  assert.equal(topups()[0].reason,'Pengajuan ganda');
  await request(owner,second.no,'Ditolak'); await show(detailRow(owner,'Alasan penolakan','Pengajuan ganda'));
  await close(owner);
  console.log(first.no, 'PAID; urutan terbaru, komentar, tab usang, retry dan penolakan',second.no,'OK');
}

const csv = (name, lines) => ({ name: `${tag}-${name}.csv`, mimeType:'text/csv', buffer:Buffer.from(lines.join('\r\n')) });
const names = { debit: 'SETORAN DOMPET', credit: 'PEMBAYARAN TOKO', pending: 'BIAYA TRANSFER', wageDebit:'TRANSFER BENEFIT' };
function samples() {
  const head = [`No. Rekening,=,'${account}`, `Nama,=,TOKO CONTOH`, 'Tanggal,Keterangan,Cabang,Jumlah,,Saldo'];
  const entry = (date, label, amount) => `${date},${label},'0000,${amount},DB,2000000.00`;
  return {
    bca:csv('BCA',[...head, entry(calendar.date,names.debit,'187500.00'),entry('PEND',names.pending,'6500.00'),
      entry(calendar.date,names.wageDebit,'55000.00'),entry(calendar.date,'BARIS CONTOH','rusak')]),
    bri:csv('BRI',['Mutasi Rekening Bank BRI','NOREK;TGL_TRAN;DESK_TRAN;MUTASI_DEBET;MUTASI_KREDIT;SALDO_AKHIR_MUTASI',
      `${account};${calendar.date};${names.credit};0,00;90000,00;2078000,00`]),
    settle:csv('buku',[...head,entry(calendar.date,names.pending,'6500.00')]),
    many:csv('120',[...head,...Array.from({length:120},(_,i)=>entry(calendar.date,'BARIS CONTOH '+(i+1),`${i+1}000.00`))]),
  };
}
function mutations(){
  return sql(`select id,bank,description,amount,pending,imported_at imported,ignored_at is not null ignored,
   settled_raw is not null settled from bank_mutations where account_no='${account}' and imported_by='${ids.finance}' order by description`);
}
async function preview(p,file,n) {
  await button(p,'Impor CSV').click(); await proofInput(p).setInputFiles(file);
  await show(button(dialog(p),`Impor ${n} mutasi`));
  assert.equal(await dialog(p).getByLabel('Nomor rekening').inputValue(),account);
  assert.equal(await dialog(p).locator('tbody tr').count(),Math.min(n,50));
  await show(dialog(p).getByTestId('page-footer').getByText(`dari ${n}`));
  await absent(dialog(p).getByText(/^(DEBIT|CREDIT)$/));
}
async function commitImport(p,n,added,duplicate,booked) {
  await saveDialog(p,`Impor ${n} mutasi`);
  await show(p.getByText(`${n} baris · ${added} baru · ${duplicate} duplikat · ${booked} PEND dibukukan`, {exact:true}));
  await show(row(p,account).first());
  const saved = one(`select inserted,duplicate,settled from bank_mutation_imports where imported_by='${ids.finance}' and account_no='${account}' order by imported_at desc limit 1`);
  assert.deepEqual(saved, {inserted:added,duplicate,settled:booked});
}
async function imports(p){
  log('CSV rusak, pratinjau BCA dan BRI, impor ulang dan PEND');
  await nav(p,'Import Mutasi Bank'); await show(button(p,'Impor CSV'));
  await button(p,'Impor CSV').click(); await proofInput(p).setInputFiles(csv('salah',['BUKAN BERKAS MUTASI']));
  await show(dialog(p).getByRole('alert').filter({hasText:/bukan CSV mutasi bank/i}));
  await absent(button(dialog(p),/^Impor \d/)); await close(p);
  const { bca,bri,settle,many }=samples();
  await preview(p,many,120); await show(dialog(p).getByText('120 mutasi',{exact:true}));
  await pair(p,'impor',async()=>{ await button(dialog(p),'Batal').click(); await dialog(p).waitFor({state:'hidden'}); },['Batal','Impor 120 mutasi']);
  assert.ok(!writes.includes(rpcPath('bank_mutation_import')));
  await preview(p,bca,3); await show(dialog(p).getByText(/Baris 7: .*rusak/i));
  await show(dialog(p).getByText('3 mutasi · 1 PEND · 1 baris tidak terbaca',{exact:true}));
  assert.equal(mutations().length,0);
  await p.setViewportSize(phone); await commitImport(p,3,3,0,0); await p.setViewportSize(desktop);
  await visit(p,'mutasi-bank',true); await show(row(p,names.pending).getByText(/PEND/));
  const initial = mutations(); assert.equal(initial.length,3);
  const pending = initial.find(r => r.pending); assert.equal(pending.description,names.pending);
  await preview(p,bca,3); await commitImport(p,3,0,3,0);
  assert.deepEqual(mutations(),initial);
  await preview(p,bri,1); await commitImport(p,1,1,0,0);
  await visit(p,'mutasi-bank',true); await show(row(p,names.credit).getByText(/^BRI /));
  await preview(p,bri,1); await commitImport(p,1,0,1,0);
  await preview(p,settle,1); await commitImport(p,1,0,0,1);
  const result=mutations(); assert.equal(result.length,4);
  const booked=result.find(r=>r.id===pending.id);
  assert.ok(booked.settled && !booked.pending && booked.imported === pending.imported);
  await visit(p,'mutasi-bank',true); await show(row(p,names.pending)); await absent(row(p,names.pending).getByText(/PEND/));
  for (const [key,label] of Object.entries(names)) {
    const saved = result.find(r=>r.description===label);
    assert.equal(saved.bank,key === 'credit' ? 'BRI' : 'BCA'); ids[key] = saved.id;
  }
  await dateFilter(p,result.length);
  console.log('BCA 3 + BRI 1, duplikat 3+1, PEND 1 diperbarui; total',result.length);
}
async function dateFilter(p,total) {
  await p.getByPlaceholder('Cari rekening, keterangan, nominal').fill(account);
  const from=p.getByLabel('Dari tanggal'), to=p.getByLabel('Sampai tanggal'), clear=button(p,'Hapus filter tanggal');
  const range=async (start,end)=>{ await from.fill(start); await to.fill(end); };
  await absent(clear);
  const past='01/'+calendar.prev.split('-').reverse().join('/');
  await range(past,past); await show(p.getByText('Tidak ada data',{exact:true})); await absent(row(p,account));
  await range(calendar.date,calendar.date); await show(row(p,account).first());
  assert.equal(await row(p,account).count(),total);
  await range(past,past); await show(p.getByText('Tidak ada data',{exact:true}));
  await clear.click(); await show(row(p,account).first());
  assert.equal(await row(p,account).count(),total); await absent(clear);
  assert.deepEqual([await from.inputValue(),await to.inputValue()],['','']);
}
function matches(){
  return sql(`select id,mutation_id mutation,expense_id expense,invoice_payment_id payment,topup_id topup from bank_mutation_matches
    where matched_by='${ids.finance}' order by matched_at`);
}
async function recon(p, label, status='Belum cocok') {
  await visit(p,'rekonsiliasi',true);
  await p.getByPlaceholder('Cari rekening, keterangan, nominal').fill(account);
  const target = row(p,label);
  await show(button(target,status+' →'));
  await button(target,status+' →').click();
  if(status !== 'Diabaikan') await show(dialog(p).getByPlaceholder('Cari transaksi atau nominal'));
}
async function match(p,key,query,field,ref,already=false) {
  await recon(p,names[key],already?'Cocok':'Belum cocok');
  const win=dialog(p); await win.getByPlaceholder('Cari transaksi atau nominal').fill(query);
  const target=row(win,query);
  await show(button(target,'Cocokkan'));
  await button(target,'Cocokkan').click(); await win.waitFor({state:'hidden'});
  const m=matches().find(x=>x[field]===ref); assert.ok(m && m.mutation===ids[key]);
  ids['match'+field+key]=m.id;
  await show(button(row(p,names[key]),'Cocok →'));
}
async function unmatch(p,key,query,field,ref){
  await recon(p,names[key],'Cocok');
  const win=dialog(p);
  await win.locator('li').filter({hasText:query}).getByRole('button',{name:'Lepas'}).click();
  await win.waitFor({state:'hidden'});
  assert.ok(!matches().some(x=>x[field]===ref));
}
async function reconcile(owner,p) {
  log('Rekonsiliasi: multi-transaksi, selisih dan penguncian');
  await nav(p,'Rekonsiliasi'); await show(row(p,names.debit));
  const no = topups()[1].no;
  await match(p,'debit',no,'topup',ids.first);
  await recon(p,names.debit,'Cocok'); await show(dialog(p).getByText(/Selisih .*37\.500/));
  await show(dialog(p).getByRole('heading',{name:/ · Keluar$/})); await show(dialog(p).locator('li').getByText(monthName(calendar.period)));
  await dialog(p).getByPlaceholder('Cari transaksi atau nominal').fill(tag);
  await show(row(dialog(p),'Benang '+tag));
  await pair(p,'cocokkan',async()=>{ await button(dialog(p),'Batal').click(); await dialog(p).waitFor({state:'hidden'}); },['Lepas','Cocokkan','Batal']);
  await request(owner,no,'Receive Confirmation'); await reject(owner,'Tidak diterima',true);
  assert.equal(topups()[1].status,'PAID');
  await match(p,'debit','Benang '+tag,'expense',ids.expense,true);
  await recon(p,names.debit,'Cocok'); await show(dialog(p).getByText(/Selisih .*2\.500/));
  assert.equal(await button(dialog(p),'Lepas').count(),2); await absent(button(dialog(p),'Abaikan')); await close(p);
  await match(p,'credit','INV-'+tag,'payment',ids.payment);
  await match(p,'wageDebit','Benefit '+tag,'expense',ids.wage);
  await recon(p,names.pending); await saveDialog(p,'Abaikan');
  assert.ok(mutations().find(x=>x.id===ids.pending).ignored);
  await recon(p,names.pending,'Diabaikan'); await saveDialog(p,'Batalkan abaikan');
  assert.ok(!mutations().find(x=>x.id===ids.pending).ignored);
  await visit(p,'rekonsiliasi',true);
  await show(button(row(p,names.pending),'Belum cocok →'));
  for (const key of ['debit','credit','wageDebit']) await show(button(row(p,names[key]),'Cocok →'));
  assert.equal(matches().length,4);
  const gap=label=>row(p,label).locator('td:not([aria-hidden])').last();
  const gaps=await Promise.all([names.debit,names.credit,names.pending].map(async label=>
    [(await gap(label).innerText()).trim().replace(/\s/g,' '),await gap(label).locator('.text-destructive').count()]));
  assert.deepEqual(gaps,[['Rp 2.500',1],['Rp 0',0],['—',0]]);
  await pair(p,'rekon',async()=>{
    await button(row(p,names.debit),'Cocok →').click();
    await show(dialog(p).getByText(/Selisih .*2\.500/));
    await close(p);
  });
  console.log('4 pasangan, debit 187.500 – 150.000 – 35.000 = 2.500; penolakan terkunci, abaikan/batal OK');
}

async function denied(p, action, endpoint, display) {
  const pending = p.waitForResponse(r => r.request().method() !== 'OPTIONS' && new URL(r.url()).pathname === endpoint);
  await action();
  const response = await pending;
  assert.ok(!response.ok() && (await response.json()).message === 'RECONCILED_LOCKED', 'Server harus menolak transaksi yang sudah cocok');
  await show(display.getByText(LOCKED, {exact: true}).first());
  assert.ok(!(await p.locator('body').innerText()).includes('RECONCILED_LOCKED'));
  console.log('Kunci DB dan pesan UI:',endpoint);
}
async function permanent(p) {
  const confirm = p.getByRole('alertdialog');
  await confirm.getByLabel(/Ketik HAPUS/).fill('HAPUS');
  await denied(p, () => button(confirm,'Hapus permanen').click(),rpcPath('permanent_delete_execute'),confirm);
  await button(confirm, 'Batal').click();
  await confirm.waitFor({state:'hidden'});
}
async function ledger(p) {
  log('Expense dan Invoicing: ubah nominal serta hapus permanen');
  await nav(p,'Expense'); await tab(p,'List');
  const goods='Benang '+tag;
  await p.getByPlaceholder('Cari vendor, barang, atau nominal').fill(goods);
  await p.getByText(goods,{exact:true}).first().click();
  await button(dialog(p),'Edit').click();
  await p.locator('#expense-unit-price').fill('36500');
  await denied(p,()=>button(dialog(p),'Simpan').click(),'/rest/v1/expense_entries',dialog(p));
  await shot(p,'terkunci'); await close(p);
  await p.getByText(goods,{exact:true}).first().click();
  await button(dialog(p),'Hapus').click(); await permanent(p);
  await nav(p,'Invoicing'); await p.getByPlaceholder('Cari invoice...').fill('INV-'+tag);
  await p.getByText('INV-'+tag,{exact:true}).first().click();
  await dialog(p).locator('[id^=amount-]').fill('91000');
  await denied(p,()=>button(dialog(p),'Simpan').click(),'/rest/v1/invoice_payments',p);
  await button(dialog(p),'Hapus permanen').click(); await permanent(p); await close(p);
  const saved=one(`select (select total_payment::int from expense_entries where id=${ids.expense}) expense,
    (select amount from invoice_payments where id='${ids.payment}') payment`);
  assert.deepEqual(saved,{expense:35000,payment:90000});
}
async function benefit(p) {
  // Dialog lama belum dipasang di menu. Mount komponen produksi di tab yang sama,
  // dengan profil, saldo dan RPC asli. Tidak menyuntikkan respons atau role.
  log('Pembatalan Utang Staff: dialog aktual terpisah, RPC dev');
  await visit(p,'kas-kecil');
  await p.evaluate(async ({operator,benefit})=>{
    const {supabase}=await import('/src/lib/supabase.ts');
    const {data:{session}}=await supabase.auth.getSession();
    const {fetchProfile}=await import('/src/lib/auth.ts');
    const {data:profile}=await fetchProfile(session.user.id);
    const {data:people,error}=await supabase.rpc('staff_settlement_read',{p_staff:operator});
    const person=people?.find(x=>x.staffId===operator);
    if (error || !person?.payments.some(x=>x.id===benefit)) throw Error('Pembayaran contoh tidak tersedia');
    const {AuthProvider}=await import('/src/contexts/AuthContext.tsx');
    const {StaffSettlementDialog}=await import('/src/components/TargetJahit/StaffSettlementDialog.tsx');
    const dependency=performance.getEntriesByType('resource').map(e=>e.name);
    const dep = async name=>import(dependency.find(url=>new URL(url).pathname.endsWith('/'+name+'.js')));
    const react=await dep('react'), client=await dep('react-dom_client');
    const h=react.default.createElement;
    client.default.createRoot(document.body.appendChild(document.createElement('div'))).render(
      h(AuthProvider,{value:{profile}},h(StaffSettlementDialog,{person,onClose:()=>{},onChanged:()=>{}})));
  }, {operator:ids.operator,benefit:ids.benefit});
  await dialog(p).locator('[aria-label="Select row"]').click();
  await button(p,'Batalkan').click();
  await p.locator('#settlement-void-reason').fill('Pembatalan contoh');
  await denied(p,()=>button(dialog(p),'Konfirmasi pembatalan').click(),rpcPath('staff_benefit_void'),dialog(p));
  assert.ok(one(`select voided_at is null and expense_id=${ids.wage} as intact from staff_benefit_payments where id='${ids.benefit}'`).intact);
  await visit(p,'kas-kecil',true);
}

async function permissions(staff, viewer) {
  log('Staff: tanpa menu dan ditolak langsung; Finance view: baca saja');
  const [second, first] = topups();
  const menu = staff.locator('nav[aria-label="Modul"] button[aria-label="Keuangan"]');
  if (await menu.count()) await menu.first().hover();
  await absent(staff.getByText(/^(Kas Kecil|Import Mutasi Bank|Rekonsiliasi)$/));
  for (const view of DESK) {
    await visit(staff,view);
    await absent(button(staff,/Tutup bulan|Ajukan top up|Impor CSV/));
    await absent(staff.getByPlaceholder('Cari rekening, keterangan, nominal'));
  }
  // Tes negatif: server asli, bukan sekadar menyembunyikan tombol. Seluruh target dummy.
  const check = async (p,calls) => {
    const codes = await p.evaluate(async requests => {
      const {supabase}=await import('/src/lib/supabase.ts');
      return Promise.all(requests.map(async ([name,body])=>(await supabase.rpc(name,body)).error?.code));
    },calls);
    assert.deepEqual(codes, calls.map(()=>'42501'));
  };
  await check(staff,[['cash_overview',{}],['bank_mutation_list',{p_input:{}}],['bank_reconcile_candidates',{}]]);
  await visit(viewer,'kas-kecil');
  await absent(button(viewer,/^(Tutup bulan|Ajukan top up|Ubah|Tutup)$/));
  await show(row(viewer,tag+' PDF'));
  await request(viewer, first.no, 'Receive Confirmation');
  await show(dialog(viewer).getByText(tag+' periksa bukti'));
  await absent(button(dialog(viewer),/Konfirmasi|Validasi|Tolak|Kirim/));
  await absent(dialog(viewer).locator('input[type=file]'));
  await show(button(dialog(viewer),'Bukti transfer')); await close(viewer);
  await visit(viewer,'mutasi-bank'); await show(row(viewer,names.credit)); await absent(button(viewer,'Impor CSV'));
  await recon(viewer,names.debit,'Cocok');
  await show(dialog(viewer).getByText(/Selisih .*2\.500/));
  await absent(button(dialog(viewer),/Cocokkan|Lepas|Abaikan/)); await close(viewer);
  await recon(viewer,names.pending); await absent(button(dialog(viewer),/Abaikan|Cocokkan/)); await close(viewer);
  await check(viewer,[['cash_topup_comment_add',{p_topup:second.id,p_body:tag+' baca'}],
    ['bank_mutation_import',{p_input:{accountNo:account,fileName:tag+'-baca.csv',bank:'BCA',rows:[]}}],
    ['bank_mutation_ignore',{p_ids:[ids.pending],p_ignored:true}]]);
  console.log('Staff dan Finance view: 6 penolakan RPC 42501, ketiga halaman diperiksa');
}
async function complete(owner,p,media) {
  log('Finance terima dan validasi, lepas pasangan, penolakan setelah lepas');
  const first=topups()[1];
  await request(p,first.no,'Receive Confirmation');
  assert.ok(await button(dialog(p),'Konfirmasi penerimaan').isDisabled());
  await proofInput(p).setInputFiles(media.photo);
  await pair(p,'topup',()=>saveDialog(p,'Konfirmasi penerimaan'),['Tolak','Batal','Konfirmasi penerimaan']);
  const received=topups()[1];assert.ok(received.received && received.receipt && received.status==='RECEIVED');
  await request(owner,first.no,'Data Verification');
  await absent(button(dialog(owner),/Validasi|Tolak/)); await close(owner);
  await request(p,first.no,'Data Verification');
  await openProof(p,dialog(p),'Bukti saldo masuk',false);
  await saveDialog(p,'Validasi');
  const done=topups()[1]; assert.ok(done.validated && done.status==='VALIDATED');
  await request(p,first.no,'Selesai'); await show(dialog(p).getByText(/Diverifikasi/)); await close(p);
  assert.equal(matches().length,4);
  await unmatch(p,'debit',first.no,'topup',ids.first);
  await recon(p,names.debit,'Cocok'); await show(dialog(p).getByText(/Selisih .*152\.500/));
  assert.equal(await button(dialog(p),'Lepas').count(),1);await close(p);
  await unmatch(p,'credit','INV-'+tag,'payment',ids.payment);
  await visit(p,'rekonsiliasi',true);await show(button(row(p,names.credit),'Belum cocok →'));
  // VALIDATED bersifat final. Gunakan pengajuan PAID lain untuk memastikan tolak hanya sesudah lepas.
  await visit(p,'kas-kecil');await submit(p,6500,'Setoran ketiga',false);
  const third=topups()[0]; ids.third=third.id;assert.equal(third.amount,6500);
  await request(owner,third.no,'Review Approval');await saveDialog(owner,'Setujui');
  await request(owner,third.no,'Awaiting Payment');await proofInput(owner).setInputFiles(media.pdf);
  await saveDialog(owner,'Konfirmasi pembayaran');assert.equal(topups()[0].status,'PAID');
  await match(p,'pending',third.no,'topup',third.id);
  await request(owner,third.no,'Receive Confirmation');await reject(owner,'Salah nominal',true);
  assert.equal(topups()[0].status,'PAID');await unmatch(p,'pending',third.no,'topup',third.id);
  await request(owner,third.no,'Receive Confirmation');await reject(owner,'Salah nominal');
  const declined=topups()[0]; assert.equal(declined.status,'REJECTED'); assert.equal(declined.reason,'Salah nominal');
  await request(p,third.no,'Ditolak');await show(detailRow(p,'Alasan penolakan','Salah nominal'));await close(p);
  await visit(p,'kas-kecil',true); await show(row(p,tag+' PDF')); await pair(p,'kas',async()=>{
    await button(row(p,tag+' PDF'),'Ubah').click();
    assert.equal(await dialog(p).getByLabel('Saldo akhir').inputValue(),'185.000');
    await close(p);await tab(p,'Table List');await button(p,third.no).click();
    await show(detailRow(p,'Alasan penolakan','Salah nominal'));await close(p);
  });
  console.log(first.no, 'VALIDATED dengan kedua bukti;',third.no,'ditolak hanya setelah lepas.');
}
async function runFlows({ owner,finance,staff,viewer }) {
  const media=await files(finance);
  await cash(finance,media);
  await approvals(owner,finance,media);
  await imports(finance);
  await reconcile(owner,finance);
  await permissions(staff,viewer);
  await ledger(owner);
  await benefit(owner);
  await complete(owner,finance,media);
}

async function main() {
  await preflight();
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, handleSIGINT: false, handleSIGTERM: false });
  const interrupt = () => { process.exitCode = 1; void browser.close(); };
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  try {
    log('Owner dev dan fixture sementara');
    const owner = await login('owner');
    await show(button(owner, 'Tutup bulan'));
    provision();
    log('Finance, Staff dan Finance view melalui /?login=1');
    const finance = await login('finance'), staff = await login('staff'), viewer = await login('viewer');
    await nav(finance, 'Kas Kecil');
    await show(button(finance, 'Tutup bulan'));
    assert.equal(new URL(finance.url()).pathname, '/kas-kecil');
    await identity(finance);
    await runFlows({ owner, finance, staff, viewer });
    assert.deepEqual(faults, []);
  } catch (error) {
    for (const [user, p] of Object.entries(who)) {
      if (p.isClosed() || await p.locator('#login-password').count()) continue;
      await p.screenshot({path: join(dir, 'stop-' + user + '.png'), timeout: 3000}).catch(() => {});
    }
    throw error;
  } finally {
    await browser.close().catch(() => {});
    try { cleanup(); } catch (e) {
      console.error('Pembersihan/perbandingan gagal. Periksa manifest privat di', dir);
      throw e;
    }
  }
}
main().catch(error => {
  // Jangan cetak request, kredensial, isi respons, ataupun input login dari log Playwright.
  const lines = String(error.stack).split('\n');
  console.error('GAGAL:', lastStage || 'prasyarat', lines[0].slice(0, 180), lines.filter(s => s.includes('check-finance-desk-db.cjs:')).slice(0, 3));
  process.exitCode = 1;
});
