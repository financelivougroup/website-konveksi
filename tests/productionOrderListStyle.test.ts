import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('tabel Production Order memakai tipografi dan tinggi baris yang sama dengan tabel Pancake', () => {
  const page = read('src/pages/ProductionMonitoring.tsx');
  assert.match(page, /rowHeight="relaxed"/, 'baris memakai preset relaxed');
  assert.match(page, /bodyTextClass="text-\[12px\] font-normal text-neutral-950 dark:text-foreground"/, 'teks sel 12px hitam pekat tanpa bold (bukan abu-abu)');

  const table = read('src/components/Table/DataTable.tsx');
  assert.match(table, /relaxed: '\[&_td\]:py-2 \[&_td\]:h-\[37px\]'/, 'preset relaxed = py-2 dan tinggi 37px');
  assert.match(table, /base: effectiveBodyTextClass,/, 'ukuran teks sel bisa diatur per halaman (prop eksplisit ?? fillTemplate ?? default 13px)');
});

test('roda mouse di atas tabel menggeser horizontal tanpa menyeret scrollbar', () => {
  const scrollArea = read('src/components/reui/data-grid/data-grid-scroll-area.tsx');
  assert.match(scrollArea, /addEventListener\("wheel", onWheel, \{ passive: false \}\)/, 'listener wheel non-passive');
  assert.match(scrollArea, /el\.scrollLeft \+= event\.deltaY/, 'deltaY diteruskan ke scrollLeft');
  assert.match(scrollArea, /if \(!event\.shiftKey && canScrollY\) return/, 'scroll vertikal normal tidak diambil alih');
});

test('wheel vertikal tetap jalan di mode scrollbar kustom (header beku)', () => {
  const scrollArea = read('src/components/reui/data-grid/data-grid-scroll-area.tsx');
  // Akar masalah: Radix memberi viewport overflow-y:hidden selama tidak ada
  // Scrollbar vertikalnya yang ter-mount; mode kustom memang tidak pernah
  // me-mount-nya, jadi wheel/touchpad mati dan hanya drag thumb yang jalan.
  // Viewport wajib di-override ke overflowY scroll persis saat mode kustom
  // aktif — style dari props disebar Radix terakhir sehingga menang.
  assert.match(
    scrollArea,
    /usesCustomVerticalScrollbar \? \{ overflowY: "scroll" \} : undefined/,
    'viewport mode kustom di-override overflowY scroll agar wheel vertikal native jalan'
  );
  // Handler wheel tidak boleh menelan deltaY vertikal saat bisa scroll Y:
  // satu-satunya preventDefault ada di jalur horizontal, setelah guard
  // canScrollY di atasnya.
  const onWheel = scrollArea.slice(scrollArea.indexOf('const onWheel'), scrollArea.indexOf('el.addEventListener("wheel"'));
  assert.match(onWheel, /if \(!event\.shiftKey && canScrollY\) return/, 'guard canScrollY sebelum jalur horizontal');
  assert.doesNotMatch(onWheel, /scrollTop/, 'handler tidak menulis scrollTop — vertikal diserahkan ke scroll native viewport');
  const guardIndex = onWheel.indexOf('canScrollY) return');
  const preventIndex = onWheel.indexOf('event.preventDefault()');
  assert.ok(guardIndex > -1 && preventIndex > guardIndex, 'preventDefault hanya tercapai setelah guard canScrollY');
});

test('tab Cutting di halaman Production Order sudah dihapus dari daftar tab', () => {
  const page = read('src/pages/ProductionMonitoring.tsx');
  const tabs = page.slice(page.indexOf('const tabs: PillTabItem<TabType>[]'), page.indexOf('const activeLogTab'));
  assert.doesNotMatch(tabs, /id: 'cutting'/, 'tab Cutting tidak lagi dirender');
  assert.doesNotMatch(tabs, /id: 'kancing'/, 'tab Kancing tidak lagi dirender');
  for (const kept of ["id: 'all'", "id: 'sewing'", "id: 'finishing'"]) {
    assert.match(tabs, new RegExp(kept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `tab ${kept} tetap ada`);
  }
});