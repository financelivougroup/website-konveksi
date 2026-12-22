/**
 * Render headless sidebar rail-only untuk verifikasi visual.
 *
 * Fixture hanya memuat sidebar asli (`AppSidebar` + `SidebarProvider`), lalu
 * mengukur di Chrome headless:
 *
 * - lebar sidebar == lebar rail == 64px dan tidak ada panel menetap;
 * - hover ikon Master Data memunculkan popover melayang (position fixed/absolute,
 *   bukan anak rail) berisi item modul itu, dengan item 34px / teks 13px;
 * - Escape menutup, klik item memanggil onSwitchView lalu menutup, dan pointer
 *   keluar menutup setelah ~150ms.
 *
 * Dua screenshot ditulis: rail normal dan rail + popover Master Data.
 * Tidak menyentuh DB/cloud: AuthContext diganti fixture, semua request jaringan
 * diblokir lewat CDP.
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const scratchDir = '/home/ubuntu/.hermes/profiles/zippy/cache/scratch';
const outDir = path.resolve('.scratch/sidebar-fixture');
mkdirSync(outDir, { recursive: true });
const railShot = path.resolve(process.env.SIDEBAR_RAIL_SCREENSHOT || path.join(scratchDir, 'sidebar-rail.png'));
const popoverShot = path.resolve(process.env.SIDEBAR_POPOVER_SCREENSHOT || path.join(scratchDir, 'sidebar-popover.png'));
mkdirSync(path.dirname(railShot), { recursive: true });
mkdirSync(path.dirname(popoverShot), { recursive: true });

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/Layout/AppSidebar';

function Shell() {
  const [view, setView] = React.useState('master-product');
  return (
    <SidebarProvider className="h-dvh min-h-0 overflow-hidden">
      <AppSidebar
        currentView={view}
        onSwitchView={setView}
        qrOperatorEnabled
        subtitle="Production Order"
      />
      <SidebarInset className="min-h-0 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-6">
          <h1 className="text-[17px] font-semibold">Sidebar rail-only</h1>
          <p className="text-sm text-muted-foreground">Hover ikon modul untuk membuka popover.</p>
          <p className="text-sm text-muted-foreground">View aktif: <span data-fixture-view>{view}</span></p>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

createRoot(document.getElementById('root')).render(<Shell />);
`;

await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: entry },
  outfile: path.join(outDir, 'app.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  alias: { '@': path.resolve('src') },
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'sidebar-fixture-boundaries',
      setup(b) {
        // AuthContext nyata memanggil Supabase; fixture hanya butuh profil.
        b.onResolve({ filter: /^@\/contexts\/AuthContext$/ }, () => ({ path: 'auth', namespace: 'sidebar-fixture' }));
        b.onLoad({ filter: /.*/, namespace: 'sidebar-fixture' }, () => ({
          contents:
            "export const useAuth=()=>({profile:{id:'fixture',role:'owner',username:'fixture',displayName:'Layout Fixture',orangId:null},signOut:async()=>{}});",
        }));
      },
    },
  ],
});

const css = await postcss([tailwindcss(), autoprefixer()]).process(readFileSync('src/index.css', 'utf8'), {
  from: path.resolve('src/index.css'),
});
writeFileSync(path.join(outDir, 'style.css'), css.css);
writeFileSync(
  path.join(outDir, 'index.html'),
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sidebar fixture</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
);

const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const name = pathname === '/app.js' ? 'app.js' : pathname === '/style.css' ? 'style.css' : 'index.html';
  res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(readFileSync(path.join(outDir, name)));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
console.log(`Sidebar fixture: ${origin}`);

const chromeCandidates = [
  process.env.CHROME_PATH,
  `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) throw new Error(`Chrome tidak ditemukan. Set CHROME_PATH. Dicoba: ${chromeCandidates.join(', ')}`);

const profile = mkdtempSync(path.join(tmpdir(), 'konveksi-sidebar-'));
const debugServer = createServer();
await new Promise((resolve) => debugServer.listen(0, '127.0.0.1', resolve));
const debugPort = debugServer.address().port;
await new Promise((resolve) => debugServer.close(resolve));

const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--hide-scrollbars',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function waitFor(url, attempts = 120) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (response.ok) return response;
    } catch {
      /* belum siap */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timeout menunggu ${url}`);
}

let ws;
try {
  await waitFor(`http://127.0.0.1:${debugPort}/json/version`);
  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
  const tab = tabs.find((t) => t.type === 'page');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let sequence = 0;
  const pending = new Map();
  const runtimeErrors = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails.text);
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const sleep = (ms) => evaluate(`new Promise(r=>setTimeout(r,${ms}))`);

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*', 'http://*:54321/*', 'http://localhost:*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: origin });
  await evaluate(`(async()=>{for(let i=0;i<200;i++){if(document.querySelector('[data-module-rail]')){await new Promise(r=>setTimeout(r,300));return true;}await new Promise(r=>setTimeout(r,25));}throw new Error('Sidebar fixture tidak mount')})()`);

  const motion = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  };
  const center = (selector) =>
    evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n)return null;const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,width:r.width,height:r.height,top:r.top,bottom:r.bottom,left:r.left,right:r.right};})()`);
  const screenshot = async (file) => {
    const shot = await send('Page.captureScreenshot', { captureBeyondViewport: false });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
  };
  const popoverState = () =>
    evaluate(`(()=>{
      const pop=document.querySelector('[data-module-popover]');
      if(!pop) return null;
      const rail=document.querySelector('[data-module-rail]');
      const rect=pop.getBoundingClientRect();
      const railRect=rail.getBoundingClientRect();
      const items=[...pop.querySelectorAll('[data-nav-item]')];
      return {
        module:pop.dataset.modulePopover,
        position:getComputedStyle(pop.parentElement).position,
        width:rect.width,
        left:rect.left,
        railRight:railRect.right,
        insideRail:!!pop.closest('[data-module-rail]'),
        parent:pop.parentElement?.hasAttribute('data-radix-popper-content-wrapper')?'popper':'other',
        title:pop.querySelector('[data-module-menu-title]')?.textContent,
        count:pop.querySelector('[data-module-count]')?.textContent,
        items:items.map(n=>n.textContent.trim()),
        itemHeight:items[0]?items[0].getBoundingClientRect().height:0,
        itemFontSize:items[0]?getComputedStyle(items[0]).fontSize:null,
        active:items.filter(n=>n.dataset.active==='true').map(n=>n.dataset.navItem),
      };
    })()`);

  // 1. Keadaan normal: pointer jauh dari rail, tidak ada popover.
  await motion(900, 500);
  await sleep(250);
  const normal = await evaluate(`(()=>{
    const rail=document.querySelector('[data-module-rail]');
    const sidebar=document.querySelector('[data-sidebar="sidebar"]');
    return {
      railWidth:rail.getBoundingClientRect().width,
      sidebarWidth:sidebar.getBoundingClientRect().width,
      panelShells:document.querySelectorAll('[data-module-panel-shell]').length,
      permanentPanels:document.querySelectorAll('[data-module-panel]').length,
      mobilePanels:document.querySelectorAll('[data-mobile-module-panel]').length,
      popovers:document.querySelectorAll('[data-module-popover]').length,
      modules:document.querySelectorAll('[data-module]').length,
      bodyOverflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth,
      contentLeft:document.querySelector('main')?.getBoundingClientRect().left ?? null,
      contentWidth:document.querySelector('main')?.getBoundingClientRect().width ?? null,
    };
  })()`);
  await screenshot(railShot);

  // 2. Hover ikon Master Data: popover melayang terbuka.
  const master = await center('[data-module="master-data"]');
  assert.ok(master, 'ikon Master Data harus ada');
  await motion(master.x, master.y);
  await sleep(350);
  let popover = await popoverState();
  if (!popover) {
    // Fallback untuk lingkungan yang tidak menerjemahkan mouseMoved menjadi
    // pointerenter: kirim pointerover/pointerenter langsung ke tombol.
    await evaluate(`(()=>{const b=document.querySelector('[data-module="master-data"]');b.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));b.dispatchEvent(new PointerEvent('pointerenter',{bubbles:true}));return true})()`);
    await sleep(350);
    popover = await popoverState();
  }
  assert.ok(popover, 'hover ikon Master Data harus membuka popover');
  await screenshot(popoverShot);

  // Pointer pindah ke dalam popover: tetap terbuka.
  const firstItem = await center('[data-module-popover] [data-nav-item="contact"]');
  await motion(firstItem.x, firstItem.y);
  await sleep(300);
  const stillOpen = await popoverState();
  assert.ok(stillOpen, 'popover harus tetap terbuka saat pointer masuk ke isinya');

  // 3. Klik item: view berganti lalu popover menutup.
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: firstItem.x, y: firstItem.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: firstItem.x, y: firstItem.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
  const afterClick = await evaluate(`(()=>({view:document.querySelector('[data-fixture-view]').textContent,popovers:document.querySelectorAll('[data-module-popover]').length}))()`);

  // 4. Escape menutup popover.
  const masterAgain = await center('[data-module="master-data"]');
  await motion(masterAgain.x, masterAgain.y);
  await sleep(250);
  const beforeEscape = await popoverState();
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(250);
  const afterEscape = await evaluate(`(()=>document.querySelectorAll('[data-module-popover]').length)()`);

  // 5. Pointer keluar dari ikon & popover: tutup setelah ~150ms.
  // Escape tadi meninggalkan pointer di atas ikon, jadi keluar dulu supaya
  // pointerenter berikutnya benar-benar memicu popover baru.
  await motion(900, 500);
  await sleep(250);
  await motion(masterAgain.x, masterAgain.y);
  await sleep(300);
  const reopened = await popoverState();
  assert.ok(reopened, 'hover ulang harus membuka popover lagi');
  await motion(900, 500);
  // Tepat setelah keluar popover masih terbuka (jeda tutup 150ms).
  const midLeave = await evaluate(`(()=>document.querySelectorAll('[data-module-popover]').length)()`);
  await sleep(400);
  const afterLeave = await evaluate(`(()=>document.querySelectorAll('[data-module-popover]').length)()`);

  // 6. Keyboard: fokus ikon membuka popover, ArrowDown ke item pertama.
  await evaluate(`(()=>{document.querySelector('[data-module="keuangan"]').focus();return true})()`);
  await sleep(300);
  const keyboardOpen = await popoverState();
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await sleep(300);
  const keyboardFocus = await evaluate(`(()=>{const a=document.activeElement;return {item:a?.dataset?.navItem||null,insidePopover:!!a?.closest('[data-module-popover]')}})()`);

  const report = {
    origin,
    screenshots: { rail: railShot, popover: popoverShot },
    normal,
    hover: { module: 'master-data', popover },
    afterClick,
    escape: { before: Boolean(beforeEscape), after: afterEscape },
    leave: { immediately: midLeave, after400ms: afterLeave },
    keyboard: { opened: Boolean(keyboardOpen), module: keyboardOpen?.module ?? null, focus: keyboardFocus },
    runtimeErrors,
  };

  assert.equal(normal.modules, 6, 'rail harus berisi 6 modul');
  assert.equal(normal.railWidth, 64, 'rail harus 64px');
  assert.equal(normal.sidebarWidth, 64, 'sidebar harus 64px (rail saja)');
  assert.equal(normal.panelShells, 0, 'panel shell tidak boleh dirender');
  assert.equal(normal.permanentPanels, 0, 'tidak boleh ada panel menetap');
  assert.equal(normal.mobilePanels, 0, 'panel mobile tidak muncul di desktop');
  assert.equal(normal.popovers, 0, 'tidak ada popover sebelum hover');
  assert.equal(normal.bodyOverflowX, 0, 'tidak boleh ada overflow horizontal');
  assert.equal(normal.contentLeft, 64, 'konten utama mulai tepat di kanan rail');
  assert.equal(normal.contentWidth, 1280 - 64, 'konten utama memakai seluruh lebar tersisa');

  assert.equal(popover.module, 'master-data');
  assert.ok(
    ['fixed', 'absolute'].includes(popover.position),
    `popover harus melayang di wrapper fixed/absolute, position=${popover.position}`,
  );
  assert.equal(popover.insideRail, false, 'popover tidak boleh berada di dalam rail');
  assert.ok(popover.left >= popover.railRight, 'popover harus di samping kanan rail');
  assert.equal(popover.width, 248, 'lebar popover 248px');
  assert.equal(popover.title, 'Master Data');
  assert.equal(popover.count, '6 item');
  assert.deepEqual(popover.items, [
    'Register Product',
    'Data Pancake',
    'Register Material',
    'Register Harga',
    'Kategori Biaya',
    'Contact',
  ]);
  assert.equal(popover.itemHeight, 34, 'item popover harus 34px');
  assert.equal(popover.itemFontSize, '13px', 'teks item popover harus 13px');
  assert.deepEqual(popover.active, ['master-product']);

  assert.equal(afterClick.view, 'contact', 'klik item harus memanggil onSwitchView');
  assert.equal(afterClick.popovers, 0, 'klik item harus menutup popover');
  assert.ok(beforeEscape, 'popover harus terbuka sebelum Escape');
  assert.equal(afterEscape, 0, 'Escape harus menutup popover');
  assert.equal(midLeave, 1, 'popover belum menutup tepat setelah pointer keluar');
  assert.equal(afterLeave, 0, 'popover harus menutup setelah pointer keluar');
  assert.ok(keyboardOpen, 'fokus ikon harus membuka popover');
  assert.equal(keyboardOpen.module, 'keuangan');
  assert.deepEqual(keyboardFocus, { item: 'invoicing', insidePopover: true }, 'ArrowDown harus memindah fokus ke item pertama');
  assert.deepEqual(runtimeErrors, [], 'tidak boleh ada runtime error');

  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  server.close();
}
