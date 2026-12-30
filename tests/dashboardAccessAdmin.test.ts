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
    '@/lib/utils': { cn: (...args: unknown[]) => args.filter(Boolean).join(' ') },
  };
  runInNewContext(outputText, { exports: api, require: (key: string) => modules[key] ?? controls });
  return renderToStaticMarkup(createElement(api.DashboardAccessPage));
}

function permission(html: string, role: string, level: string, moduleId = 'sampling') {
  const cell = html.split(`data-module="${moduleId}"`)[1]?.split('data-module=')[0]
    .split(`data-role="${role}"`)[1]?.split('data-role=')[0];
  const button = cell?.match(new RegExp(`<[^>]*data-level="${level}"[^>]*>`))?.[0];
  assert.ok(button, `${role} sampling ${level}`);
  return button;
}

test('module choices respect both advertised levels and the system role ceiling', () => {
  const system = { ...row, id: userId, system: true, name: 'Staff', rules: { sampling: 'view' } };
  const custom = { ...row, rules: {} };
  const html = renderAdmin({ ...config, roles: [custom,system] });
  assert.match(permission(html,roleId,'edit'), /\sdisabled=""/);
  assert.match(permission(html,roleId,'view'), /aria-pressed="true"/);
  assert.doesNotMatch(permission(html,roleId,'view'), /\sdisabled=""/);
  assert.doesNotMatch(permission(html,roleId,'none'), /\sdisabled=""/);
  for (const level of ['none','view','edit']) assert.match(permission(html,'owner',level), /\sdisabled=""/);
  const limited = renderAdmin({ ...config, roles: [{ ...system, rules: {} }], levels: { sampling: ['full','none'] } });
  assert.match(permission(limited,userId,'view'), /\sdisabled=""/);
  assert.match(permission(limited,userId,'edit'), /\sdisabled=""/);
  assert.doesNotMatch(permission(limited,userId,'none'), /\sdisabled=""/);
});
test('matrix has one column per role including Leader and no preview or sidebar', () => {
  const html = renderAdmin({ ...config, roles: [{...row, name:'Leader', builtin:true}] });
  assert.equal(html.match(/data-access-role=/g)?.length, 2);
  assert.match(html, /data-access-role="owner"/);
  assert.equal(html.match(/>Leader</g)?.length, 1);
  assert.doesNotMatch(html, /Pratinjau|<aside|Peran khusus/);
  const tracks = html.match(/<div[^>]*role="group"[^>]*aria-label="Akses [^>]+>/g) ?? [];
  assert.ok(tracks.length > 0);
  for (const track of tracks) {
    assert.match(track, /\bw-full\b/);
    assert.match(track, /\bgrid-cols-3\b/);
    assert.doesNotMatch(track, /max-w-\[132px\]/);
  }
  for (const label of ['Staff','Role','Hide','View','Edit']) assert.ok(html.includes(label));
  const modules = sidebarModules.filter(group => group.id !== 'sistem').flatMap(group => group.items);
  for (const item of modules) assert.equal(html.split(`data-module="${item.id}"`).length, 2);
});

test('Gudang uses its own two ceilings, not Staff limits or a display label', async () => {
  const gudang = { ...row, name: 'Gudang', builtin: true, roleKey: 'gudang', rules: { delivery: 'edit', 'receive-barang': 'view' } };
  const system = { ...row, id: userId, name: 'Staff', system: true, rules: { delivery: 'none' } };
  const { roles } = await service({ ...config, roles: [system, gudang] }).api.readAccess();
  const html = renderAdmin({ ...config, roles });
  assert.match(permission(html,roleId,'edit','delivery'), /aria-pressed="true"/);
  assert.match(permission(html,roleId,'view','receive-barang'), /aria-pressed="true"/);
  for (const choice of ['none','view','edit']) {
    assert.doesNotMatch(permission(html,roleId,choice,'delivery'), / disabled=""/);
    assert.match(permission(html,roleId,choice,'sampling'), / disabled=""/);
  }
  const mine = await service({ id: userId, role: 'staff', title: 'Gudang', rules: gudang.rules, isGudang: true }).api.myAccess();
  assert.equal(mine.isGudang, true);
});
