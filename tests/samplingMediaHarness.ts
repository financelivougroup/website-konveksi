import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

const exports: Record<string, (props: Record<string, unknown>) => unknown> = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Sampling/SamplingMediaField.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText, { exports, require(name: string) {
  if (name === 'react/jsx-runtime') return jsx;
  if (name === 'react') return { useRef: () => ({ current: null }) };
  if (name === '@/lib/utils') return { cn: (...classes: string[]) => classes.filter(Boolean).join(' ') };
  if (name === '@/components/Upload/UploadedFileCard') return { UploadedFileCard: (props: Record<string, unknown>) => props };
  if (name === 'lucide-react' || name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
  throw new Error(name);
} });
export const renderSamplingMediaField = exports.SamplingMediaField;
export const renderSamplingMediaPreview = exports.SamplingMediaPreview;
