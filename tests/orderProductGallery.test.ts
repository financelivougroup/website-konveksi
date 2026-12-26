import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

type Element = { type: unknown; props: Record<string, unknown> };

const SOURCE_URL = new URL('../src/components/OrderEntry/OrderProductGallery.tsx', import.meta.url);
const source = readFileSync(SOURCE_URL, 'utf8');
// Pure helpers stay module-private so the component file only exports a
// component (React Refresh); tests opt into them explicitly.
const testableSource = `${source}\nexport { ORDER_PRODUCT_PAGE_SIZE, orderProductVersionLabel, filterOrderProducts, orderProductPageCount, orderProductPageSlice };\n`;

type GalleryItem = {
  id: string;
  name: string;
  sampleName?: string;
  brand: string;
  code: string;
  photo: string | null;
  version: number | null;
  attempt: number | null;
};

type GalleryModule = {
  OrderProductGallery: (props: Record<string, unknown>) => unknown;
  ORDER_PRODUCT_PAGE_SIZE: number;
  orderProductVersionLabel: (item: Pick<GalleryItem, 'version' | 'attempt'>) => string | null;
  filterOrderProducts: (items: GalleryItem[], query: string) => GalleryItem[];
  orderProductPageCount: (total: number, pageSize?: number) => number;
  orderProductPageSlice: (items: GalleryItem[], page: number, pageSize?: number) => GalleryItem[];
};

function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  if (typeof element.type === 'function') return nodes(element.type(element.props));
  return [element, ...nodes(element.props.children)];
}

function textOf(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(textOf).join('');
  if (value && typeof value === 'object' && 'props' in value) {
    return textOf((value as Element).props.children);
  }
  return '';
}

function loadGallery(): GalleryModule {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(testableSource, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    {
      exports,
      require(name: string) {
        if (name === 'react') {
          return {
            useState: (initial: unknown) => [initial, () => {}],
            useMemo: (factory: () => unknown) => factory(),
          };
        }
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'lucide-react') {
          return new Proxy({}, { get: (_target, key) => String(key) });
        }
        if (name === '@/components/BrandBadge') return { BrandBadge: 'BrandBadge' };
        if (name === '@/components/ui/button') return { Button: 'Button' };
        if (name === '@/components/ui/input') return { Input: 'Input' };
        if (name === '@/components/ui/scroll-area') return { ScrollArea: 'ScrollArea' };
        if (name === '@/components/ui/skeleton') return { Skeleton: 'Skeleton' };
        if (name === '@/hooks/useProductPhotoUrl') {
          return {
            useProductPhotoUrl: (path: string | null) =>
              path ? `https://media.test/${path}` : null,
          };
        }
        if (name === '@/lib/utils') {
          return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        }
        throw new Error(`Unexpected import: ${name}`);
      },
    },
  );
  return exports as unknown as GalleryModule;
}

const gallery = loadGallery();

const items: GalleryItem[] = [
  { id: 'p1', name: 'Elodie Coat', brand: 'Jojocara', code: 'JCR-01', photo: 'product-photos/elodie.jpg', version: 1, attempt: 1 },
  { id: 'p2', name: 'Nara Jeans', brand: 'Cassca', code: 'JCR-02', photo: 'product-photos/nara.jpg', version: 2, attempt: 2 },
  { id: 'p3', name: 'Mira Dress', brand: 'Livou', code: 'LVU-03', photo: 'product-photos/mira.jpg', version: 2, attempt: 4 },
  { id: 'p4', name: 'Sora Shirt', brand: 'Jojocara', code: 'JCR-04', photo: null, version: 1, attempt: 3 },
  { id: 'p5', name: 'Luna Blouse', brand: 'Cassca', code: 'CSC-05', photo: 'product-photos/luna.jpg', version: 3, attempt: 1 },
  { id: 'p6', name: 'Tara Skirt', brand: 'Livou', code: 'LVU-06', photo: 'product-photos/tara.jpg', version: 1, attempt: 2 },
  { id: 'p7', name: 'Aria Jacket', brand: 'Jojocara', code: 'JCR-07', photo: 'product-photos/aria.jpg', version: 2, attempt: 1 },
  { id: 'p8', name: 'Nova Pants', brand: 'Cassca', code: 'CSC-08', photo: 'product-photos/nova.jpg', version: 1, attempt: 4 },
  { id: 'p9', name: 'Kira Vest', brand: 'Livou', code: 'LVU-09', photo: 'product-photos/kira.jpg', version: 4, attempt: 2 },
];

function render(overrides: Record<string, unknown> = {}) {
  const selected: string[] = [];
  const tree = gallery.OrderProductGallery({
    items,
    selectedId: 'p2',
    onSelect: (id: string) => selected.push(id),
    ...overrides,
  });
  return { tree, selected };
}

function cardsOf(tree: unknown) {
  return nodes(tree).filter(node => 'data-order-product-card' in node.props);
}

test('memakai resolver foto asli dan tidak mengarang foto', () => {
  const { tree } = render();
  const card = cardsOf(tree).find(node => node.props['data-order-product-card'] === 'p1');
  assert.ok(card);
  const image = nodes(card).find(node => node.type === 'img');
  assert.equal(image?.props.src, 'https://media.test/product-photos/elodie.jpg');
  assert.match(source, /useProductPhotoUrl\(path\)/);
});

test('grid dua kolom 3:4 dengan baris intrinsik, scroll terpisah dari pager', () => {
  assert.match(source, /grid w-full grid-cols-2 content-start gap-2 sm:gap-3/);
  assert.match(source, /aspect-\[3\/4\] w-full min-w-0/);
  assert.doesNotMatch(source, /auto-rows-fr|grid-rows-\[/);
  assert.match(source, /data-order-product-scroll=""/);
  assert.match(source, /className="mt-3 min-h-0 flex-1"/);
  assert.match(source, /<ScrollArea/);
  assert.doesNotMatch(source, /scrollbar-gutter|overflow-y-auto/);
  assert.match(source, /data-order-product-pager=""/);
  assert.match(source, /flex shrink-0 flex-wrap items-center justify-center gap-1 border-t pt-3/);
  assert.ok(
    source.indexOf('data-order-product-scroll') < source.indexOf('data-order-product-pager'),
    'pager berada di luar dan setelah area scroll',
  );
  assert.match(source, /flex h-full min-h-0 max-h-\[calc\(100dvh-8rem\)\] w-full min-w-0 flex-col overflow-hidden/);
  assert.match(source, /bg-background p-3 sm:p-4/);
});

test('kartu menampilkan nama, V · AT, brand, dan atribut QA', () => {
  const { tree } = render();
  const cards = cardsOf(tree);
  assert.equal(cards.length, 4, 'halaman pertama berisi 4 produk');
  assert.deepEqual(
    cards.map(card => card.props['data-order-product-card']),
    ['p1', 'p2', 'p3', 'p4'],
  );

  const selected = cards[1];
  assert.equal(selected.props['data-order-version'], 'V2 · AT-2');
  assert.equal(selected.props['data-order-brand'], 'Cassca');
  assert.equal(selected.props['aria-pressed'], true);
  assert.match(String(selected.props.className), /ring-2 ring-neutral-900/);
  assert.ok(nodes(selected).some(node => node.type === 'Check'), 'kartu terpilih punya centang');
  assert.ok(nodes(selected).some(node => node.type === 'BrandBadge'));
  assert.ok(nodes(selected).some(node => textOf(node) === 'V2 · AT-2'));

  const unselected = cards[0];
  assert.equal(unselected.props['aria-pressed'], false);
  assert.ok(!nodes(unselected).some(node => node.type === 'Check'));
  assert.ok(nodes(unselected).some(node => textOf(node) === 'Elodie Coat'));
  assert.ok(nodes(unselected).some(node => textOf(node) === 'V1 · AT-1'));
});

test('versi dan attempt null tidak dirender sebagai data palsu', () => {
  assert.equal(gallery.orderProductVersionLabel({ version: null, attempt: null }), null);
  assert.equal(gallery.orderProductVersionLabel({ version: 2, attempt: null }), 'V2');
  assert.equal(gallery.orderProductVersionLabel({ version: null, attempt: 3 }), 'AT-3');
  assert.equal(gallery.orderProductVersionLabel({ version: 2, attempt: 2 }), 'V2 · AT-2');

  const bare = [{ id: 'bare', name: 'Tanpa Versi', brand: 'Jojocara', code: 'JCR-00', photo: null, version: null, attempt: null }];
  const { tree } = render({ items: bare, selectedId: null });
  const card = cardsOf(tree)[0];
  assert.equal(card.props['data-order-version'], undefined);
  assert.ok(!nodes(card).some(node => node.type === 'img'), 'foto kosong memakai placeholder');
  assert.ok(nodes(card).some(node => node.type === 'Shirt'));
  assert.ok(!nodes(card).some(node => /^(V\d|AT-\d)/.test(textOf(node))), 'tidak ada label versi karangan');
});

test('pencarian menyaring nama, brand, dan kode; hitungan mengikuti hasil', () => {
  assert.equal(gallery.ORDER_PRODUCT_PAGE_SIZE, 4);
  assert.equal(gallery.filterOrderProducts(items, '').length, 9);
  assert.deepEqual(
    gallery.filterOrderProducts(items, '  nara ').map((item: { id: string }) => item.id),
    ['p2'],
  );
  assert.deepEqual(
    gallery.filterOrderProducts(items, 'CASSCA').map((item: { id: string }) => item.id),
    ['p2', 'p5', 'p8'],
  );
  assert.deepEqual(
    gallery.filterOrderProducts(items, 'LVU-09').map((item: { id: string }) => item.id),
    ['p9'],
  );
  assert.equal(gallery.filterOrderProducts(items, 'tidak-ada').length, 0);

  const { tree } = render();
  assert.ok(nodes(tree).some(node => textOf(node) === '9 produk'));
  assert.equal(nodes(tree).find(node => node.type === 'Input')?.props.placeholder, 'Cari produk, client, atau kode...');
  assert.equal(nodes(tree).find(node => node.type === 'Input')?.props['aria-label'], 'Cari produk');
});

test('kartu menampilkan nama produksi, tetapi pencarian juga menemukannya lewat nama Sampling', () => {
  const gena = { ...items[2], id: 'gena', name: 'Gena Pants', sampleName: 'Pleats Pants' };
  for (const query of ['gena', 'PLEATS', ' pleats pants ']) {
    assert.deepEqual(gallery.filterOrderProducts([...items, gena], query).map((item: { id: string }) => item.id), ['gena'], query);
  }
  const { tree } = render({ items: [gena], selectedId: 'gena' });
  assert.ok(nodes(tree).some(node => textOf(node) === 'Gena Pants'));
  assert.doesNotMatch(textOf(tree), /Pleats/);
});

test('paginasi numerik 4 per halaman, clamp, dan tombol panah', () => {
  assert.equal(gallery.orderProductPageCount(0), 1);
  assert.equal(gallery.orderProductPageCount(9), 3);
  assert.deepEqual(
    gallery.orderProductPageSlice(items, 1).map((item: { id: string }) => item.id),
    ['p1', 'p2', 'p3', 'p4'],
  );
  assert.deepEqual(
    gallery.orderProductPageSlice(items, 2).map((item: { id: string }) => item.id),
    ['p5', 'p6', 'p7', 'p8'],
  );
  assert.deepEqual(
    gallery.orderProductPageSlice(items, 3).map((item: { id: string }) => item.id),
    ['p9'],
  );
  assert.deepEqual(
    gallery.orderProductPageSlice(items, 99).map((item: { id: string }) => item.id),
    ['p9'],
  );
  assert.deepEqual(
    gallery.orderProductPageSlice(items, 0).map((item: { id: string }) => item.id),
    ['p1', 'p2', 'p3', 'p4'],
  );

  const { tree } = render();
  const pageButtons = nodes(tree).filter(node => /^Halaman \d+$/.test(String(node.props['aria-label'])));
  assert.deepEqual(pageButtons.map(node => node.props['aria-label']), [
    'Halaman 1',
    'Halaman 2',
    'Halaman 3',
  ]);
  assert.equal(pageButtons[0].props['aria-current'], 'page');
  assert.equal(pageButtons[1].props['aria-current'], undefined);
  const previous = nodes(tree).find(node => node.props['aria-label'] === 'Halaman sebelumnya');
  const next = nodes(tree).find(node => node.props['aria-label'] === 'Halaman berikutnya');
  assert.equal(previous?.props.disabled, true);
  assert.equal(next?.props.disabled, false);
});

test('klik kartu memanggil onSelect dan disabled mematikan interaksi', () => {
  const { tree, selected } = render();
  const card = cardsOf(tree)[0];
  (card.props.onClick as () => void)();
  assert.deepEqual(selected, ['p1']);

  const { tree: disabledTree } = render({ disabled: true });
  for (const node of cardsOf(disabledTree)) assert.equal(node.props.disabled, true);
  const input = nodes(disabledTree).find(node => node.type === 'Input');
  assert.equal(input?.props.disabled, true);
  const pageButton = nodes(disabledTree).find(node => node.props['aria-label'] === 'Halaman 2');
  assert.equal(pageButton?.props.disabled, true);
});

test('selama memuat tampil kerangka kartu, bukan "0 produk" atau tulisan kosong', () => {
  const { OrderProductGallery, ORDER_PRODUCT_PAGE_SIZE } = loadGallery();
  const tree = OrderProductGallery({ items: [], selectedId: null, onSelect() {}, loading: true });
  assert.equal(nodes(tree).filter(node => node.type === 'Skeleton').length, ORDER_PRODUCT_PAGE_SIZE);
  assert.doesNotMatch(textOf(tree), /0 produk|Tidak ada produk/);
});
