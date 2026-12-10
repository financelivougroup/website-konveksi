// Isolated browser verification. No production URL, database, or Worker requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const scratch = await mkdtemp(path.join(tmpdir(), 'konveksi-qr-operator-'));
const browser = spawn(process.env.CHROME_PATH || 'chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
  '--remote-debugging-port=0', `--user-data-dir=${scratch}`, 'about:blank',
], { stdio: 'ignore' });
let browserError;
browser.on('error', (error) => { browserError = error; });
let server, offServer, socket;
async function until(fn, title) {
  for (let i = 0; i < 250; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out: ${title}`);
}
try {
  const createFixture = ready => createServer({
    configFile: false, envFile: false, cacheDir: path.join(scratch, ready ? 'vite-on' : 'vite-off'),
    optimizeDeps: { entries: ['scripts/qr-operator-browser-fixture.tsx'], include: ['jsqr'] },
    plugins: [react(), {
      name: 'operator-fixture', enforce: 'pre',
      load(id) {
        if (id === path.resolve('src/components/Auth/AuthGate.tsx')) return `
          import React from 'react';
          import { AuthProvider } from '@/contexts/AuthContext';
          export function AuthGate({children}) {
            const profile = {id:'00000000-0000-4000-8000-000000000003', username:'fixture', displayName:'TEST Operator', role:'owner', orangId:null};
            return React.createElement(AuthProvider, {value:{profile,signOut:async () => {window.fixtureSignedOut = true;}}}, children);
          }
        `;
        if (id === path.resolve('src/lib/supabase.ts')) return `
          import { createClient } from '@supabase/supabase-js';
          export const supabase = createClient('https://supabase.invalid', 'fixture-only', {auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}});
          supabase.auth.getSession = async () => ({data:{session:{user:{id:'00000000-0000-4000-8000-000000000003'},access_token:'fixture-operator-token'}},error:null});
        `;
      },
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.headers.accept?.includes('text/html') || !['/', '/qr-operator'].includes(req.url?.split('?')[0])) return next();
          res.setHeader('Content-Type', 'text/html');
          res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html lang="id"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/scripts/qr-operator-browser-fixture.tsx"></script></html>'));
        });
      },
    }],
    resolve: { alias: { '@': path.resolve('src') } }, server: { host: '127.0.0.1', port: ready ? Number(process.env.QR_FIXTURE_PORT || 5198) : 5218, strictPort: ready, hmr: false },
    define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://supabase.invalid"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"fixture-only"', 'import.meta.env.VITE_R2_SIGN_ENDPOINT': '"https://worker.invalid"', ...(ready ? { 'import.meta.env.VITE_QR_OPERATOR_READY': '"true"' } : {}) },
  });
  [offServer, server] = await Promise.all([createFixture(false), createFixture(true)]);
  await Promise.all([offServer.listen(), server.listen()]);
  const address = server.httpServer.address();
  const url = `http://127.0.0.1:${address.port}`;
  const offUrl = `http://127.0.0.1:${offServer.httpServer.address().port}`;
  const port = await until(async () => {
    if (browserError || browser.exitCode !== null) throw browserError || new Error(`Chrome exited: ${browser.exitCode}`);
    return (await readFile(path.join(scratch, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
  }, 'Chrome CDP');
  const tab = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
    .find(target => target.type === 'page' && target.url === 'about:blank'), 'Chrome page');
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const pending = new Map();
  let id = 0;
  const external = [];
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(Error(data.error.message)); else resolve(data.result);
    }
    if (data.method === 'Network.requestWillBeSent' && /^https?:/.test(data.params.request.url) && ![url, offUrl].some(origin => data.params.request.url.startsWith(`${origin}/`))) external.push(data.params.request.url);
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => {
    const response = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  };
  const text = () => js('document.body.innerText');
  const see = label => until(async () => (await text()).includes(label), label);
  async function button(label) {
    assert.equal(await js(`(() => {const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)}); if (!button || button.disabled) return false; button.click(); return true;})()`), true, label);
  }
  await cdp('Network.enable');
  await cdp('Network.setBlockedURLs', { urls: ['https://*', 'http://supabase.invalid/*', 'http://worker.invalid/*'] });
  const nav = label => js(`document.querySelector('button[aria-label=${JSON.stringify(label)}]')?.click()`);
  const desktop = () => cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await desktop();
  await cdp('Page.navigate', { url: `${offUrl}/` });
  await see('Production Order');
  await nav('Stasiun QR');
  await see('Pilih form');
  assert.equal(await js('location.pathname + location.search'), '/qr-operator');
  await see('Penyimpanan produksi belum tersedia.');
  const enterLabel = async (label) => {
    const form = 'section[aria-label="Stasiun QR"] form';
    await js(`(() => { const input = document.querySelector(${JSON.stringify(form)} + ' input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(label)}); input.dispatchEvent(new Event('input', { bubbles:true })); })()`);
    await js(`document.querySelector(${JSON.stringify(form)}).requestSubmit()`);
  };
  await button('SELESAI JAHIT');
  await enterLabel('G0005-007');
  await see('Isi QR produk tidak valid.');
  await js('fixture.denyCamera()');
  await button('Buka kamera scan');
  await see('Gunakan scanner Bluetooth');
  await js("fixture.allowCamera(); fixture.chooseCamera('product')");
  await button('Buka kamera scan');
  await see('QR produk terbaca');
  await enterLabel('KONVEKSI:QR:1:PRODUCT:00000000-0000-4000-8000-000000000001');
  await see('Isi QR penjahit tidak valid.');
  await enterLabel(await js('fixture.tailorLabel'));
  await see('Pasangan QR belum diverifikasi.');
  const disabled = label => js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})?.disabled`);
  assert.equal(await disabled('Simpan hasil QR'), true);
  assert.deepEqual((await js('fixture.snapshots()')).live, [false]);
  assert.doesNotMatch(await text(), /Mulai rekam|Berhasil disimpan|\+1 pcs/);
  for (const stage of ['KANCING', 'FINISHING']) {
    await button('Kembali ke pilih form');
    await button(stage);
    await see('Arahkan kamera ke QR produk');
  }
  assert.deepEqual((await js('fixture.backendCalls()')).filter(call => /qr[_-]/.test(call.path) || call.select === 'id,pic_penjahit,posisi,status'), []);
  await nav('Contact');
  await see('TEST Karyawan Periksa Label');
  await js(`[...document.querySelectorAll('td')].find(td => td.textContent.includes('TEST Karyawan Periksa Label')).closest('tr').click()`);
  await see('Penerbitan dan cetak label penjahit belum tersedia.');
  assert.equal(await disabled('Terbitkan QR penjahit'), true);
  assert.equal(await disabled('Simpan'), false);
  await button('Batal');
  await nav('Production Order');
  await see('Cutting');
  assert.equal(await js('location.pathname + location.search'), '/');
  await button('Cutting');
  await see('Antrian Cutting');
  await until(async () => (await text()).includes('Label produk per batch'), 'Cutting label trigger');
  await button('Label produk per batch');
  await see('Penerbitan dan cetak label produk belum tersedia.');
  assert.equal(await disabled('Terbitkan label produk'), true);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  for (const stage of ['Sewing', 'Kancing', 'Finishing']) {
    await button(stage);
    await see('Output QR belum tersedia di tabel ini.');
    await see('➕ Create');
    assert.doesNotMatch(await text(), /Contoh · Demo|G0005-007/);
  }
  const offCalls = await js('fixture.backendCalls()');
  assert.deepEqual(offCalls.filter(call => /qr[_-]/.test(call.path) || !['GET', 'HEAD'].includes(call.method) && ![
    '/rest/v1/rpc/order_entry_list', '/rest/v1/rpc/production_lifecycle_states',
  ].includes(call.path)), [], JSON.stringify(offCalls));
  console.log(JSON.stringify({ devBackendOff: 'passed', station: '/qr-operator', surfaces: ['Contact', 'Cutting', 'Sewing', 'Kancing', 'Finishing'], qrCalls: 0 }));
  await cdp('Page.navigate', { url: `${url}/?prototype=qr` });
  await see('Prototipe · Data contoh');
  assert.equal(await js(`!!document.querySelector('button[aria-label="Stasiun QR (Demo)"]')`), true);
  const navRect = await js(`(() => {const b = document.querySelector('button[aria-label="Stasiun QR"]'); b.scrollIntoView({block:'nearest'}); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...navRect });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...navRect });
  await until(() => js(`!!document.querySelector('section[aria-label="Stasiun QR"]')`), 'mounted operator station');
  await see('Pilih form');
  assert.equal(await js('location.pathname'), '/qr-operator');
  assert.deepEqual(await js(`[...document.querySelectorAll('section[aria-label="Stasiun QR"] button')].map(button => button.textContent.trim())`), ['SELESAI JAHIT', 'KANCING', 'FINISHING']);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.deepEqual(await js(`(() => {const section = document.querySelector('section[aria-label="Stasiun QR"]'); return [getComputedStyle(section).backgroundColor, document.documentElement.scrollWidth <= innerWidth];})()`), ['rgb(255, 255, 255)', true]);
  const fill = payload => js(`(() => {const input = document.querySelector('section[aria-label="Stasiun QR"] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(payload)}); input.dispatchEvent(new Event('input', { bubbles:true }));})()`);
  const submitLabel = async payload => {
    await fill(payload);
    await js(`document.querySelector('section[aria-label="Stasiun QR"] form').requestSubmit()`);
  };
  const scanPair = async () => {
    await submitLabel('KONVEKSI:QR:1:PRODUCT:00000000-0000-4000-8000-000000000001');
    await see('QR produk terbaca');
    await submitLabel(await js('fixture.tailorLabel'));
  };
  const choosePic = async (stage, pic) => {
    await button(stage.toUpperCase());
    await see(`Pilih karyawan ${stage} aktif`);
    await js(`document.querySelector('[role=combobox]').focus()`);
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    const options = await until(() => js(`(() => { const items = [...document.querySelectorAll('[role=listbox][data-state=open] [role=option]')]; return items.length && items.map(item => item.textContent.trim()); })()`), 'open PIC options');
    assert.deepEqual(options, stage === 'Kancing' ? ['TEST Finishing PIC', 'TEST Kancing PIC'] : ['TEST Finishing PIC']);
    const point = await js(`(() => {
      const option = [...document.querySelectorAll('[role=listbox][data-state=open] [role=option]')].find(item => item.textContent.trim() === ${JSON.stringify(pic)});
      const r = option.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    await until(() => js(`document.querySelector('[role=combobox]').textContent.trim() === ${JSON.stringify(pic)}`), 'PIC selected');
    await button('Lanjut ke scan produk');
  };
  const blockedPair = async () => {
    await scanPair();
    await see('Pasangan QR tidak diizinkan');
    assert.doesNotMatch(await text(), /Mulai rekam|\+1 pcs/);
    // Pair failure auto-reopens the tailor camera for an immediate retry,
    // with the failure alert rendered inside the scan block (above the
    // camera frame), not only at the bottom of the card.
    await see('Tutup kamera scan'); // pair failure auto-reopens the tailor camera
    const scanAlert = await js(`(() => {
      const alert = document.querySelector('section[aria-label="Stasiun QR"] [role="alert"]');
      const video = document.querySelector('section[aria-label="Stasiun QR"] video[aria-label="Pratinjau kamera scan"]');
      return alert && video ? {
        text: alert.textContent,
        nearCamera: alert.getBoundingClientRect().top < video.getBoundingClientRect().bottom,
      } : null;
    })()`);
    assert.ok(scanAlert?.text.includes('Pasangan QR tidak diizinkan'), JSON.stringify(scanAlert));
    assert.equal(scanAlert?.nearCamera, true);
    assert.equal((await js(`[...document.querySelectorAll('section[aria-label="Stasiun QR"] [role="alert"]')].length`)), 1);
    await button('Kembali ke pilih form');
  };
  await choosePic('Kancing', 'TEST Kancing PIC');
  await blockedPair();
  assert.equal((await js('fixture.snapshots()')).reservations.length, 0);
  await button('SELESAI JAHIT');
  await button('Buka kamera scan');
  await see('QR produk terbaca'); // teks instruksi scan sudah dihapus; chip/overline ini penanda langkah penjahit
  assert.deepEqual((await js('fixture.snapshots()')).live, [false]);
  await js(`fixture.chooseCamera('tailor')`);
  await button('Buka kamera scan');
  await see('Mulai rekam');
  assert.deepEqual((await js('fixture.snapshots()')).live, [false, false]);
  assert.deepEqual((await js('fixture.snapshots()')).pairs.map(row => row.p_station), ['kancing', 'sewing']);
  assert.doesNotMatch(await text(), /● REC/);
  await js(`fixture.chooseCamera('video')`);
  await button('Mulai rekam');
  await see('● REC');
  await until(() => js(`document.querySelector('video[aria-label="Pratinjau perekaman"]').readyState >= 2`), 'live recording preview');
  await delay(850);
  await button('Stop & simpan');
  await see('Unggahan belum terkonfirmasi');
  assert.equal(await js(`document.querySelector('video[controls]').src.startsWith('blob:')`), true);
  assert.doesNotMatch(await text(), /Kembali ke pilih form|Berhasil disimpan|\+1 pcs/);
  await until(() => js(`document.querySelector('video[controls]').readyState >= 2`), 'recording preview decodes');
  assert.equal((await js('fixture.snapshots()')).finalizations.length, 0);
  await button('Coba unggah lagi');
  await see('Memeriksa pencatatan produksi');
  await until(async () => (await js('fixture.snapshots()')).committed.length === 1, 'fixture commit before response');
  const preview = await js(`document.querySelector('video[controls]').src`);
  await desktop();
  await until(() => js(`!!document.querySelector('button[aria-label="Production Order"]')`), 'desktop sidebar');
  await nav('Production Order');
  await see('Selesaikan pencatatan QR');
  assert.equal(await js('location.pathname'), '/qr-operator');
  const history = await cdp('Page.getNavigationHistory');
  const prior = history.entries.slice(0, history.currentIndex).findLast(entry => entry.url === `${url}/?prototype=qr`);
  assert.ok(prior, 'prior demo history entry');
  await js(`window.fixtureBack = false; window.addEventListener('popstate', () => { window.fixtureBack = true; }, {once:true});`);
  await cdp('Page.navigateToHistoryEntry', { entryId: prior.id });
  await until(() => js('window.fixtureBack'), 'actual Back event');
  await until(() => js('location.pathname === "/qr-operator" && location.search === ""'), 'restored operator after Back');
  await js(`fixtureNavigate('/terima/TEST-ONLY')`);
  await until(() => js('location.pathname === "/qr-operator"'), 'restored operator after public route attempt');
  assert.equal(await js(`document.querySelector('video[controls]').src`), preview);
  assert.equal(await js(`(() => { const e = new Event('beforeunload', {cancelable: true}); window.dispatchEvent(e); return e.defaultPrevented; })()`), true);
  await js(`document.querySelector('button[aria-label="TEST Operator · Owner"]').focus()`);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await see('Log out');
  assert.equal(await js(`document.querySelector('[role=menuitem]').getAttribute('aria-disabled')`), 'true');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await js('fixture.releaseFinalize()');
  await see('Pencatatan produksi belum terkonfirmasi');
  assert.doesNotMatch(await text(), /Kembali ke pilih form|Berhasil disimpan|\+1 pcs/);
  await button('Periksa pencatatan lagi');
  await until(async () => (await js('fixture.snapshots()')).finalizations.length === 2, 'malformed final receipt delivered');
  await see('Pencatatan produksi belum terkonfirmasi');
  assert.doesNotMatch(await text(), /Kembali ke pilih form|Berhasil disimpan|\+1 pcs/);
  assert.equal(await js(`document.querySelector('video[controls]').src`), preview);
  await button('Periksa pencatatan lagi');
  await see('Berhasil disimpan · +1 pcs');
  const snapshot = await js('fixture.snapshots()');
  assert.deepEqual(snapshot.live, [false, false, false]);
  assert.deepEqual(snapshot.concurrentCameras, [0, 0, 0]);
  assert.equal(snapshot.reservations.length, 1);
  assert.equal(snapshot.urls.length, 2);
  assert.equal(snapshot.urls[0], snapshot.urls[1]);
  assert.equal(snapshot.retrySameBlob, true);
  assert.ok(snapshot.bytes > 0);
  assert.deepEqual(snapshot.finalizations, Array(3).fill({ p_reservation_id: snapshot.committed[0] }));
  assert.equal(snapshot.committed.length, 1);
  assert.equal(await js(`(() => { const e = new Event('beforeunload', {cancelable: true}); window.dispatchEvent(e); return e.defaultPrevented; })()`), false);
  await button('Kembali ke pilih form');
  await button('SELESAI JAHIT');
  await js('fixture.denyCamera()');
  await button('Buka kamera scan');
  await see('Gunakan scanner Bluetooth');
  await fill('G0005-007');
  await button('Periksa QR');
  await see('Isi QR produk tidak valid.');
  await blockedPair(); // This serial already has a Sewing event.
  await choosePic('Finishing', 'TEST Finishing PIC');
  await blockedPair(); // A Sewing event alone cannot authorize Finishing.
  assert.equal((await js('fixture.snapshots()')).reservations.length, 1);
  await js(`fixture.allowCamera(); fixture.chooseCamera('video')`);
  const capture = async (stage, pic) => {
    await choosePic(stage, pic);
    await scanPair();
    await see(`PIC ${stage} · ${pic}`);
    await button('Mulai rekam');
    await see('● REC');
    await delay(850);
    await button('Stop & simpan');
    await see('Berhasil disimpan · +1 pcs');
    await until(() => js(`document.querySelector('video[controls]').readyState >= 2`), `${stage} recording preview decodes`);
  };
  await capture('Kancing', 'TEST Kancing PIC');
  const withKancing = await js('fixture.snapshots()');
  assert.equal(withKancing.committed.length, 2);
  assert.equal(withKancing.reservations.at(-1).p_station, 'kancing');
  assert.equal(withKancing.reservations.at(-1).p_finishing_pic_id, 8);
  assert.deepEqual(withKancing.finalizations.at(-1), { p_reservation_id: withKancing.committed[1] });
  await button('Kembali ke pilih form');
  await choosePic('Kancing', 'TEST Kancing PIC');
  await blockedPair(); // Retrying the scan must not reserve a duplicate stage.
  await capture('Finishing', 'TEST Finishing PIC');
  const complete = await js('fixture.snapshots()');
  assert.deepEqual(complete.finalizations.at(-1), { p_reservation_id: complete.committed[2] });
  assert.deepEqual(complete.reservations.map(row => [row.p_station, row.p_finishing_pic_id]), [['sewing', null], ['kancing', 8], ['finishing', 7]]);
  assert.equal(complete.committed.length, 3);
  await nav('Production Order');
  await see('Sewing');
  assert.equal(await js('location.pathname'), '/');
  await button('Sewing');
  await see('➕ Create');
  await button('➕ Create');
  await see('Entry Jahitan Baru');
  assert.deepEqual(external, []);
  if (process.env.QR_FIXTURE_SCREENSHOT) {
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.QR_FIXTURE_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  console.log(JSON.stringify({ pass: true, mobileWidth: 390, devBackendOff: true, jsQr: 'two labels', hidForm: 'valid and invalid', ...complete, external }));
} finally {
  socket?.close();
  await Promise.all([server?.close(), offServer?.close()]);
  if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
    const ended = new Promise(resolve => browser.once('exit', resolve));
    browser.kill();
    await Promise.race([ended, delay(1500)]);
  }
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
