import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { button, createHarness, elements, text, type HarnessElement } from './renderHarness.ts';

// Mobile Planning Produksi: tombol Add sebaris dengan toggle, ikon Activity Log
// sejajar judul (termasuk di 360px), Generate Target pindah ke Target Jahit,
// spacing vertikal rapat, dan Kode Produksi Client/Konveksi ditumpuk full width
// di dialog.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = read('src/pages/PlanningProduksiPage.tsx');

/** Halaman aslinya; hanya data, akun, dan komponen tampilan yang ditiru. */
async function planning(access = 'full') {
  const kosong = async () => ({ data: [], error: null });
  const harness = createHarness({ stubs: {
    '@/contexts/AuthContext': { useAuth: () => ({ profile: { id: 'u', role: 'owner' } }) },
    '@/lib/columnSettings': { useColumnSettings: () => ({ hidden: new Set(), frozen: [] }) },
    '@/lib/complainHelper': {},
    '@/lib/notify': {},
    '@/services/planningProduksi': { list: kosong },
    '@/services/registerPenjahit': { fetchAll: kosong, activePenjahitNames: () => [] },
    '@/services/tailorDesign': { listTailorDesigns: async () => { throw new Error('tidak dipakai di sini'); } },
  } });
  return { harness, tree: await harness.mount(harness.load('@/pages/PlanningProduksiPage').PlanningProduksiPage, { access }) };
}

const children = (node: HarnessElement | undefined) => [node?.props.children].flat().filter(Boolean) as HarnessElement[];
const className = (node: HarnessElement | undefined) => String(node?.props.className);

test('Generate Target pindah ke Target Jahit dan tetap hitam, bukan violet', async () => {
  const { tree } = await planning();
  assert.equal(elements(tree).find(node => node.type === 'PageHeader')?.props.children, undefined, 'kepala Planning tidak membawa tombol');
  assert.equal(elements(tree).some(node => node.type === 'Button' && /generate/i.test(text(node))), false);

  assert.match(read('src/pages/TargetJahitPage.tsx'), /<PageHeader title="Target Jahit"[^>]*>\s*\{tab === 'target' && canGenerate && <GenerateTargetDialog /);
  const dialog = read('src/components/TargetJahit/GenerateTargetDialog.tsx');
  assert.match(dialog, /<DialogTrigger asChild>\s*<Button size="sm"><Sparkles \/>Generate Target<\/Button>/, 'varian utama, tanpa warna sendiri');
  assert.doesNotMatch(page + dialog, /bg-violet-500|hover:bg-violet-600/);
});

test('tombol Add sebaris dengan toggle, hanya di tab Planning Jahit dan untuk yang boleh mengubah', async () => {
  const { harness, tree } = await planning();
  const row = elements(tree).find(node => children(node).some(child => child.type === 'TabsList'));
  assert.deepEqual(children(row).map(child => child.type), ['TabsList', 'Button']);
  assert.equal(text(children(row)[1]), 'Add');
  assert.match(className(row), /^flex shrink-0 items-center justify-between /);
  assert.doesNotMatch(className(row), /flex-wrap|flex-col/, 'Add tidak bisa turun ke baris berikutnya');
  assert.doesNotMatch(page, /<Plus \/>Tambah/, 'label lama tidak kembali');

  (elements(tree).find(node => node.type === 'Tabs')?.props.onValueChange as (tab: string) => void)('design');
  assert.equal(button(await harness.settle(), 'Add'), undefined, 'Register Design punya tombolnya sendiri');
  assert.equal(button((await planning('view')).tree, 'Add'), undefined);
});

test('ikon Activity Log selalu sebaris dengan judul; hanya tombol halaman yang boleh turun baris', async () => {
  const activity = { visible: true, open: false, toggle() {} };
  const harness = createHarness({
    real: ['@/components/Control/ActivityLogButton'],
    stubs: { '@/contexts/PageActivityContext': { usePageActivity: () => activity } },
  });
  const { PageHeader } = harness.load('@/components/Layout/PageHeader');
  const header = await harness.mount(PageHeader, { title: 'Target Jahit', children: { type: 'Button', props: { children: 'Generate Target' } } }) as HarnessElement;
  const [group, log, ...sisa] = children(header);
  assert.equal(log.props['aria-label'], 'Activity Log');
  assert.deepEqual(sisa, []);
  assert.match(className(header), /^flex shrink-0 items-start /);
  assert.doesNotMatch(className(header), /flex-wrap|flex-col/, 'judul dan ikon tidak pernah terpisah baris');
  assert.match(className(group), /flex-wrap/);
  assert.equal(text(elements(group).find(node => node.type === 'h1')), 'Target Jahit');
  assert.ok(button(group, 'Generate Target'));
  assert.equal(button(group, 'Activity Log'), undefined, 'ikonnya di luar kelompok yang boleh patah baris');

  activity.visible = false;
  assert.equal(button(await harness.mount(PageHeader, { title: 'Target Jahit' }), 'Activity Log'), undefined);
  assert.doesNotMatch(page, /Centang planning dulu untuk generate target/, 'tidak ada teks bantuan di toolbar');
});

test('spacing vertikal header dan konten rapat', () => {
  assert.match(page, /<div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2">\s*<TabsList/, 'tab segaris dengan tabel');
  assert.match(page, /cn\('flex flex-col flex-1 min-h-0 pt-2 pb-3 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/, 'padding vertikal konten rapat');
  assert.match(page, /<div className="shrink-0 flex flex-wrap items-center gap-2 mb-2">\s*<div className="relative w-full min-w-0 md:flex-1 md:max-w-xs">/, 'kotak cari selebar layar di HP');
});

test('Kode Produksi Client dan Konveksi ditumpuk full width di dialog', () => {
  const codeStart = page.indexOf('<div className="space-y-3">\n              <div>\n                {/* `-trigger`');
  const codePair = page.slice(codeStart, page.indexOf('grid grid-cols-2 gap-3', codeStart));
  assert.match(page, /<div className="space-y-3">\s*<div>\s*\{\/\* `-trigger` mengikuti id yang dipasang AppSelect/, 'pasangan kode memakai stack vertikal, bukan grid dua kolom');
  assert.doesNotMatch(codePair, /grid-cols-2/, 'tidak ada grid dua kolom untuk pasangan kode');
  assert.match(codePair, /Kode Produksi Client[\s\S]*Kode Produksi Konveksi[\s\S]*Terisi otomatis/, 'kedua field berurutan dalam satu stack');
});
