// Offline only: run from repo root with Playwright and Chromium available.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { build } = require('esbuild');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const fixture = `
  export const supabase = null;
  const payments = [], proofs = [];
  window.events = [];
  export const useAuth = () => ({ profile: { role: 'finance' } });
  export const PermanentDeleteDialog = () => { throw Error('Unexpected permanent deletion'); };
  export const fetchPaymentsByInvoiceId = () => ({ data: payments });
  export const fetchFilesByPaymentIds = () => ({ data: proofs });
  export function createPayment(row) {
    const data = { ...row, id: 'p' + (payments.length + 1) };
    payments.push(data);
    return { data };
  }
  export function uploadPaymentProof({ file, paymentId }) {
    events.push('upload:' + paymentId + ':' + file.name);
    return { fileName: file.name, filePath: file.name, fileUrl: URL.createObjectURL(file) };
  }
  export function createPaymentFileRecord(row) {
    const data = { ...row, id: 'f' + (proofs.length + 1) };
    proofs.push(data);
    return { data };
  }
  export function removePaymentFile(id) {
    events.push('remove:' + id);
    proofs.splice(proofs.findIndex(p => p.id === id), 1);
    return {};
  }
  export const updateInvoice = () => ({}), updatePayment = updateInvoice, updateWorkOrderInvoiceStatus = updateInvoice;
  export const removePayment = () => { throw Error('Unexpected rollback'); }, removePaymentProofObject = removePayment;
`;

async function main() {
  const { outputFiles } = await build({
    bundle: true, write: false, jsx: 'automatic', tsconfigRaw: {},
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { PaymentModal } from '@/components/Modals/PaymentModal';
      const root = createRoot(document.body.appendChild(document.createElement('div')));
      window.show = access => root.render(<PaymentModal open access={access}
        invoice={{ id: 'fixture', invoiceCode: 'TEST', totalAmount: 100 }}
        onError={message => { throw Error(message); }} onSuccess={() => {}}
        onClose={() => root.render(null)} onSaved={() => { events.push('saved'); root.render(null); }} />);
      show('full');
    ` },
    plugins: [{ name: 'offline', setup(api) {
      api.onResolve({ filter: /^@\/(services\/.*|contexts\/AuthContext|components\/Modals\/PermanentDeleteDialog)$/ },
        () => ({ path: 'mock', namespace: 'fixture' }));
      api.onResolve({ filter: /supabase$/ }, () => ({ path: 'mock', namespace: 'fixture' }));
      api.onResolve({ filter: /^@\// }, args => api.resolve(resolve('src', args.path.slice(2)), { kind: args.kind, resolveDir: process.cwd() }));
      api.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
    } }],
  });
  const css = await require('postcss')([require('tailwindcss')]).process(readFileSync('src/index.css'), { from: 'src/index.css' });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  try {
    for (const touch of [false, true]) {
      const page = await browser.newPage({ offline: true, hasTouch: touch, viewport: { width: touch ? 390 : 1280, height: 850 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addStyleTag({ content: css.css });
      await page.addScriptTag({ content: outputFiles[0].text });
      assert.deepEqual(errors, []);
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 600; canvas.height = 1200;
        return canvas.toDataURL().split(',')[1];
      });
      const file = { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
      const pdf = { name: 'nota.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
      const pick = page.locator('input[type=file]');
      const act = el => touch ? el.tap() : el.click();
      const button = name => page.getByRole('button', { name, exact: true });
      const confirm = name => act(page.getByRole('alertdialog').getByRole('button', { name }));
      const events = () => page.evaluate(() => window.events);
      const image = page.locator('li img');
      const remove = () => act(button('Hapus bukti foto.png'));
      await pick.setInputFiles([file, pdf]);
      await image.evaluate(i => i.decode());
      assert.equal(await image.evaluate(i => getComputedStyle(i).objectFit), 'contain');
      assert.equal(await pick.inputValue(), '');
      const blob = await image.getAttribute('src');
      await act(button('Perbesar bukti foto.png'));
      const full = page.locator('[role=dialog] > img');
      await full.evaluate(i => i.decode());
      assert.equal(await full.getAttribute('src'), blob);
      await act(page.locator('[role=dialog]').last().getByRole('button', { name: 'Tutup' }));
      await remove(); await confirm('Batal'); await remove(); await confirm('Hapus');
      await image.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(url => fetch(url).then(() => true, () => false), blob), false);
      await pick.setInputFiles(file);
      await image.evaluate(i => i.decode());
      await page.locator('[id^=amount-]').fill('50');
      if (touch) {
        await act(page.getByRole('radio', { name: 'Termin' }));
        await act(button('Tambah termin'));
        await pick.nth(1).setInputFiles({ ...file, name: 'dua.png' });
        await page.locator('[id^=amount-]').nth(1).fill('50');
      }
      assert.deepEqual(await events(), []);
      await act(button('Simpan'));
      await pick.first().waitFor({ state: 'detached' });
      assert.deepEqual(await events(), ['upload:p1:nota.pdf', 'upload:p1:foto.png', ...(touch ? ['upload:p2:dua.png'] : []), 'saved']);
      for (const access of ['view', 'edit', 'full']) {
        await page.evaluate(level => window.show(level), access);
        await image.first().evaluate(i => i.decode());
        await page.getByRole('link', { name: 'nota.pdf' }).waitFor();
        assert.equal(await pick.first().isDisabled(), access === 'view');
        if (access === 'full') break;
        assert.equal(await button('Hapus bukti foto.png').count(), 0);
        await act(button('Batal'));
        await pick.first().waitFor({ state: 'detached' });
      }
      await remove(); await confirm('Hapus');
      await act(button('Batalkan 1 penghapusan bukti'));
      await remove(); await confirm('Hapus');
      assert.equal((await events()).at(-1), 'saved');
      await pick.first().setInputFiles({ ...file, name: 'baru.png' });
      await act(button('Simpan'));
      await pick.first().waitFor({ state: 'detached' });
      assert.deepEqual((await events()).slice(-3), ['upload:p1:baru.png', 'remove:f2', 'saved']);
      assert.deepEqual(errors, []);
      console.log(touch ? 'Termin touch OK' : 'Cash desktop OK');
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
