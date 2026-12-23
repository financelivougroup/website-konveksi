import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');

test('toolbar Target Jahit membungkus di mobile sehingga Import tidak terpotong', () => {
  assert.match(page, /<div className="flex flex-wrap items-center gap-2 mb-3">/);
  assert.match(page, /<div className="relative w-full min-w-0 flex-1 sm:max-w-xs">/);
  assert.doesNotMatch(page, /<div className="flex items-center gap-2 mb-3">\s*<div className="relative flex-1 max-w-xs">/);
});
