import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { Fragment } from 'react/jsx-runtime';

export interface HarnessElement { type: unknown; props: Record<string, unknown>; key?: string | null }
interface Hook { value?: unknown; deps?: unknown[]; cleanup?: unknown }
interface Instance { hooks: Hook[]; seen: boolean }

const nodeRequire = createRequire(import.meta.url);

/** Hasil terjemahan dipakai bersama semua harness dalam satu berkas tes. */
const transpiled = new Map<string, string>();
function transpile(url: URL): string {
  const cached = transpiled.get(url.href);
  if (cached !== undefined) return cached;
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  transpiled.set(url.href, outputText);
  return outputText;
}

/** Komponen tiruan: namanya tetap nama aslinya, jadi pohon hasil render mudah dibaca. */
const named = new Proxy({}, { get: (_target, key) => String(key) });

/** Dialog tertutup tidak merender isinya, sama seperti Radix. */
const dialog = {
  Dialog: ({ children, ...props }: Record<string, unknown>) => ({
    type: 'Dialog',
    props: { ...props, children: [children].flat().filter(child => props.open || (child as HarnessElement)?.type !== 'DialogContent') },
  }),
  DialogContent: 'DialogContent', DialogFooter: 'DialogFooter', DialogHeader: 'DialogHeader',
  DialogTitle: 'DialogTitle', DialogTrigger: 'DialogTrigger',
};

/**
 * Menjalankan komponen asli tanpa browser. State disimpan per posisi di pohon, dan
 * komponen yang hilang dari layar kehilangan state-nya, seperti di React.
 *
 * Modul `@/lib` dan sejenisnya dimuat asli. Semua `@/components` dan ikon ditiru,
 * kecuali yang disebut di `real`; `stubs` menang atas keduanya.
 */
export function createHarness({ real = [], stubs = {} }: { real?: string[]; stubs?: Record<string, unknown> }) {
  const instances = new Map<string, Instance>();
  const modules = new Map<string, Record<string, unknown>>();
  const effects: (() => void)[] = [];
  let current: Instance = { hooks: [], seen: true };
  let cursor = 0;
  let dirty = true;
  let root: unknown;
  let tree: unknown;

  const hook = () => (current.hooks[cursor++] ??= {});
  const changed = (slot: Hook, deps?: unknown[]) => {
    const previous = slot.deps;
    slot.deps = deps;
    return !previous || !deps || deps.some((value, index) => !Object.is(value, previous[index]));
  };
  const react = {
    Fragment,
    useState(initial: unknown) {
      const slot = hook();
      if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial;
      return [slot.value, (next: unknown) => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        dirty = true;
      }];
    },
    useRef(initial: unknown) { return (hook().value ??= { current: initial }); },
    useMemo(factory: () => unknown, deps?: unknown[]) {
      const slot = hook();
      if (changed(slot, deps)) slot.value = factory();
      return slot.value;
    },
    useCallback(callback: unknown, deps?: unknown[]) { return react.useMemo(() => callback, deps); },
    useEffect(effect: () => unknown, deps?: unknown[]) {
      const slot = hook();
      if (!changed(slot, deps)) return;
      effects.push(() => { cleanup(slot); slot.cleanup = effect(); });
    },
  };
  const cleanup = (slot: Hook) => { if (typeof slot.cleanup === 'function') slot.cleanup(); };

  function resolve(name: string, from: URL): URL {
    const base = name.startsWith('@/') ? new URL(`../src/${name.slice(2)}`, import.meta.url) : new URL(name, from);
    const found = ['', '.ts', '.tsx', '/index.ts'].map(end => new URL(base.href + end)).find(url => /\.tsx?$/.test(url.href) && existsSync(url));
    if (!found) throw new Error(`Modul tidak ditemukan: ${name}`);
    return found;
  }

  function requireFrom(from: URL) {
    return (name: string): unknown => {
      if (name in stubs) return stubs[name];
      if (name === 'react') return react;
      if (name === '@/components/ui/dialog') return dialog;
      if (name === 'lucide-react' || (name.startsWith('@/components/') && !real.includes(name))) return named;
      return name.startsWith('@/') || name.startsWith('.') ? load(resolve(name, from)) : nodeRequire(name);
    };
  }

  function load(url: URL): Record<string, unknown> {
    const cached = modules.get(url.href);
    if (cached) return cached;
    const exports: Record<string, unknown> = {};
    modules.set(url.href, exports);
    vm.compileFunction(transpile(url), ['exports', 'require'], { filename: url.pathname })(exports, requireFrom(url));
    return exports;
  }

  function expand(node: unknown, path: string): unknown {
    if (Array.isArray(node)) return node.map((child, index) => expand(child, `${path}/${(child as HarnessElement | null)?.key ?? index}`));
    if (!node || typeof node !== 'object' || !('props' in node)) return node;
    const { type, props, key } = node as HarnessElement;
    const here = `${path}>${typeof type === 'function' ? type.name : String(type)}#${key ?? ''}`;
    if (typeof type === 'function') {
      current = instances.get(here) ?? { hooks: [], seen: false };
      current.seen = true;
      cursor = 0;
      instances.set(here, current);
      return expand(type(props), here);
    }
    if (type === Fragment) return expand(props.children, here);
    return { type, props: { ...props, children: expand(props.children, here) } };
  }

  function render() {
    dirty = false;
    for (const instance of instances.values()) instance.seen = false;
    tree = expand(root, '');
    for (const [path, instance] of instances) {
      if (instance.seen) continue;
      instance.hooks.forEach(cleanup);
      instances.delete(path);
    }
    effects.splice(0).forEach(run => run());
  }

  /** Render sampai tidak ada perubahan state lagi, lalu kembalikan pohonnya. */
  async function settle(): Promise<unknown> {
    for (let round = 0; round < 100; round++) {
      if (dirty) render();
      await new Promise(done => setImmediate(done));
      if (!dirty) return tree;
    }
    throw new Error('Render tidak pernah tenang.');
  }

  return {
    load: (name: string) => load(resolve(name, new URL(import.meta.url))),
    mount(type: unknown, props: Record<string, unknown> = {}) {
      root = { type, props };
      dirty = true;
      return settle();
    },
    settle,
  };
}

export function elements(node: unknown): HarnessElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as HarnessElement;
  return [element, ...elements(element.props.children)];
}

export function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as HarnessElement).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

/** Tombol dengan tulisan atau `aria-label` persis itu. */
export function button(tree: unknown, label: string): HarnessElement | undefined {
  return elements(tree).find(node => node.type === 'Button' && (text(node) === label || node.props['aria-label'] === label));
}

export function click(node: HarnessElement | undefined) {
  if (!node) throw new Error('Tombol tidak ada.');
  if (!node.props.disabled) (node.props.onClick as () => void)();
}
