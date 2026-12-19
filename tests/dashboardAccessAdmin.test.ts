import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { sidebarModules } from '../src/data/navigation.ts';
import { effectiveRules } from '../src/lib/dashboardAccess.ts';
import { z } from 'zod';

const roleId = '675b02ca-d384-42cc-99ed-c47792e83b41';
const userId = 'f05cb83e-737f-466e-8d32-ff9e55412f37';
const levels = { sampling: ['full','edit','view','none'], contact: ['full','none'] };
const row = { id: roleId, base: 'staff', name: 'Tim', system: false, rules: { sampling: 'edit' }, revision: 2 };
const users = [{ id: userId, base: 'staff', name: 'Staf', username: 'staf', custom: roleId }];
const config = { roles: [row], users, levels };
const draft: import('../src/services/dashboardAccess.ts').RoleDraft = { id: roleId, base: 'staff', name: 'Tim', rules: { sampling: 'edit' }, revision: 1, members: [userId] };

function service(admin: unknown = config, saved = roleId) {
  const calls: unknown[] = [];
  const supabase = { rpc(name: string, input?: unknown) {
    calls.push([name,input]);
    return { data: name === 'dashboard_access_save' ? saved : admin, error: null };
  } };
  const source = readFileSync(new URL('../src/services/dashboardAccess.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const api = {} as typeof import('../src/services/dashboardAccess.ts');
  runInNewContext(outputText, { exports: api, require: (key: string) => key === 'zod' ? { z } : { supabase } });
  return { api, calls };
}

test('admin keeps the permitted levels per module and verifies the saved rule and membership', async () => {
  const { api, calls } = service();
  const { fresh } = await api.saveAccess(draft);
  assert.deepEqual(fresh.levels, levels);
  assert.deepEqual(fresh.roles[0].rules, { sampling: 'edit' });
  assert.deepEqual(calls.map(call => JSON.stringify(call)), [JSON.stringify(['dashboard_access_save',{ p_input: draft }]),JSON.stringify(['dashboard_access_admin',undefined])]);
});

test('rejects stale or mismatched readback instead of reporting a successful save', async () => {
  for (const invalid of [
    { ...config, roles: [{ ...row, revision: 1 }] },
    { ...config, roles: [{ ...row, rules: { sampling: 'full' } }] },
    { ...config, users: [] },
    { ...config, levels: { sampling: ['unexpected'] } },
  ]) await assert.rejects(service(invalid).api.saveAccess(draft), /belum terverifikasi/);
  const other = { ...config, roles: [{ ...row, id: userId }], users: [] };
  await assert.rejects(service(other,userId).api.saveAccess({ ...draft,members:[] }), /belum terverifikasi/);
});

test('system roles do not claim custom members; older settings remain readable', async () => {
  const system = { ...row, system: true, rules: { sampling: 'view' } };
  const { api } = service({ roles: [system], users: [{ ...users[0], custom: null }] });
  const { fresh } = await api.saveAccess({ ...draft, rules: { sampling: 'view' }, members: [] });
  assert.equal(fresh.levels, undefined);
  assert.equal(fresh.users[0].custom, null);
});

// Render the editor at its public page boundary with already-loaded settings.
function renderAdmin(initial: unknown) {
  const source = readFileSync(new URL('../src/pages/DashboardAccessPage.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const api = {} as typeof import('../src/pages/DashboardAccessPage.tsx');
  const controls = new Proxy({}, { get: (_,key) => key === 'RadioGroupItem' ? 'button' : 'span' });
  const modules: Record<string, unknown> = {
    react: { ...react, useState: (value: unknown) => react.useState(value === undefined ? initial : value) },
    'react/jsx-runtime': jsx, '@/data/navigation': { sidebarModules }, '@/lib/dashboardAccess': { effectiveRules },
  };
  runInNewContext(outputText, { exports: api, require: (key: string) => modules[key] ?? controls });
  return renderToStaticMarkup(createElement(api.DashboardAccessPage));
}

test('module choices respect both advertised levels and the system role ceiling', () => {
  const system = { ...row, id: userId, system: true, name: 'Staff', rules: { sampling: 'view' } };
  const custom = { ...row, rules: {} };
  const html = renderAdmin({ ...config, roles: [custom,system] });
  assert.match(html, /Batas Staff: View Only/);
  assert.match(html, /aria-label="Full Access"[^>]+disabled/);
  assert.match(html, /aria-label="Can Edit"[^>]+disabled/);
  assert.doesNotMatch(html, /aria-label="View Only"[^>]+disabled/);
  assert.doesNotMatch(html, /aria-label="No Access"[^>]+disabled/);
  const limited = renderAdmin({ ...config, roles: [{ ...system, rules: {} }], levels: { sampling: ['full','none'] } });
  assert.match(limited, /aria-label="Can Edit"[^>]+disabled/);
  assert.match(limited, /aria-label="View Only"[^>]+disabled/);
  assert.doesNotMatch(limited, /aria-label="Full Access"[^>]+disabled/);
});
test('Leader appears once under system roles, without a preview tab or editable role name', () => {
  const html = renderAdmin({ ...config, roles: [{...row, name:'Leader', builtin:true}] });
  const sidebar = html.split('</aside>')[0];
  assert.match(sidebar, /Peran sistem[\s\S]*Leader[\s\S]*Peran khusus/);
  assert.equal(sidebar.match(/Leader/g)?.length, 1);
  assert.doesNotMatch(html, /Pratinjau|Nama peran/);
  assert.match(html, /Pengguna/);
});
