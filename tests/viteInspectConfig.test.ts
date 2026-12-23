import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');

test('inspectAttr melewati JSX Fragment agar tidak memasang prop code-path', () => {
  assert.match(config, /inspectAttr\(\{\s*predicate:/);
  assert.match(config, /name\?\.type === 'JSXIdentifier' && .*name\?\.name === 'Fragment'/);
  assert.match(config, /return !\(element\.type === 'JSXElement' && element\.openingElement\?\.name\?\.type === 'JSXIdentifier' && element\.openingElement\?\.name\?\.name === 'Fragment'\)/);
});
