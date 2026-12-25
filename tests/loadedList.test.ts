import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

type Result = { data: string[] | null; error: { message: string } | null };
type View = { items: string[]; loading: boolean; error: string | null; retry: () => void; refresh: () => Promise<void> };

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Menjalankan hook aslinya dengan React tiruan; efek berjalan lagi hanya bila dependensinya berubah. */
function mount(results: (Result | Error)[]) {
  const states: unknown[] = [];
  const deps: unknown[][] = [];
  const notices: string[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const load = async () => {
    const next = results.shift();
    assert.ok(next, 'pemuatan tidak boleh lebih banyak dari yang diharapkan');
    if (next instanceof Error) throw next;
    return next;
  };
  const exports: Record<string, (load: unknown) => View> = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL('../src/hooks/useLoadedList.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports,
    Error,
    require(name: string) {
      if (name === 'react') return {
        useState(initial: unknown) {
          const i = cursor++;
          if (!(i in states)) states[i] = initial;
          return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
        },
        useCallback: (fn: unknown) => fn,
        useEffect(effect: () => void, next: unknown[]) {
          const i = cursor++;
          if (deps[i]?.every((value, n) => Object.is(value, next[n]))) return;
          deps[i] = next;
          effects.push(effect);
        },
      };
      if (name === '@/lib/notify') return { notify: { error: (_error: unknown, message: string) => notices.push(message) } };
      throw new Error(name);
    },
  });
  const render = () => {
    cursor = 0;
    const view = exports.useLoadedList(load);
    const pending = effects;
    effects = [];
    pending.forEach((effect) => effect());
    return view;
  };
  return { render, notices };
}

test('gagal memuat bukan daftar kosong, dan coba lagi memuat ulang', async () => {
  const hook = mount([{ data: null, error: { message: 'Failed to fetch' } }, { data: ['Budi'], error: null }]);
  assert.equal(hook.render().loading, true);
  await tick();
  const failed = hook.render();
  assert.equal(failed.loading, false);
  assert.equal(failed.error, 'Failed to fetch');

  failed.retry();
  assert.equal(hook.render().loading, true);
  await tick();
  const ready = hook.render();
  assert.equal(ready.error, null);
  assert.deepEqual([...ready.items], ['Budi']);
});

test('layanan yang melempar error tidak membuat halaman memuat selamanya', async () => {
  const hook = mount([new Error('Failed to fetch')]);
  hook.render();
  await tick();
  const view = hook.render();
  assert.equal(view.loading, false);
  assert.equal(view.error, 'Failed to fetch');
});

test('muat ulang yang gagal mempertahankan baris yang sudah tampil', async () => {
  const hook = mount([{ data: ['Budi', 'Sari'], error: null }, { data: null, error: { message: 'Failed to fetch' } }]);
  hook.render();
  await tick();
  await hook.render().refresh();
  const view = hook.render();
  assert.deepEqual([...view.items], ['Budi', 'Sari']);
  assert.equal(view.error, null);
  assert.deepEqual(hook.notices, ['Data gagal dimuat ulang.']);
});
