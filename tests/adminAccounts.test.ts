import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { accounts, valid } from '../server/accounts.mjs';

test('account API only creates non-owner roles and accepts no extra metadata', () => {
  const input = { action: 'create', username: 'staff_test', displayName: 'Test', password: 'x'.repeat(12), role: 'staff' };
  for (const role of ['gudang','leader','supervisor','staff','finance','inventory']) assert.equal(valid({...input,role}),true);
  for (const role of ['admin','owner','service_role']) assert.equal(valid({...input,role}),false);
  assert.equal(valid({...input,app_metadata:{}}),false);
  assert.equal(valid({...input,password:'x'.repeat(11)}),false);
  assert.equal(valid({...input,password:'é'.repeat(37)}),false);
});

test('password reset allows only id and password', () => {
  const input = { action: 'reset', userId: '00000000-0000-4000-8000-000000000001', password: 'x'.repeat(12) };
  assert.equal(valid(input),true);
  assert.equal(valid({...input,role:'owner'}),false);
  assert.equal(valid({...input,userId:'admin'}),false);
});

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const OWNER = ID(1); const LEADER = ID(2); const STAFF = ID(3); const OTHER_OWNER = ID(4); const CREATED = ID(9);
const token = (sub: string, session = true) => ['h', Buffer.from(JSON.stringify({ sub, role: 'authenticated', ...(session ? { session_id: ID(7) } : {}) })).toString('base64url'), 's'].join('.');

/** Layanan sungguhan dengan GoTrue dan PostgREST tiruan. */
async function service() {
  const writes: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const users = [{ id: OWNER, username: 'admin', base: 'owner', custom: null }, { id: OTHER_OWNER, username: 'jan', base: 'owner', custom: null },
    { id: LEADER, username: 'leader_contoh', base: 'supervisor', custom: ID(8) }, { id: STAFF, username: 'staf_contoh', base: 'staff', custom: null }] as { id: string; username: string; base: string; custom: string | null }[];
  const server = accounts({ auth: 'http://auth', rest: 'http://rest', key: 'service-key', anon: undefined, origin: 'https://app.example', request: async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const reply = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    const bearer = init.headers.Authorization.slice(7);
    if (url === 'http://auth/user') return reply({ id: JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString()).sub });
    if (url === 'http://rest/rpc/dashboard_access_admin') return reply({ users, roles: [{ id: ID(8), name: 'Leader', builtin: true }, { id: ID(6), roleKey: 'gudang', builtin: true }] });
    assert.equal(bearer, 'service-key', 'hanya tulisan admin yang memakai kunci layanan');
    const body = JSON.parse(init.body!) as Record<string, unknown>;
    writes.push({ url, method: init.method, body });
    if (init.method === 'PUT') return reply({ id: url.split('/').at(-1) });
    const { username, role } = (body.app_metadata as { dashboard_provision: { username: string; role: string } }).dashboard_provision;
    users.push({ id: CREATED, username, base: role === 'leader' ? 'supervisor' : role === 'gudang' ? 'staff' : role, custom: role === 'leader' ? ID(8) : role === 'gudang' ? ID(6) : null });
    return reply({ id: CREATED });
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/accounts`;
  return { url, writes, close: () => server.close(), send: async (body: unknown, bearer?: string) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) });
    return [response.status, await response.json()] as const;
  } };
}
const create = { action: 'create', username: 'staf_baru', displayName: 'Staf Baru', role: 'leader', password: 'x'.repeat(14) };
const reset = (userId: string) => ({ action: 'reset', userId, password: 'y'.repeat(14) });

test('Gudang account requires an explicit built-in membership over Staff', async () => {
  const api = await service();
  try {
    assert.deepEqual(await api.send({ ...create, role: 'gudang' }, token(OWNER)), [200, { ok: true, id: CREATED }]);
    assert.equal(api.writes.length, 1);
  } finally { api.close(); }
});

test('only a real Owner session may create or reset, and never another Owner', async () => {
  const api = await service();
  try {
    for (const bearer of [undefined, 'service-key', token(LEADER), token(STAFF), token(OWNER, false)]) {
      for (const body of [create, reset(STAFF)]) assert.equal((await api.send(body, bearer))[0], 403);
    }
    for (const id of [OWNER, OTHER_OWNER, ID(5)]) assert.equal((await api.send(reset(id), token(OWNER)))[0], 403);
    assert.equal((await api.send({ ...create, role: 'owner' }, token(OWNER)))[0], 400);
    assert.equal((await api.send({ ...create, username: 'staf_contoh' }, token(OWNER)))[0], 409);
    assert.deepEqual(api.writes, [], 'yang ditolak tidak menulis apa pun');

    assert.deepEqual(await api.send(create, token(OWNER)), [200, { ok: true, id: CREATED }]);
    assert.deepEqual(await api.send(reset(STAFF), token(OWNER)), [200, { ok: true, id: STAFF }]);
    assert.deepEqual(api.writes.map(({ method, url }) => [method, url]), [['POST', 'http://auth/admin/users'], ['PUT', `http://auth/admin/users/${STAFF}`]]);
    assert.deepEqual(api.writes[1].body, { password: 'y'.repeat(14) });
  } finally { api.close(); }
});

test('the browser may call the service only from the app origin', async () => {
  const api = await service();
  try {
    const ask = (method: string, origin: string) => fetch(api.url, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });
    const allowed = await ask('OPTIONS', 'https://app.example');
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example');
    assert.equal(allowed.headers.get('access-control-allow-headers'), 'authorization, content-type');
    // Penolakan pun harus terbaca oleh aplikasi, supaya pesannya tampil dan bukan "koneksi terputus".
    const denied = await ask('POST', 'https://app.example');
    assert.deepEqual([denied.status, denied.headers.get('access-control-allow-origin')], [403, 'https://app.example']);
    for (const method of ['OPTIONS', 'POST']) {
      const foreign = await ask(method, 'https://lain.example');
      assert.deepEqual([foreign.status, foreign.headers.get('access-control-allow-origin')], [403, null], method);
    }
    assert.deepEqual(api.writes, []);
  } finally { api.close(); }
});
