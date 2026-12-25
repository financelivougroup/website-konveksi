import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

export interface HarnessElement { type: unknown; props: Record<string, unknown> }

/**
 * Penanda langkah yang asli untuk harness VM, supaya tes halaman memeriksa
 * tombol yang benar-benar dirender dan bukan tiruannya.
 */
export function loadStepTrail() {
  const exports: { StepTrail?: (props: Record<string, unknown>) => HarnessElement } = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/StepTrail.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: (name: string) => {
    if (name === 'react/jsx-runtime') return jsx;
    if (name === 'lucide-react') return { Check: 'Check', LockKeyhole: 'LockKeyhole' };
    if (name === '@/components/ui/button') return { Button: 'Button' };
    if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
    throw new Error(`Unexpected import ${name}`);
  } });
  if (!exports.StepTrail) throw new Error('StepTrail tidak diekspor');
  return exports.StepTrail;
}
