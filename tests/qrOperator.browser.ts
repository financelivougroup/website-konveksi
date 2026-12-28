// Run with node tests/qrOperator.browser.ts (Playwright installed or PLAYWRIGHT_MODULE set).
import assert from 'node:assert/strict';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const bundle = await build({
  configFile: false, envFile: false, plugins: [react(), {
    name: 'station-test', enforce: 'pre',
    load(id) {
      if (id === path.resolve('src/App.tsx')) return 'export default function App() { throw Error("Unexpected dashboard"); }';
      if (id === path.resolve('src/lib/supabase.ts')) return `export const supabase = {
        auth: { getSession: async () => ({ data: { session: { user: { id: '00000000-0000-4000-8000-000000000003' }, access_token: 'fixture-operator-token' } } }) }
      };`;
    },
  }],
  build: { write: false, minify: false, rollupOptions: { input: 'scripts/qr-operator-browser-fixture.tsx', output: { inlineDynamicImports: true } } },
  resolve: { preserveSymlinks: true, alias: { '@': path.resolve('src') } },
  define: { 'import.meta.env.VITE_QR_OPERATOR_READY': '"true"', 'import.meta.env.VITE_SUPABASE_URL': '"https://supabase.invalid"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"fixture-only"', 'import.meta.env.VITE_R2_SIGN_ENDPOINT': '"https://worker.invalid"' },
});
try {
  const url = 'http://127.0.0.1:5273/?station-test';
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(45000);
  page.on('pageerror', console.error);
  page.on('response', (m: { status(): number; url(): string }) => { if (m.status() >= 400) console.log(m.url()); });
  const output = (Array.isArray(bundle) ? bundle[0] : bundle).output;
  const script = output.find(item => item.type === 'chunk')!.code;
  const style = output.find(item => item.fileName.endsWith('.css'))?.source;
  await page.route('**/*', (route: { request(): { url(): string }; fulfill(options: object): Promise<void>; abort(): Promise<void> }) => {
    const request = route.request().url();
    if (request.startsWith(url)) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${style}</style><div id="root"></div><script type="module" src="/fixture.js"></script>` });
    if (request === 'http://127.0.0.1:5273/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    return route.abort();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const see = (text: string) => page.getByText(text, { exact: false }).first().waitFor();
  const snapshot = () => page.evaluate('fixture.snapshots()');
  const present = (id: number) => page.evaluate(`fixture.present('00000000-0000-4000-8000-00000000000${id}')`);
  const scan = () => button('Buka kamera scan');
  const tailor = async () => { await see('QR produk terbaca'); await page.evaluate(`fixture.chooseCamera('tailor')`); await scan(); };
  const startFinishing = async () => {
    await button('FINISHING'); await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'TEST Finishing PIC' }).click();
    await button('Lanjut ke scan produk');
  };
  const record = async () => {
    await page.evaluate(`fixture.chooseCamera('video')`); await button('Mulai rekam');
    await page.getByLabel('Durasi rekaman').filter({ hasText: /^0:0[1-9]$/ }).waitFor();
    await button('Stop & simpan');
  };
  await page.goto(url + '=local'); page.setDefaultTimeout(12000);
  await button('SELESAI JAHIT'); await scan(); await tailor(); await see('Pasangan QR belum diverifikasi');
  assert.equal((await snapshot()).checks.length, 0);
  assert.equal((await snapshot()).pairs.length, 0);
  await page.goto(url);
  await startFinishing(); await scan(); await see('Selesai Jahit belum tercatat');
  await see('Tutup kamera scan'); await page.waitForTimeout(900);
  assert.equal((await snapshot()).checks.length, 1);
  await present(3); await see('QR produk tidak valid');
  await present(5); await see('Finishing sudah tercatat untuk pcs ini oleh TEST PIC pada 9 Desember 2026');
  assert.equal((await snapshot()).pairs.length, 0);
  await present(4); await page.waitForFunction('fixture.snapshots().checks.length === 4');
  assert.equal(await page.getByText('QR produk terbaca').count(), 0);
  await page.evaluate('fixture.releaseCheck()'); await tailor(); await see('Pasangan QR tidak diizinkan');
  assert.equal((await snapshot()).pairs[0].p_finishing_pic_id, 7);
  await button('Kembali ke pilih form'); await button('SELESAI JAHIT');
  await page.evaluate(`fixture.chooseCamera('product')`); await present(5); await scan(); await see('Selesai Jahit sudah tercatat');
  await present(1); await tailor(); await see('Mulai rekam');
  const result = await snapshot();
  assert.equal(result.checks.length, 6);
  assert.equal(result.pairs.length, 2);
  assert.ok(result.live.every((live: boolean) => !live));
  assert.ok(result.concurrentCameras.every((count: number) => count === 0));
  await button('Kembali ke pilih form'); await button('SELESAI JAHIT');
  await page.evaluate(`fixture.chooseCamera('product')`); await present(4); await scan();
  await page.waitForFunction('fixture.snapshots().checks.length === 7');
  await page.evaluate('window.restart()'); await see('Pilih form');
  await page.evaluate('fixture.releaseCheck()'); await page.waitForTimeout(450);
  await see('Pilih form');
  assert.equal((await snapshot()).live.some(Boolean), false);

  // Save Sewing first, recovering from the fixture's dropped upload/finalize and malformed receipt.
  await button('SELESAI JAHIT'); await present(1); await scan(); await tailor(); await record();
  await button('Coba unggah lagi');
  await page.waitForFunction('fixture.snapshots().committed.length === 1');
  await page.evaluate('fixture.releaseFinalize()');
  await button('Periksa pencatatan lagi');
  await page.waitForFunction('fixture.snapshots().finalizations.length === 2');
  await button('Periksa pencatatan lagi'); await see('Pcs #7 tersimpan');
  await see('Video bukti tersimpan untuk stasiun ini.');
  const sewn = await snapshot();
  assert.equal(sewn.recorders, 1);
  assert.equal(sewn.reservations.length, 1);
  assert.equal(sewn.retrySameBlob, true);
  assert.equal(sewn.urls.length, 2);
  assert.equal(sewn.finalizations.length, 3);
  await button('Kembali ke pilih form');

  // Only the two scan streams open. Saving, including after a lost response, never opens a camera.
  await startFinishing(); await page.evaluate(`fixture.chooseCamera('product')`); await scan(); await tailor();
  const station = page.getByRole('region', { name: 'Stasiun QR' });
  const save = station.getByRole('button', { name: 'Simpan Finishing', exact: true });
  await see('Pasangan QR terverifikasi');
  assert.doesNotMatch(await station.innerText(), /Siap merekam|Mulai rekam/);
  await save.waitFor();
  assert.match(await station.innerText(), /Luna \| Biru M[\s\S]+Pak Contoh[\s\S]+PIC Finishing · TEST Finishing PIC/);
  assert.equal(await station.locator('video').count(), 0);
  const ready = await snapshot();
  assert.equal(ready.live.length, sewn.live.length + 2);
  assert.ok(ready.live.every((live: boolean) => !live));
  if (process.env.QR_FINISH_READY_SCREENSHOT) await page.screenshot({ path: process.env.QR_FINISH_READY_SCREENSHOT });
  await save.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await page.waitForFunction('fixture.snapshots().finishes.length === 1');
  assert.ok(await station.getByRole('button', { name: 'Menyimpan…' }).isDisabled());
  assert.equal((await snapshot()).committed.length, 2);
  await page.evaluate('fixture.releaseFinish()');
  await see('Finishing belum terkonfirmasi. Tekan Simpan Finishing lagi.');
  assert.equal(await save.isEnabled(), true);
  await save.click(); await see('Pcs #7 tersimpan');
  const saved = await snapshot();
  assert.deepEqual(saved.finishes, Array(2).fill({ p_product_token: '00000000-0000-4000-8000-000000000001',
    p_tailor_token: '00000000-0000-4000-8000-000000000002', p_finishing_pic_id: 7 }));
  assert.deepEqual(saved.committed, [...sewn.committed, 'QR-FINISHING-00000000-0000-4000-8000-000000000001']);
  assert.deepEqual(saved.live, ready.live);
  assert.equal(saved.recorders, sewn.recorders);
  assert.deepEqual(saved.reservations, sewn.reservations);
  assert.deepEqual(saved.urls, sewn.urls);
  assert.deepEqual(saved.finalizations, sewn.finalizations);
  assert.doesNotMatch(await station.innerText(), /Video bukti|merekam/);
  if (process.env.QR_FINISH_SAVED_SCREENSHOT) await page.screenshot({ path: process.env.QR_FINISH_SAVED_SCREENSHOT });
  assert.deepEqual(await station.getByRole('button').allTextContents(), ['Scan produk berikutnya', 'Kembali ke pilih form']);
  assert.doesNotMatch(await station.innerText(), /Terbitkan|Menerbitkan|Sudah terbit/);
  assert.equal(await page.evaluate('fixture.backendCalls().some(call => call.path.endsWith("/qr_customer_publish"))'), false);
  await button('Scan produk berikutnya'); await see('Produk · belum discan'); await see('Penjahit · belum discan');
  await page.evaluate(`fixture.chooseCamera('product')`); await present(5); await scan();
  await see('Finishing sudah tercatat untuk pcs ini');
  await present(6); await tailor(); await save.waitFor();
  await see('PIC Finishing · TEST Finishing PIC');
  const nextPair = (await snapshot()).pairs.at(-1);
  assert.equal(nextPair.p_product_token, '00000000-0000-4000-8000-000000000006');
  assert.equal(nextPair.p_finishing_pic_id, 7);
  await button('Kembali ke pilih form'); await see('Pilih form');
  console.log('PASS: stale response, scanOnly, both stages, duplicate/WIB, prerequisite, retry, PIC, camera cleanup, Finishing retry without video or publish, next scan with the same PIC');
} finally {
  await browser.close();
}
