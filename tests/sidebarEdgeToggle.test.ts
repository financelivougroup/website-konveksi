import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('desktop sidebar uses the edge rail without a header toggle icon', () => {
  const sidebar = read('../src/components/Layout/AppSidebar.tsx');
  assert.doesNotMatch(sidebar, /\bSidebarTrigger\b/);
  assert.match(sidebar, /<SidebarRail\s*\/>/);
  assert.match(sidebar, /<TeamSwitcher\b[^>]*\bisCollapsed=\{isCollapsed\}[^>]*\/>/);
});

test('mobile keeps its separate sidebar opener', () => {
  const app = read('../src/App.tsx');
  assert.match(app, /<header[^>]*md:hidden[^>]*>\s*<SidebarTrigger\s*\/>/);
});
