import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { productionBoardStageForGroup } from '../src/lib/productionBoardLifecycle.ts';
import { ORDER_PRICE_COMPONENTS } from '../src/types/pipeline.ts';
import type { KanbanGroup } from '../src/lib/kanban.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const page = read('pages/ProductionMonitoring.tsx');
const detail = read('components/Production/KanbanCardDetail.tsx');

test('materialRows sudah tidak diturunkan di halaman (section Material actual Cutting dihapus)', () => {
  assert.doesNotMatch(page, /const materialRows =/);
  assert.doesNotMatch(page, /data=\{materialRows\}/);
});

test('Cutting tidak lagi menampilkan tabel Material actual Cutting maupun caption legacy', () => {
  assert.doesNotMatch(page, /Material actual Cutting/);
  assert.doesNotMatch(page, /Detail legacy hanya baca/);
  assert.doesNotMatch(page, /Snapshot BOM tidak tersedia untuk order ini/);
  assert.doesNotMatch(page, /const materialRows =/);
  // Actual Cutting kini bisa diisi langsung di tabel Cutting, dan Selisih ikut draft.
  assert.match(page, /aria-label=\{`Actual cutting \$\{String\(item\.variation\)\}`\}/);
  assert.match(page, /saveCuttingActual\(item\)/);
  assert.match(page, /const selisih = cuttingDifference\(/);
  // Kartu "Dicatat oleh / Foto bukti Cutting" dihapus dari step Cutting.
  assert.doesNotMatch(page, /Dicatat oleh/);
});

test('all stages share a full-width bounded overlay with stage-owned scrolling', () => {
  const overlay = page.split('PRODUCT NOTE FULL-SCREEN OVERLAY')[1].split('</Dialog>')[0];
  assert.match(overlay, /h-\[94dvh\].*w-\[98vw\].*max-w-none.*sm:max-w-none/);
  assert.match(detail, /grid w-full flex-1 min-h-0/);
  for (const stage of ['REQUEST', 'PREPARE', 'CUTTING']) {
    assert.ok(detail.includes(`lifecycleStage === '${stage}'`));
  }
  assert.match(detail, /overflow-y-auto.*OrderLifecycleResult/);
  const stageWrappers = detail.split("lifecycleStage === 'REQUEST'")[1].split('</section>')[0];
  assert.doesNotMatch(stageWrappers, /max-w-(?:xl|\d|screen)|h-\[\d/);
});

test('Progress keeps variation/log/chart controls without the redundant notice and summary', () => {
  assert.doesNotMatch(detail, /Tahap mengikuti data tersimpan/);
  assert.doesNotMatch(detail, /stageProgress|STAGE_BAR|>Total qty<|>Variasi</);
  for (const retained of ['Daftar Variasi', 'Pergerakan Harian', 'Riwayat Laporan', 'variationColumns', 'historyColumns', '<PageFooter', '<PillTabs']) {
    assert.ok(detail.includes(retained));
  }
});

test('Cutting execution PIC and date share responsive columns using existing inputs', () => {
  const dialog = read('components/Production/CuttingEvidenceDialog.tsx');
  assert.match(dialog, /grid grid-cols-1 gap-3\.5 sm:grid-cols-2[\s\S]*PIC pelaksanaan[\s\S]*Tanggal pelaksanaan[\s\S]*<\/div>/);
  assert.match(dialog, /people: readonly Pick<RegisterPenjahitRow, 'picPenjahit'>\[\]/);
  assert.match(dialog, /<Select value=\{pic \|\| undefined\} onValueChange=\{setPic\} disabled=\{busy\}>/);
  assert.match(dialog, /<SelectTrigger id="cutting-evidence-pic" aria-label="PIC pelaksanaan"[^>]*>[\s\S]*?<SelectValue placeholder="Pilih PIC" \/>/);
  assert.match(dialog, /\{picNames\.map\(name => <SelectItem key=\{name\} value=\{name\}>\{name\}<\/SelectItem>\)\}/);
  assert.match(dialog, /\{pic && !picNames\.includes\(pic\) && <SelectItem value=\{pic\}>\{pic\}<\/SelectItem>\}/);
  assert.doesNotMatch(dialog, /<Input value=\{pic\}/);
  assert.match(dialog, /executionPic: pic.trim\(\), executionDate: date/);
  assert.match(dialog, /guard.current/);
});

test('PIC Cutting memakai dropdown karyawan dari preparationPeople', () => {
  assert.match(page, /import \{ Select, SelectContent, SelectItem, SelectTrigger, SelectValue \} from '@\/components\/ui\/select';/);
  assert.match(page, /Array\.from\(new Set\(preparationPeople\.map\(p => p\.picPenjahit\.trim\(\)\)\.filter\(Boolean\)\)\)/);
  assert.match(page, /<Select value=\{cuttingPic \|\| undefined\} onValueChange=\{setCuttingPic\} disabled=\{lifecycleBusy\}>/);
  assert.match(page, /<SelectTrigger id="cutting-pic" aria-label="PIC Cutting" className="h-8 w-\[190px\] text-\[12px\]">/);
  assert.match(page, /<SelectValue placeholder="PIC Cutting" \/>/);
  assert.match(page, /\{cuttingPicNames\.map\(name => <SelectItem key=\{name\} value=\{name\}>\{name\}<\/SelectItem>\)\}/);
  assert.match(page, /\{cuttingPic && !cuttingPicNames\.includes\(cuttingPic\) && <SelectItem value=\{cuttingPic\}>\{cuttingPic\}<\/SelectItem>\}/);
  assert.doesNotMatch(page, /<Input aria-label="PIC Cutting"/);
  assert.match(page, /people=\{preparationPeople\}/);
});

const identityAside = () => detail.split('aria-label="Identitas produksi"')[1].split('</aside>')[0];

test('Production identity panel is a full-height photo surface, not a stacked 9:16 card', () => {
  const aside = identityAside();
  assert.ok(aside, 'identity aside exists');
  assert.match(aside, /className="relative min-h-0 min-w-0 overflow-hidden rounded-xl border bg-background"/);
  assert.match(aside, /<div className="absolute inset-0 h-full w-full [^"]*bg-slate-100" data-production-photo>/);
  assert.doesNotMatch(aside, /aspect-\[9\/16\]|shrink-0|overflow-y-auto/);
  // Existing photo source and the real empty state both survive the refactor.
  assert.match(aside, /<img\s+src=\{group\.photoUrl\}[\s\S]*?className="h-full w-full object-cover"/);
  assert.match(aside, /<ImageOff className="w-8 h-8 text-slate-300" \/>/);
});

test('identity overlay: product line then aligned Konveksi/Client codes without badge', () => {
  const aside = identityAside();
  const overlay = aside.split('<div className="absolute inset-x-0 bottom-0')[1];
  assert.ok(overlay, 'bottom overlay exists');
  assert.match(overlay, /^ space-y-2 rounded-b-xl bg-gradient-to-t from-black\/80 via-black\/50 to-transparent px-3 pb-3 pt-10">/);
  assert.doesNotMatch(overlay.split('>')[0], /bg-background|\bborder-t\b|shadow|bg-muted/);

  assert.doesNotMatch(overlay, /grid-cols-2/);
  assert.match(overlay, /truncate text-\[13px\] font-semibold leading-tight text-white">\{group\.product \|\| EM_DASH\}/);
  assert.match(overlay, /font-normal text-white\/60"> · \{group\.brand\}/);

  // Label & kode sejajar dalam grid dua kolom; badge Otomatis dihapus.
  assert.match(overlay, /<dl className="grid grid-cols-\[56px_minmax\(0,1fr\)\] items-baseline gap-x-2 gap-y-1">/);
  assert.doesNotMatch(overlay, /Otomatis/);
  assert.match(overlay, /<dt className="text-\[11px\] uppercase tracking-wide text-white\/60">Konveksi<\/dt>/);
  assert.match(overlay, /<dt className="text-\[11px\] uppercase tracking-wide text-white\/60">Client<\/dt>/);
  assert.match(overlay, /min-w-0 truncate text-\[11px\] font-medium text-white" title=\{group\.productNote\}>\{group\.productNote\}/);
  assert.match(overlay, /min-w-0 truncate text-\[11px\] font-medium text-white" title=\{group\.clientProductionCode \?\? undefined\}/);
  assert.doesNotMatch(overlay, /break-all|shrink-0/);
});

test('detail left identity column matches Sampling width (22fr)', () => {
  assert.match(
    detail,
    /grid-cols-\[minmax\(170px,22fr\)_minmax\(0,78fr\)\]/,
    'identity column widened to Sampling proportions when discussion is closed',
  );
  assert.match(
    detail,
    /grid-cols-\[minmax\(170px,22fr\)_minmax\(0,52fr\)_minmax\(240px,26fr\)\]/,
    'identity column keeps 22fr with the discussion column open',
  );
});

const overlay = () => page.split('PRODUCT NOTE FULL-SCREEN OVERLAY')[1].split('</Dialog>')[0];

test('a Request card opens on Request and its saved order is editable there', () => {
  const draft = {
    productNote: 'PO/001',
    status: 'NEW',
    sourceOrderId: 'order-draft',
    workOrders: [],
  } as unknown as KanbanGroup;
  const stage = productionBoardStageForGroup(draft, {
    'order-draft': { snapshot: {}, marker: null, readiness: null },
  });
  assert.equal(stage, 'REQUEST');

  // Edit authority comes from the card's own stage, never from a stale selection.
  assert.match(overlay(), /mode=\{!readOnly && \(EDIT_ANY_STAGE \|\| currentLifecycleStage === 'REQUEST'\) \? 'edit' : 'view'\}/);
  assert.doesNotMatch(overlay(), /mode=\{lifecycleStage/);
});

test('Request step renders the shared OrderEntryDialog instead of a read-only summary', () => {
  const requestBranch = detail.split("lifecycleStage === 'REQUEST' || lifecycleStage === 'NEW'")[1].split("lifecycleStage === 'PREPARE'")[0];
  assert.match(requestBranch, /\{newContent\}/);
  assert.match(overlay(), /<OrderEntryDialog[\s\S]*?embedded open/);
});

test('Request keeps Qty Planning editable while price components live in Costing', () => {
  const orderDialog = read('components/OrderEntry/OrderEntryDialog.tsx');
  const costing = read('components/Production/CostingPanel.tsx');
  assert.equal(ORDER_PRICE_COMPONENTS.length, 8);
  // Qty rencana tetap bisa diubah walau struktur (warna/size) terkunci — EDIT_ANY_STAGE.
  assert.match(orderDialog, /name=\{`variations\.\$\{index\}\.plannedQuantity`\}[\s\S]*?disabled=\{readOnly\}/);
  // Komponen harga tidak lagi dirender di Request.
  assert.doesNotMatch(orderDialog, /Komponen harga per potong/);
  assert.doesNotMatch(orderDialog, /name=\{`components\.\$\{index\}\.value`\}/);
  // Costing yang mengisi dan menyimpan komponen (margin ikut di sini).
  assert.match(costing, /aria-label=\{`\$\{row\.label\} per pcs`\}/);
  assert.match(costing, /saveOrderPrice\(orderId/);
});

test('Production UI names invalid Qty Planning next to the field and on Save', () => {
  const orderDialog = read('components/OrderEntry/OrderEntryDialog.tsx');
  // Per-row reason renders immediately for zero, negative or decimal plans.
  assert.match(orderDialog, /input\.value != null && \(!Number\.isSafeInteger\(input\.value\) \|\| input\.value <= 0\)/);
  assert.match(orderDialog, /Qty Planning harus bilangan bulat lebih dari 0\./);
  assert.match(orderDialog, /role="status" className="max-w-\[140px\] text-\[11px\] text-destructive"/);
  // Summary issue also covers a non-sample order once any variation is filled.
  assert.match(orderDialog, /watchedVariations\.some\(variation => \(variation\.color \?\? ''\)\.trim\(\)/);
  assert.match(orderDialog, /\{variationIssue && \(\s*<p role="status" className="text-\[12px\] text-amber-700">\{variationIssue\}<\/p>/);
});

test('saving a Request stays in Request and never pulls production', () => {
  const orderDialog = read('components/OrderEntry/OrderEntryDialog.tsx');
  assert.match(orderDialog, /Saving persists Request only/);
  const finish = orderDialog.split('async function finishSavedOrder')[1].split('async function retryStart')[0];
  assert.doesNotMatch(finish, /onStartProduction|startSavedProductionOrder|pull/i);
  assert.match(finish, /onSaved\(saved, warning\)/);
  assert.match(orderDialog, /Simpan perubahan/);
});


// ===== Production Order list: newest-first, removals, pagination =====

test('work order terbaru selalu di atas: tanggal WO lalu rantai tie-break nyata, versi menaik hilang', () => {
  assert.match(page, /const byWoDate = db\.localeCompare\(da\); \/\/ newest first → oldest at bottom/);
  assert.match(page, /if \(byWoDate !== 0\) return byWoDate;/);
  assert.match(page, /const poBySourceOrderId = new Map\(intakeOrders\.map\(order => \[order\.id, order\]\)\);/);
  assert.match(page, /const byPoDate = \(poB\?\.\s*createdAt \|\| poB\?\.pulledAt \|\| ''\)\.localeCompare\(poA\?\.createdAt \|\| poA\?\.pulledAt \|\| ''\);/);
  assert.match(page, /if \(byPoDate !== 0\) return byPoDate;/);
  assert.match(page, /const byPulledAt = \(b\.pulledAt \|\| ''\)\.localeCompare\(a\.pulledAt \|\| ''\);/);
  assert.match(page, /if \(byPulledAt !== 0\) return byPulledAt;/);
  assert.match(page, /noteActivity\(record\.workOrderId, record\.executionDate\);/);
  assert.match(page, /noteActivity\(record\.workOrderId, record\.inputAt\);/);
  assert.match(page, /noteActivity\(record\.workOrderId, record\.tanggalLaporan\);/);
  assert.match(page, /noteActivity\(record\.workOrderId, record\.tanggalImport\);/);
  assert.match(page, /noteActivity\(record\.workOrderId, record\.syncedAt\);/);
  assert.match(page, /const byActivity = \(latestActivityAtByWO\.get\(b\.id\) \|\| ''\)\.localeCompare\(latestActivityAtByWO\.get\(a\.id\) \|\| ''\);/);
  assert.match(page, /if \(byActivity !== 0\) return byActivity;/);
  assert.match(page, /return b\.id\.localeCompare\(a\.id\);/);
  assert.match(page, /\.sort\(byNewestFirst\);/);
  assert.doesNotMatch(page, /return db\.localeCompare\(da\); \/\/ newest first → oldest at bottom/);
  assert.doesNotMatch(page, /if \(db !== da\) return db\.localeCompare\(da\);/);
  assert.doesNotMatch(page, /return da\.localeCompare\(db\)/);
  assert.doesNotMatch(page, /oldest first/);
  // Kanban dan List mewarisi urutan yang sama dari decoratedWO.
  assert.match(page, /buildKanbanGroups\(decoratedWO\)/);
  assert.match(page, /applySorts\(applyFilters\(flatRows, rawFilters\), rawSorts\)/);
});

test('section Material actual Cutting dan caption legacy sudah dihapus dari sumber', () => {
  assert.doesNotMatch(page, /Material actual Cutting/);
  assert.doesNotMatch(page, /Detail legacy hanya baca/);
  assert.doesNotMatch(page, /Snapshot BOM tidak tersedia untuk order ini/);
  assert.doesNotMatch(page, /const materialRows =/);
});

test('List ALL berpaginasi client-side 50/100/200 dengan footer ala Pancake', () => {
  // Footer kini PageFooter bersama (dulu inline di halaman ini): teks
  // "Menampilkan … dari … variasi", aria-label panah, dan pilihan
  // 50/100/200 tinggal di komponen bersama; halaman hanya memilikinya state.
  const sharedFooter = read('components/Table/PageFooter.tsx');
  assert.match(page, /const \[listPage, setListPage\] = useState\(1\)/);
  assert.match(page, /const \[listPageSize, setListPageSize\] = useState\(50\)/);
  assert.match(page, /paginate\(rawRows, clampPage\(listPage, rawRows\.length, listPageSize\), listPageSize\)/);
  assert.match(page, /useEffect\(\(\) => \{ setListPage\(1\); \}, \[rawFilters, rawSorts, searchQuery, decoratedWO\]\)/);
  assert.match(page, /<PageFooter[\s\S]*?unit="variasi"/);
  assert.match(sharedFooter, /Menampilkan .*dari/);
  assert.match(sharedFooter, /aria-label="Halaman sebelumnya"/);
  assert.match(sharedFooter, /aria-label="Halaman berikutnya"/);
  assert.match(sharedFooter, /aria-label="Baris per halaman"/);
  assert.match(sharedFooter, /\{size\} per halaman/);
  assert.match(read('lib/pagination.ts'), /PAGE_SIZES = \[50, 100, 200\]/, 'ukuran baku [50,100,200] tinggal di lib/pagination');
});

test('tabel log panel diurutkan terbaru di atas di halaman ini', () => {
  assert.match(page, /a\.tanggal < b\.tanggal \? 1 : -1/);
});

test('KanbanCardDetail scopes its log filter to the opened card so no selection leaks between cards', () => {
  assert.match(detail, /cardKey: string; stage: StageFilter; page: number; pageSize: number/);
  assert.match(detail, /const stage = selection\.cardKey === group\.productNote \? selection\.stage : 'all'/);
  assert.match(detail, /const page = selection\.cardKey === group\.productNote \? selection\.page : 1/);
  assert.doesNotMatch(detail, /const \[stage, setStage\] = useState<StageFilter>/);
});
