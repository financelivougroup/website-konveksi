// Fixture lokal saja: semua permintaan backend dicegat, termasuk tulis.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:5184';
const screens = { 'kas-kecil': 'Kas Kecil', 'mutasi-bank': 'Import Mutasi Bank', rekonsiliasi: 'Rekonsiliasi' };
async function open(width, height, mobile) {
  const b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const p = await b.newPage({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    serviceWorkers: 'block',
  });
  p.setDefaultTimeout(30000);
  await p.clock.setFixedTime('2026-12-28T03:00:00Z');
  const errs = [];
  p.on('requestfailed', (req) => {
    const url = new URL(req.url());
    if (url.origin === BASE) errs.push([url.pathname, req.failure()?.errorText].join(' '));
  });
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  // Peringatan React: elemen bersarang salah, key hilang, atau input berganti kendali.
  p.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(msg.text()))
      errs.push('PAGEERR ' + msg.text().slice(0, 300));
  });
  return { p, b, errs };
}
async function nav(p, id, mobile) {
  if (mobile) {
    await p.locator('[data-mobile-page-title], [data-mobile-title-fallback] button').first().click();
    await p.locator('[data-mobile="true"] nav[aria-label="Modul"] button[aria-label="Keuangan"]').first().click();
    await p.locator('[data-mobile-module-panel]').getByText(screens[id], { exact: true }).click();
  } else {
    await p.locator('nav[aria-label="Modul"] button[aria-label="Keuangan"]').first().hover();
    await p.getByText(screens[id], { exact: true }).last().click();
    await p.mouse.move(1200, 5);
  }
  await p.keyboard.press('Escape');
  await p.locator('[data-page-header] h1').getByText(screens[id], { exact: true }).first().waitFor();
}
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = uuid(1),
  at = '2026-12-10T08:00:00Z',
  BIG = 1_250_000_000;
const balance = {
  id,
  accountId: 'deposit-cash',
  period: '2026-11',
  endingBalance: BIG,
  revision: 2,
  recordedBy: 'Fixture',
  recordedAt: at,
  hasProof: true,
  note: 'Catatan contoh yang panjang supaya terpotong di kolomnya',
};
// Saldo pertama lima tahun lalu: 61 bulan, dua halaman.
const balances = [balance, { ...balance, id: uuid(2), period: '2021-12', endingBalance: 50000, note: '' }];
const topup = {
  id,
  requestNo: 'KK-2026-0001',
  accountId: balance.accountId,
  period: '2026-12',
  amount: 10000,
  note: 'Fixture',
  status: 'PAID',
  revision: 3,
  balanceId: id,
  submittedById: id,
  submittedBy: 'Fixture',
  submittedAt: at,
  reviewedBy: 'Owner',
  reviewedAt: at,
  paidBy: 'Owner',
  paidAt: at,
  hasPaymentProof: true,
  receivedBy: null,
  receivedAt: null,
  hasReceiptProof: false,
  validatedBy: null,
  validatedAt: null,
  rejectedBy: null,
  rejectedAt: null,
  rejectionReason: null,
  commentCount: 0,
};
const topups = Array.from({ length: 60 }, (_, i) => ({
  ...topup,
  id: uuid(i + 1),
  requestNo: `KK-2026-${String(i + 1).padStart(4, '0')}`,
  amount: i ? 10000 * i : BIG,
  status: ['PAID', 'SUBMITTED', 'APPROVED', 'RECEIVED', 'VALIDATED', 'REJECTED'][i % 6],
  submittedAt: new Date(Date.parse(at) - i * 3600_000).toISOString(),
}));
const mutation = {
  id,
  bank: 'BCA',
  accountNo: '0001234567890',
  date: '2026-12-10',
  pending: false,
  description: 'CONTOH',
  branch: null,
  amount: BIG,
  direction: 'DEBIT',
  balance: BIG,
  sourceFile: 'test.csv',
  importedBy: 'Fixture',
  importedAt: at,
  status: 'UNMATCHED',
  ignoredBy: null,
  ignoredAt: null,
  matches: [],
};
const match = {
  id: uuid(900),
  kind: 'TOPUP',
  refId: id,
  date: '2026-12-09',
  title: 'Deposit Cash',
  subtitle: 'KK-2026-0001 · 2026-12',
  amount: 10000,
  matchedBy: 'Fixture',
  matchedAt: at,
};
const long =
  'TRSF E-BANKING DB CONTOH KETERANGAN PANJANG 0912/FTSCY/WS95031 KAIN KATUN COMBED TOKO CONTOH SEJAHTERA ABADI';
const mutations = Array.from({ length: 120 }, (_, i) => ({
  ...mutation,
  id: uuid(i + 1),
  date: i < 3 ? mutation.date : '2026-12-01',
  ...(i === 1 && { description: 'PAS', amount: 10000, status: 'RECONCILED', matches: [match] }),
  ...(i === 2 && { description: 'BERSELISIH', amount: 12500, status: 'RECONCILED', matches: [match] }),
  ...(i > 2 && { description: `${long} ${i}`, amount: 1000 * i, direction: i % 2 ? 'CREDIT' : 'DEBIT' }),
}));
const candidate = {
  kind: 'EXPENSE',
  refId: '42',
  direction: 'DEBIT',
  date: mutation.date,
  title: 'TEST EXPENSE',
  subtitle: 'Fixture',
  amount: BIG,
};
const candidates = [
  candidate,
  {
    ...candidate,
    kind: 'TOPUP',
    refId: uuid(7),
    title: 'Deposit Cash',
    subtitle: 'KK-2026-0007 · 2026-12',
    amount: 60000,
  },
  ...Array.from({ length: 60 }, (_, i) => ({
    ...candidate,
    refId: String(100 + i),
    title: `KAIN CONTOH ${i}`,
    amount: 9000 + i,
  })),
];
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const csv = (rows) => ({
  name: 'test.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(['Tanggal,Keterangan,Cabang,Jumlah,,Saldo', ...rows].join('\n')),
});
async function check(mobile, level) {
  const { p, b, errs } = await open(mobile ? 390 : 1440, mobile ? 844 : 900, mobile);
  const writes = [];
  const lists = [];
  const profile = { id, role: 'finance', username: 'fixture', displayName: 'Fixture', employeeId: null };
  try {
    await p.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.pathname === '/src/components/Auth/AuthGate.tsx')
        return route.fulfill({
          contentType: 'application/javascript',
          body: `import React from '/node_modules/.vite/deps/react.js';import {AuthProvider} from '/src/contexts/AuthContext.tsx';export function AuthGate({children}){return React.createElement(AuthProvider,{value:{profile:${JSON.stringify(profile)},signOut:async()=>{}}},children)}`,
        });
      if (req.method() === 'GET' && /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.continue();
      if (url.origin === BASE && req.method() === 'GET' && !/^\/(rest|auth|storage)\//.test(url.pathname))
        return route.continue();
      const rpc = url.pathname.split('/rpc/')[1];
      if (!rpc) return route.abort();
      if (rpc === 'bank_mutation_list') lists.push(req.postDataJSON().p_input);
      const json = {
        dashboard_access_me: { ...profile, rules: { 'kas-kecil': level, 'mutasi-bank': level, rekonsiliasi: level } },
        cash_overview: {
          accounts: [
            { id: 'deposit-cash', name: 'Deposit Cash', flow: 'DEPOSIT CASH' },
            { id: 'saldo-shopee', name: 'ShopeePay', flow: 'SALDO SHOPEE' },
          ],
          balances,
          topups,
          spend: [{ accountId: 'deposit-cash', period: '2026-12', total: BIG, count: 12 }],
        },
        cash_file: 'data:image/png;base64,' + png.toString('base64'),
        cash_topup_comments: [{ id, body: 'Komentar contoh', author: 'Owner', createdAt: at }],
        cash_movements: [
          {
            id: 1,
            date: '2026-12-02',
            item: 'BENANG',
            goods: 'Benang contoh',
            vendor: 'Toko Contoh',
            note: '',
            amount: BIG,
          },
        ],
        bank_mutation_list: { items: mutations, truncated: false },
        bank_reconcile_candidates: {
          items: candidates,
          pending: [
            {
              refId: id,
              requestNo: 'EXP-2026-0001',
              stage: 'REVIEW',
              date: at.slice(0, 10),
              title: 'KAIN',
              subtitle: 'Toko',
              amount: BIG,
            },
          ],
        },
      }[rpc];
      if (/^(cash_|bank_)/.test(rpc) && json === undefined) {
        writes.push([rpc, req.postDataJSON()]);
        return route.fulfill({ status: 400, json: { message: 'STALE_STATE' } });
      }
      return route.fulfill({ json: json ?? [] });
    });
    p.on('pageerror', (e) => console.error(e.message));
    await p.goto(BASE + '/kas-kecil', { waitUntil: 'domcontentloaded' });
    await p.getByRole('tab', { name: 'Saldo bulanan' }).waitFor();
    const button = (name, scope = p) => scope.getByRole('button', { name, exact: true });
    const text = (name, scope = p) => scope.getByText(name, { exact: true });
    const dialog = p.locator('[role=dialog][data-state=open]').last();
    const writable = level === 'edit';
    const shot = async (name) => {
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        'Halaman meluber: ' + name,
      );
      if (!process.env.FINANCE_SCREEN_DIR) return;
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(250);
      await p.screenshot({
        path: `${process.env.FINANCE_SCREEN_DIR}/${name}-${level}-${mobile ? 'hp' : 'desktop'}.png`,
      });
    };
    // Tampilan memakai kontrol bersama dan kata yang dikenal pengguna, bukan kode dari server.
    const clean = async (where) => {
      const seen = await p.evaluate(() => ({
        native: document.querySelectorAll('input:is([type=date],[type=month],[type=number])').length,
        words: document.body.innerText.match(/\b(DEBIT|CREDIT|REVIEW|\d{4}-(0[1-9]|1[0-2]))\b(?!-)/g),
      }));
      assert.deepEqual(seen, { native: 0, words: null }, where);
    };
    // Tabel tingkat halaman: di layar lebar tabelnya yang bergulir, di HP tetap kartu.
    const grid = async (total, unit) => {
      const footer = p.getByTestId('page-footer');
      await footer.waitFor();
      assert.match(await footer.innerText(), new RegExp(`1–50 dari ${total}${mobile ? '' : ' ' + unit}`));
      assert.equal(await p.locator('[data-fill-table]').count(), mobile ? 0 : 1);
      if (mobile) return;
      const seen = await p.evaluate(async () => {
        const page = document.querySelector('main main'),
          view = document.querySelector('[data-fill-table] [data-slot=scroll-area-viewport]'),
          top = () => Math.round(view.querySelector('th').getBoundingClientRect().top);
        const before = top();
        view.scrollTop = 400;
        await new Promise(requestAnimationFrame);
        const seen = {
          page: page.scrollHeight <= page.clientHeight,
          table: view.scrollTop === 400,
          header: top() === before,
          footer: innerHeight - document.querySelector('[data-testid=page-footer]').getBoundingClientRect().bottom,
          row: view.querySelector('tbody td').offsetHeight,
          cut: [...view.querySelectorAll('td .tabular-nums, td.text-right *')].filter(
            (el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth,
          ).length,
        };
        view.scrollTop = 0;
        return seen;
      });
      assert.deepEqual(seen, { page: true, table: true, header: true, footer: 20, row: 37, cut: 0 });
      const money = p
        .locator('[data-fill-table] td')
        .filter({ hasText: /^Rp\s1\.250\.000\.000/ })
        .first();
      assert.equal(await money.evaluate((el) => getComputedStyle(el).textAlign), 'right');
      assert.match(
        await money.evaluate((el) => getComputedStyle(el.firstElementChild ?? el).fontVariantNumeric),
        /tabular-nums/,
      );
    };
    const pageNumber = () => p.getByTestId('page-number').innerText();
    const nextPage = async () => {
      await button('Halaman berikutnya').click();
      assert.equal(await pageNumber(), '2');
    };
    // Tombol terlihat penuh tanpa menggulir isi dialog.
    const inView = async (target, name) => {
      const seen = await target.evaluate((el) => {
        const box = el.getBoundingClientRect(),
          hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return box.top >= 0 && box.bottom <= innerHeight && (el === hit || el.contains(hit));
      });
      assert.ok(seen, 'Tombol tertutup atau di luar layar: ' + name);
    };
    const frame = async (name) => {
      const seen = await dialog.evaluate((el) => {
        const [header, , ...rest] = [...el.children].filter((x) => x.tagName !== 'BUTTON'),
          footer = rest.find((x) => x.dataset.slot === 'dialog-footer');
        return {
          fits: el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height <= innerHeight * 0.92 + 1,
          width: el.offsetWidth,
          header: getComputedStyle(header).borderBottomWidth,
          footer: footer && getComputedStyle(footer).borderTopWidth,
        };
      });
      assert.deepEqual(seen, { fits: true, width: mobile ? 358 : 640, header: '1px', footer: '1px' }, name);
    };

    await text('Saldo bulanan').first().waitFor();
    await grid(61, 'bulan');
    if (mobile) {
      const tops = await p
        .locator('tbody tr')
        .first()
        .evaluate((tr) =>
          ['Top up', 'Terpakai'].map((label) => {
            const range = document.createRange();
            range.selectNodeContents(tr.querySelector(`[data-label="${label}"]`));
            return Math.round([...range.getClientRects()].at(-1).bottom);
          }),
        );
      assert.equal(tops[0], tops[1], 'Angka Terpakai tidak sejajar');
    }
    await clean('Saldo bulanan');
    await shot('kas');
    await nextPage();
    await button(/^ShopeePay/).click();
    await p.getByText(/1–1 dari 1/).waitFor();
    await button(/^Deposit Cash/).click();
    assert.equal(await pageNumber(), '1');
    await button('Bukti saldo').first().click();
    const download = dialog.getByRole('link', { name: 'Unduh bukti' });
    assert.match(await download.getAttribute('class'), /bg-primary/);
    await frame('Bukti');
    await p.keyboard.press('Escape');
    await button(/^Rp\s1\.250\.000\.000 \(12\)$/).click();
    await text('Pemakaian Deposit Cash · Desember 2026', dialog).waitFor();
    await dialog.getByText(/^Benang contoh/).waitFor();
    await shot('pemakaian');
    await p.keyboard.press('Escape');
    assert.equal(await button('Ajukan top up').count(), +writable);
    if (writable) {
      await button('Ajukan top up').click();
      await text('Saldo acuan').waitFor();
      assert.match(await dialog.getByLabel('Saldo acuan').innerText(), /November 2026/);
      await dialog.getByLabel('Nominal').fill('185000');
      assert.equal(await dialog.getByLabel('Nominal').inputValue(), '185.000');
      await clean('Ajukan top up');
      await shot('ajukan');
      await p.keyboard.press('Escape');
      await button('Tutup bulan').click();
      await p.locator('input[type=file]').waitFor();
      await dialog.getByLabel('Catatan').press('Enter');
      await text('Isi saldo akhir.').waitFor();
      await text('Lampirkan bukti saldo.').waitFor();
      assert.equal(writes.length, 0);
      await frame('Tutup bulan');
      await dialog.getByLabel('Bulan').click();
      await button('November 2026').waitFor();
      assert.ok(await button('Desember 2026').isEnabled());
      await button('Tahun berikutnya').click();
      assert.ok(await button('Januari 2027').isDisabled(), 'Bulan depan tidak boleh bisa dipilih');
      await shot('bulan');
      await button('Tahun sebelumnya').click();
      await button('November 2026').click();
      // Escape yang ditekan sebelum pilihan bulan tertutup hanya menutup pilihannya, bukan dialognya.
      await button('November 2026').waitFor({ state: 'hidden' });
      assert.equal(await dialog.getByLabel('Saldo akhir').inputValue(), '1.250.000.000');
      await text('Lihat berkas tersimpan').waitFor();
      await shot('tutup');
      await p.keyboard.press('Escape');
    }
    await text('Kanban').click();
    await p
      .getByText(/KK-2026-0001/)
      .first()
      .waitFor();
    await clean('Kanban');
    await shot('kanban');
    await p
      .getByText(/KK-2026-0001/)
      .first()
      .click();
    await text('Diskusi').waitFor();
    assert.equal(await button('Konfirmasi penerimaan').count(), +writable);
    await clean('Detail top up');
    if (writable) {
      assert.ok(await button('Konfirmasi penerimaan').isDisabled());
      await frame('Detail top up');
      for (const name of ['Tolak', 'Batal']) await inView(button(name), name);
      await button('Tolak').click();
      await dialog.getByLabel('Alasan penolakan').fill('Contoh');
      await inView(button('Konfirmasi tolak'), 'Konfirmasi tolak');
      await inView(dialog.getByLabel('Alasan penolakan'), 'Alasan penolakan');
      await button('Batal').click();
      await p.locator('input[type=file]').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: png });
      await inView(button('Konfirmasi penerimaan'), 'Konfirmasi penerimaan');
      await shot('topup');
      await button('Konfirmasi penerimaan').click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      const [name, args] = writes.shift();
      assert.equal(name, 'cash_topup_step');
      assert.equal(args.p_input.expectedRevision, 3);
      assert.equal(args.p_input.expectedStatus, 'PAID');
      assert.equal(args.p_input.proof.name, 'test.png');
    } else await shot('topup');
    await p.keyboard.press('Escape');
    await text('Table List').click();
    await text('KK-2026-0001').first().waitFor();
    await grid(60, 'top up');
    await clean('Table List');
    await shot('list');
    await nextPage();
    await p.getByPlaceholder('Cari top up semua dompet').fill('desember 2026');
    assert.equal(await pageNumber(), '1');

    await nav(p, 'mutasi-bank', mobile);
    await text('CONTOH').first().waitFor();
    await grid(120, 'mutasi');
    await clean('Mutasi');
    await shot('mutasi');
    await nextPage();
    await button('Baris per halaman')
      .or(p.getByRole('combobox', { name: 'Baris per halaman' }))
      .click();
    await p.getByRole('option', { name: '100 per halaman' }).click();
    await nextPage();
    await p.getByPlaceholder('Cari rekening, keterangan, nominal').fill('masuk');
    await p.getByText(mobile ? '1–59 dari 59' : 'Menampilkan 1–59 dari 59 mutasi').waitFor();
    assert.match(await p.getByRole('combobox', { name: 'Baris per halaman' }).innerText(), /^100/);
    await p.getByPlaceholder('Cari rekening, keterangan, nominal').fill('');
    await nextPage();
    await p.getByRole('tab', { name: /^Belum cocok/ }).click();
    assert.equal(await pageNumber(), '1');
    await p.getByRole('tab', { name: /^Semua/ }).click();
    const clear = button('Hapus filter tanggal');
    assert.equal(await clear.count(), 0);
    // Nilai atau placeholder tanggal terbaca utuh, juga saat total di sebelahnya pendek.
    const readable = async (state) => {
      for (const label of ['Dari tanggal', 'Sampai tanggal']) {
        const room = await p.getByLabel(label).evaluate((el) => {
          const css = getComputedStyle(el),
            pen = document.createElement('canvas').getContext('2d');
          pen.font = css.font;
          return el.clientWidth - parseFloat(css.paddingLeft) * 2 - pen.measureText(el.value || el.placeholder).width;
        });
        assert.ok(room >= 0, `${label} terpotong ${Math.ceil(-room)}px, ${state}`);
      }
    };
    const search = p.getByPlaceholder('Cari rekening, keterangan, nominal');
    await search.fill('PAS');
    await p.getByText(/^Keluar\sRp\s10\.000 · Masuk\sRp\s0$/).waitFor();
    await readable('kosong');
    await p.getByLabel('Dari tanggal').fill('01122026');
    await clear.waitFor();
    await p.getByText(/^Keluar\sRp\s10\.000 · Masuk\sRp\s0$/).waitFor();
    await readable('baru satu terisi');
    await p.getByLabel('Sampai tanggal').fill('31122026');
    await p.getByText(/^Keluar\sRp\s10\.000 · Masuk\sRp\s0$/).waitFor();
    await readable('terisi');
    await search.fill('');
    await text('CONTOH').first().waitFor();
    assert.deepEqual(lists.at(-1), { from: '2026-12-01', to: '2026-12-31' });
    const heights = await p
      .getByLabel('Dari tanggal')
      .evaluate((el) => [...el.closest('.flex-wrap').querySelectorAll('input, button')].map((x) => x.offsetHeight));
    assert.deepEqual([...new Set(heights)], [32], 'Tinggi baris filter berbeda');
    await shot('filter');
    await clear.click();
    await text('CONTOH').first().waitFor();
    assert.deepEqual(lists.at(-1), { from: null, to: null });
    assert.equal(await p.getByLabel('Dari tanggal').inputValue(), '');
    assert.equal(await clear.count(), 0);
    assert.equal(await button('Impor CSV').count(), +writable);
    if (writable) {
      await button('Impor CSV').click();
      await p
        .locator('input[type=file]')
        .setInputFiles(csv(["'01/12/2026,TRSF CONTOH,'0000,1500000.00,DB,8500000.00", 'invalid,salah,,,,']));
      await text('Impor 1 mutasi').waitFor();
      await text('1 mutasi · 1 baris tidak terbaca').waitFor();
      await text('Keluar', dialog).last().waitFor();
      await clean('Pratinjau');
      // Berkas tanpa nomor rekening: tidak boleh terkirim sebelum diisi.
      await button('Impor 1 mutasi').click();
      await text('Isi nomor rekening.').waitFor();
      assert.equal(writes.length, 0);
      await p.getByLabel('Nomor rekening').fill('0001234567890');
      assert.equal(await text('Isi nomor rekening.').count(), 0);
      await button('Impor 1 mutasi').click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      assert.equal(writes[0][0], 'bank_mutation_import');
      assert.equal(writes[0][1].p_input.accountNo, '0001234567890');
      assert.equal(writes[0][1].p_input.rows[0].amount, 1500000);
      await p
        .locator('input[type=file]')
        .setInputFiles(
          csv(
            Array.from(
              { length: 120 },
              (_, i) => `'01/12/2026,CONTOH ${i},'0000,${i + 1}000.00,${i % 2 ? 'CR' : 'DB'},1250000000.00`,
            ),
          ),
        );
      await text('Impor 120 mutasi').waitFor();
      await frame('Pratinjau 120 baris');
      await inView(button('Impor 120 mutasi'), 'Impor 120 mutasi');
      assert.match(await dialog.getByTestId('page-footer').innerText(), /1–50 dari 120/);
      await shot('impor');
      await p.keyboard.press('Escape');
    }

    await nav(p, 'rekonsiliasi', mobile);
    await grid(120, 'mutasi');
    await clean('Rekonsiliasi');
    if (!mobile) assert.equal(await text(`${long} 3`).getAttribute('title'), `${long} 3`);
    await shot('rekon');
    const difference = (name) =>
      p
        .locator('tbody tr')
        .filter({ hasText: new RegExp(`(^|\\s|\\d)${name}`) })
        .first()
        .locator('td:not([aria-hidden])')
        .last();
    assert.match(await difference('CONTOH').innerText(), /^—$/);
    assert.match(await difference('PAS').innerText(), /^Rp\s0$/);
    assert.match(await difference('BERSELISIH').innerText(), /^Rp\s2\.500$/);
    const red = (name) => difference(name).locator('.text-destructive').count();
    assert.deepEqual([await red('CONTOH'), await red('PAS'), await red('BERSELISIH')], [0, 0, 1]);
    await button('Cocok →').last().click();
    await dialog.getByText(/KK-2026-0001 · Desember 2026/).waitFor();
    assert.match(await dialog.getByText(/^Selisih/).innerText(), /2\.500/);
    assert.equal(await button('Lepas').count(), +writable);
    await clean('Mutasi yang sudah cocok');
    await shot('lepas');
    await p.keyboard.press('Escape');
    await button('Belum cocok →').first().click();
    await p.getByText(/TEST EXPENSE/).waitFor();
    await text('Pengajuan Expense belum selesai').waitFor();
    await p.getByText(/Review Approval/).waitFor();
    await clean('Cocokkan');
    await shot('cocokkan');
    assert.equal((await button('Cocokkan').count()) > 0, writable);
    assert.equal(await button('Abaikan').count(), +writable);
    if (writable) {
      await frame('Cocokkan');
      for (const name of ['Abaikan', 'Batal', 'Cocokkan']) await inView(button(name).first(), name);
      await button('Cocokkan').first().click();
      await p.getByRole('dialog').getByRole('alert').waitFor();
      assert.deepEqual(writes[1], ['bank_mutation_match', { p_mutation: id, p_kind: 'EXPENSE', p_ref: '42' }]);
    } else assert.equal(writes.length, 0);
    assert.deepEqual(
      errs.filter((x) => x.startsWith('PAGEERR')),
      [],
    );
    console.log('OK', level, p.viewportSize());
  } catch (e) {
    if (process.env.FINANCE_SCREEN_DIR)
      await p.screenshot({ path: `${process.env.FINANCE_SCREEN_DIR}/gagal.png` }).catch(() => {});
    console.error(
      errs.slice(-4),
      await p
        .locator('body')
        .innerText()
        .then((s) => s.replace(/\s+/g, ' ').slice(-600)),
    );
    throw e;
  } finally {
    await b.close();
  }
}
(async () => {
  await check(false, 'edit');
  await check(true, 'edit');
  await check(true, 'view');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
