// Runs the actual App entry, router, UI and customer adapter with fixture transport only.
// With symlinked node_modules run node --preserve-symlinks scripts/check-qr-customer-browser.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const scratch = await mkdtemp(path.join(tmpdir(), 'konveksi-qr-customer-'));
const browser = spawn(process.env.CHROME_PATH || 'chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
  '--remote-debugging-port=0', `--user-data-dir=${scratch}`, 'about:blank',
], { stdio: 'ignore' });
const cache = await mkdtemp(path.resolve('qr-check-cache-'));
let browserError;
browser.on('error', error => { browserError = error; });
const servers = [];
let socket;
async function until(fn, label) {
  for (let i = 0; i < 250; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out: ${label}`);
}

try {
  await verify();
} finally {
  socket?.close();
  await Promise.all(servers.map(server => server.close()));
  if (browser.exitCode === null && browser.pid) {
    const exited = new Promise(resolve => browser.once('exit', resolve));
    browser.kill();
    await exited;
  }
  await rm(cache, { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
async function verify() {
  async function origin(ready) {
    const vite = await createServer({
      configFile: false, envFile: false, cacheDir: path.join(cache, ready ? 'vite-on' : 'vite-off'),
      optimizeDeps: { entries: ['scripts/qr-customer-browser-fixture.ts'] },
      plugins: [react(), {
        name: 'customer-fixture', enforce: 'pre',
        load(id) {
          if (id === path.resolve('src/lib/supabase.ts')) return `
            import { createClient } from '@supabase/supabase-js';
            window.qrFixture.dashboardLoaded = true;
            export const supabase = createClient('https://supabase.invalid', 'fixture-only', {auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
            supabase.rpc = async (name, {p_token} = {}) => {
              if (location.search === '?prototype=qr') {
                if (name === 'dashboard_access_me') return {error:null, data:{id:'11111111-1111-4111-8111-111111111111', role:'owner', rules:{}}};
                if (name === 'qr_customer_unpublished') return {error:null, data:[]};
              }
              if (name !== 'qr_public_scan_detail' || !['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333'].includes(p_token)) throw Error('Unexpected lookup');
              return {error:null, data:{workOrderId:'test',orderId:'test',variationId:p_token,serialNo:1,
                productName:'Gena Pants',kodeKonveksi:'TEST-PO',kodeClient:'TEST-PDFF',warna:'Smoked Espresso',size:'L',
                brand:location.search.includes('both') ? 'Livou' : 'Cassca',tailorId:2,tailorName:'Contoh',
                avatarKey:'ungu',joinDate:'2026-01-05',videos:{finishing:{state:'available'}}}};
            };
            supabase.auth.getSession = async () => ({data:{session:null},error:null});
          `;
          if (ready && id === path.resolve('src/components/Auth/AuthGate.tsx')) return `
            import React from 'react';
            import { AuthProvider } from '@/contexts/AuthContext';
            export function AuthGate({children}) {
              const profile = {id:'11111111-1111-4111-8111-111111111111', username:'fixture', displayName:'TEST Operator', role:'owner', orangId:null};
              return React.createElement(AuthProvider, {value:{profile,signOut:async () => {}}}, children);
            }
          `;
        },
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.headers.accept?.includes('text/html')) return next();
            assert.ok(!req.url.includes('#'));
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html lang="id"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/scripts/qr-customer-browser-fixture.ts"></script></html>'));
          });
        },
      }],
      resolve: { preserveSymlinks: true, alias: { '@': path.resolve('src') } }, server: { host: '127.0.0.1', port: 0, hmr: false },
      define: { 'import.meta.env.VITE_R2_SIGN_ENDPOINT': '"https://worker.invalid"', ...(ready ? { 'import.meta.env.VITE_QR_CUSTOMER_READY': '"true"' } : {}) },
    });
    servers.push(vite);
    await vite.listen(0);
    return `http://127.0.0.1:${vite.httpServer.address().port}`;
  }
  const [on, off] = await Promise.all([origin(true), origin(false)]);
  const port = await until(async () => {
    if (browserError || browser.exitCode !== null) throw browserError || new Error(`Chrome exited: ${browser.exitCode}`);
    return (await readFile(path.join(scratch, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
  }, 'Chrome CDP');
  const tab = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(target => target.type === 'page'), 'Chrome page');
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const pending = new Map();
  const external = [];
  const logged = [];
  let id = 0;
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(Error(data.error.message)); else resolve(data.result);
    }
    if (data.method === 'Network.requestWillBeSent' && /^https?:/.test(data.params.request.url) && ![on, off].some(origin => data.params.request.url.startsWith(`${origin}/`))) external.push(data.params.request.url);
    if (data.method === 'Runtime.consoleAPICalled') logged.push(...data.params.args.map(arg => String(arg.value ?? arg.description ?? '')));
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  async function js(expression, userGesture = false) {
    const response = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }
  const go = url => cdp('Page.navigate', { url });
  const text = () => js('document.body?.innerText || ""');
  const see = label => until(async () => (await text()).includes(label), label);
  const click = label => js(`(() => { const button = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(label)}); button.click(); })()`, true);
  const videos = () => js(`qrFixture.calls.filter(call => call.path === '/qr-customer/video')`);
  const product = '11111111-1111-4111-8111-111111111111';
  const tailor = '22222222-2222-4222-8222-222222222222';
  const missing = '33333333-3333-4333-8333-333333333333';
  const route = `${on}/qr-customer`;
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Network.setBlockedURLs', { urls: ['https://*'] });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  const captureScan = async file => {
    if (!file) return;
    const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 390, height: await js('document.documentElement.scrollHeight'), scale: 1 } });
    await writeFile(file, Buffer.from(shot.data, 'base64'));
  };
  const scan = `${on}/scan/${product}`;
  await go(`${scan}?both&no-consent`);
  await see('Video Finishing');
  await until(() => js(`document.querySelectorAll('.scan-play').length === 2 && [...document.querySelectorAll('video')].every(v => v.readyState >= 2)`), 'two decoded public previews');
  assert.match(await text(), /LIVOU[\s\S]+Bu Contoh[\s\S]+5 Januari 2026[\s\S]+Gena Pants[\s\S]+Ukuran L/);
  assert.doesNotMatch(await text(), /Video proses|TEST-PO|Simulasi|DO NOT SHOW/);
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('h3'), h => [h.textContent, getComputedStyle(h).fontSize, getComputedStyle(h).fontWeight, h.getBoundingClientRect().bottom < h.closest('section').querySelector('video').getBoundingClientRect().top])`),
    [['Video Jahit','18px','700',true],['Video Finishing','18px','700',true]]);
  assert.equal(await js(`document.images.length === 1 && document.images[0].width === 108 && !document.querySelector('footer') && document.documentElement.scrollWidth <= innerWidth`), true);
  const urls = await js(`Array.from(document.querySelectorAll('video'), v => v.paused && v.playsInline && v.readyState >= 2 && v.src.split('#')[0])`);
  assert.equal(urls.length, 2);
  urls.forEach(url => assert.match(url, /^blob:/));
  assert.deepEqual((await videos()).map(call => call.body.stage).sort(), ['finishing', 'sewing']);
  // The legacy clips have distinct frames: green for Sewing, brown for Finishing.
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('video'), v => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(v, 0, 0);
    const [r, g] = ctx.getImageData(10, 10, 1, 1).data;
    return g > r ? 'green' : 'brown';
  })`), ['green', 'brown']);
  await captureScan(process.env.QR_SCAN_SCREENSHOT);
  await js(`document.querySelector('summary').click(); document.querySelector('[aria-label="Putar Video Jahit"]').click()`, true);
  await see('TEST-PO');
  await until(() => js(`document.querySelector('video').currentTime > 0.05 && document.querySelector('video').controls`), 'inline scan playback');
  await js(`document.querySelector('[aria-label="Putar Video Finishing"]').click()`, true);
  await until(() => js(`document.querySelector('video[aria-label="Video Finishing"]').currentTime > 0.05`), 'legacy Finishing playback');
  await js('qrFixture.expire()');
  await until(() => js(`!document.querySelector('video') && qrFixture.revoked.length === 2`), 'scan previews expire');
  assert.deepEqual((await js('qrFixture.revoked')).sort(), urls.sort());
  await go(scan);
  await see('CASSCA');
  await until(() => js(`document.querySelector('.scan-play') && document.querySelector('video')?.readyState >= 2`), 'one decoded Sewing preview');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.scan-clips h3'), el => el.textContent)`), ['Video Jahit']);
  assert.doesNotMatch(await text(), /Video Finishing|Video belum tersedia/);
  assert.equal(await js(`document.querySelectorAll('video').length === 1 && document.documentElement.scrollWidth <= innerWidth`), true);
  await captureScan(process.env.QR_SCAN_SEWING_SCREENSHOT);
  await js(`document.querySelector('[aria-label="Putar Video Jahit"]').click()`, true);
  await until(() => js(`document.querySelector('video').currentTime > 0.05`), 'Sewing-only playback');
  assert.deepEqual((await videos()).map(call => call.body.stage), ['sewing']);
  await js(`window.dispatchEvent(new PageTransitionEvent('pagehide'))`);
  await until(() => js(`!document.querySelector('video') && qrFixture.revoked.length === 1`), 'pagehide releases scan blob');

  await go(`${on}/scan/${missing}`);
  await see('Video belum tersedia.');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.scan-clips h3'), el => el.textContent)`), ['Video Jahit']);
  assert.equal(await js(`document.querySelectorAll('video, .scan-play').length`), 0);
  assert.deepEqual(await videos(), []);
  console.log('Public scan passed: two videos, Sewing only, unpublished, expiry, playback and pagehide');
  if (process.argv.includes('--scan-only')) {
    assert.deepEqual(external, []);
    assert.ok(logged.every(message => !message.includes(product)));
    return;
  }

  await go(`${off}/qr-customer#p=${product}`);
  await see('Masuk');
  assert.equal(await js('qrFixture.dashboardLoaded'), true);
  assert.deepEqual(await js('qrFixture.calls'), []);
  for (const suffix of [`?p=${product}`, '#p=G0005-005']) {
    await go(`${route}${suffix}`);
    await see('Informasi tidak tersedia.');
    assert.deepEqual(await js('qrFixture.calls'), []);
    assert.equal(await js('Boolean(qrFixture.dashboardLoaded)'), false);
  }
  await go(`${route}#p=${missing}`);
  await see('Informasi tidak tersedia.');
  assert.doesNotMatch(await text(), /DO NOT SHOW/);

  await go(`${route}#t=${tailor}`);
  await see('QR penjahit tidak menunjuk ke satu produk.');
  const copy = await text();
  assert.match(copy, /Identitas penjahit\s+TEST Alias/);
  assert.doesNotMatch(copy, /DO NOT SHOW|TEST Garment|Video|Pilih produk/);
  assert.deepEqual((await js('qrFixture.calls')).at(-1)?.body, { tailorToken: tailor });
  assert.deepEqual(await videos(), []);

  await go(`${route}#p=${product}`);
  await see('TEST Garment');
  await see('Putar video selesai jahit');
  assert.match(await text(), /Dijahit oleh\s+TEST Alias[\s\S]+TEST Garment\s+Olive · Size M[\s\S]+Video selesai jahit/);
  assert.doesNotMatch(await text(), /Video finishing|Video tidak tersedia|DO NOT SHOW|Label dibuat|Simulasi|Masuk/);
  assert.equal(await js('Boolean(qrFixture.dashboardLoaded)'), false);
  assert.deepEqual(await videos(), []);
  assert.equal(await js(`document.querySelector('img[src^="data:image/"]') !== null`), true);
  assert.deepEqual(await js(`(() => {const main=document.querySelector('main');const button=main.querySelector('button'); return [getComputedStyle(main).backgroundColor, document.documentElement.classList.contains('dark'), document.documentElement.scrollWidth <= innerWidth, Math.round(button.clientWidth/button.clientHeight*100)];})()`), ['rgb(255, 255, 255)', true, true, 178]);
  if (process.env.QR_CUSTOMER_SCREENSHOT) {
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.QR_CUSTOMER_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await click('Putar video selesai jahit');
  const blob = await until(() => js(`document.querySelector('video')?.src`), 'media source');
  assert.match(blob, /^blob:/);
  await until(() => js(`document.querySelector('video')?.currentTime > 0`), 'browser plays fixture media');
  assert.deepEqual(await videos(), [{ path: '/qr-customer/video', body: { productToken: product, stage: 'sewing' }, method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }]);
  await js('qrFixture.expire()');
  await until(() => js(`!document.querySelector('video') && qrFixture.revoked.length === 1`), 'media removed and blob revoked at expiration');
  assert.deepEqual(await js('qrFixture.revoked'), [blob]);
  assert.equal((await videos()).length, 1);

  await go(`${route}?both&no-consent#p=${product}`);
  await see('Putar video finishing');
  assert.doesNotMatch(await text(), /TEST Alias|Dijahit oleh/);
  await click('Putar video finishing');
  await see('Video tidak tersedia.');
  assert.doesNotMatch(await text(), /DO NOT SHOW/);
  assert.equal(await js(`document.querySelector('video') === null`), true);
  await click('Putar video selesai jahit');
  const otherBlob = await until(() => js(`document.querySelector('video')?.src`), 'second media source');
  await js(`location.hash = ${JSON.stringify(`#t=${tailor}`)}`);
  await see('QR penjahit tidak menunjuk ke satu produk.');
  assert.deepEqual(await js('qrFixture.revoked'), [otherBlob]);

  await go(`${route}?hold#p=${product}`);
  await see('Putar video selesai jahit');
  await click('Putar video selesai jahit');
  await see('Memuat video…');
  await js('qrFixture.expire(); qrFixture.release()');
  await see('Video tidak tersedia.');
  assert.equal(await js(`document.querySelector('video') === null`), true);
  assert.equal(await js('qrFixture.revoked.length'), 0);

  await go(`${on}/?prototype=qr`);
  await see('Prototipe · Data contoh');
  assert.deepEqual(await js('qrFixture.calls'), []);
  assert.equal(await js('qrFixture.dashboardLoaded'), true);
  assert.deepEqual(external, []);
  assert.ok(logged.every(message => ![product, tailor, missing].some(token => message.includes(token))));
  console.log('QR customer browser fixture passed: default-off auth, fragment-only lookup, public projection, dark-host mobile layout, opt-in playback, expiry, navigation, and unchanged demo.');
}
