import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { button, click, createHarness, elements, text, type HarnessElement } from './renderHarness.ts';

// Generate Target dijalankan dari halaman Target Jahit. Yang diuji di sini halaman,
// dialog, dan service aslinya; hanya jawaban server yang ditiru. Aturan di server
// (approved, lengkap, tidak terhitung dua kali) diuji `planning_target_entries.sql`.
const siap = { id: 12, namaPenjahit: 'Penjahit Contoh', bulanTarget: '2026-12', productNote: 'PDFF_A_PRDN', product: 'Dress', warna: 'Ivory', size: 'S', qty: 40, salary: true };
const bulanLain = { ...siap, id: 11, bulanTarget: '2026-11', size: 'M', qty: 1250 };
const tanpaGaji = { id: 10, namaPenjahit: 'Penjahit Dua', bulanTarget: '2026-12', productNote: null, product: 'Gena Pants', warna: null, size: null, qty: 60, salary: false };
const nol = { created: 0, merged: 0, processedFound: 0, skippedNotApproved: 0, skippedIncomplete: 0, skippedNoSalary: 0, missingSalary: [] as unknown[] };
const gajiKosong = { skippedNoSalary: 1, missingSalary: [{ nama: 'Penjahit Dua', bulan: '2026-12' }] };

type Answer = { data: unknown; error: { message: string } | null };
const jawab = (data: unknown): Answer => ({ data, error: null });
const tolak = (message: string): Answer => ({ data: null, error: { message } });

function setup(role = 'owner', overrides: Record<string, unknown> = {}) {
  const server: { daftar: () => Answer; generate: () => Answer | Promise<Answer> } = {
    daftar: () => jawab([siap, bulanLain, tanpaGaji]),
    generate: () => jawab({ ...nol, created: 1 }),
  };
  const log = { daftar: 0, target: 0, terkirim: [] as unknown[], pesan: [] as unknown[][] };
  const kosong = async () => ({ data: [], error: null });
  const harness = createHarness({
    real: ['@/components/TargetJahit/GenerateTargetDialog'],
    stubs: {
      '@/lib/supabase': { supabase: { from: () => ({ select: kosong }), rpc: async (name: string, args: unknown) => {
        if (name === 'planning_target_list') { log.daftar++; return server.daftar(); }
        assert.equal(name, 'kpi_generate_targets');
        log.terkirim.push(args);
        return server.generate();
      } } },
      '@/lib/notify': { notify: {
        success: (...pesan: unknown[]) => log.pesan.push(['berhasil', ...pesan]),
        error: (error: unknown, ...sisa: unknown[]) => log.pesan.push(['gagal', error instanceof Error ? error.message : error, ...sisa]),
      } },
      '@/lib/columnSettings': { useColumnSettings: () => ({ hidden: new Set(), frozen: [] }) },
      '@/contexts/AuthContext': { useAuth: () => ({ profile: { id: role, role } }) },
      '@/services/targetBonusScope': { fetchTargetBonusScope: async () => jawab({ team: role !== 'staff', name: 'Penjahit Dua', entries: [], payments: [] }) },
      '@/services/targetJahit': { fetchAll: () => { log.target++; return kosong(); } },
      '@/services/staffSettlement': { applySettlementMonths: (rows: unknown) => rows, fetchStaffSettlements: kosong },
      '@/services/productionOrderPrices': { fetchSewingRatesByProductionOrder: async () => jawab(new Map()) },
      '@/services/targetLeave': { fetchTargetLeaveDays: kosong },
      '@/services/expenseEntries': { fetchSalaries: kosong },
      '@/services/sewingRecords': { fetchAll: kosong, fetchByPicPenjahit: kosong },
      ...Object.fromEntries(['daftarLibur', 'workOrders', 'targetJahitDetail', 'registerPenjahit'].map(name => [`@/services/${name}`, { fetchAll: kosong }])),
      ...overrides,
    },
  });
  const { TargetJahitPage } = harness.load('@/pages/TargetJahitPage');
  const page = (props: Record<string, unknown> = { access: 'full', planningAccess: 'full' }) => harness.mount(TargetJahitPage, props);
  return { harness, server, log, page };
}

const satu = (tree: unknown, type: string) => elements(tree).find(node => node.type === type);
const kepala = (tree: unknown) => satu(tree, 'PageHeader');
const isi = (tree: unknown) => satu(tree, 'DialogContent');
const tabel = (tree: unknown) => satu(isi(tree), 'DataTable');
const kirim = (tree: unknown) => elements(satu(isi(tree), 'DialogFooter')).filter(node => node.type === 'Button').at(-1);
const centang = (tree: unknown, ...ids: number[]) => ids.forEach(id => (tabel(tree)?.props.onToggleRow as (id: number) => void)(id));
const terbuka = (tree: unknown, open: boolean) => (satu(kepala(tree), 'Dialog')?.props.onOpenChange as (open: boolean) => void)(open);

/** Halaman sebagai Owner, dengan dialognya sudah dibuka. */
async function buka(ubah: (server: ReturnType<typeof setup>['server']) => void = () => {}) {
  const context = setup();
  ubah(context.server);
  terbuka(await context.page(), true);
  await context.harness.settle();
  return { ...context, layar: context.harness.settle };
}

test('hanya Owner dan Finance yang boleh mengubah Target Jahit dan Planning yang melihat tombolnya', async () => {
  const levels = ['none', 'view', 'edit', 'full'];
  const melihat: string[] = [];
  for (const role of ['owner', 'finance', 'supervisor', 'inventory', 'staff']) {
    for (const access of levels) for (const planningAccess of levels) {
      if (button(kepala(await setup(role).page({ access, planningAccess })), 'Generate Target')) melihat.push(`${role} ${access} ${planningAccess}`);
    }
  }
  assert.deepEqual(melihat, ['owner', 'finance'].flatMap(role => ['edit edit', 'edit full', 'full edit', 'full full'].map(level => `${role} ${level}`)));
  assert.equal(button(await setup().page({ access: 'full' }), 'Generate Target'), undefined, 'tanpa akses Planning yang jelas, tombolnya tidak ada');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<TargetJahitPage access=\{moduleLimit\(access, 'target-jahit'\)\} planningAccess=\{moduleLimit\(access, 'planning-produksi'\)\} \/>/);
});

test('tombolnya ada di kepala halaman dan hanya di tab Target', async () => {
  const { harness, page } = setup();
  const tree = await page();
  assert.equal(kepala(tree)?.props.title, 'Target Jahit');
  assert.ok(button(kepala(tree), 'Generate Target'));
  for (const tab of ['belum-jahit', 'bonus']) {
    (satu(await harness.settle(), 'PillTabs')?.props.onChange as (tab: string) => void)(tab);
    assert.equal(button(await harness.settle(), 'Generate Target'), undefined, tab);
  }
});

test('daftar baru dimuat saat dialog dibuka, dan belum ada yang tercentang', async () => {
  const { harness, log, page } = setup();
  const tree = await page();
  assert.equal(isi(tree), undefined);
  assert.equal(log.daftar, 0);
  terbuka(tree, true);
  const dibuka = await harness.settle();
  assert.equal(log.daftar, 1);
  assert.deepEqual((tabel(dibuka)?.props.data as { id: number }[]).map(row => row.id), [12, 11, 10], 'urutan dari server dipertahankan');
  assert.equal((tabel(dibuka)?.props.selectedRows as Set<number>).size, 0);
  assert.equal(text(kirim(dibuka)), 'Generate Target (0)');
  assert.equal(kirim(dibuka)?.props.disabled, true);
});

test('bulan target dan tanda gaji belum diinput mengikuti barisnya masing-masing', async () => {
  const { layar } = await buka();
  const { columns, data } = tabel(await layar())!.props as {
    columns: { key: string; label: string; render: (row: unknown) => unknown }[]; data: Record<string, unknown>[];
  };
  const baris = data.map(row => Object.fromEntries(columns.map(column => [column.key, text(column.render(row))])));
  assert.deepEqual(baris.map(row => row.bulanTarget), ['Desember 2026', 'November 2026', 'Desember 2026']);
  assert.deepEqual(baris.map(row => row.namaPenjahit), ['Penjahit Contoh', 'Penjahit Contoh', 'Penjahit DuaGaji belum diinput']);
  assert.deepEqual(baris.map(row => row.qty), ['40', '1.250', '60']);
  assert.deepEqual([baris[2].productNote, baris[2].warna, baris[2].size], ['—', '—', '—']);
});

test('gaji NEW sudah menjadi target; saat diposting, biaya target tetap satu dan kas baru berubah', async () => {
  const salary = { staff_id: 72, vendor_name: 'Alias Uji', entry_date: '2026-12-01', total_payment: 2_500_000 };
  const ledger = [{ id: 1, entry_date: '2026-11-01', total_payment: 100_000 }];
  const requests: string[] = [];
  let generated = false;
  const supabase = {
    from(table: string) {
      if (table === 'production_order_prices') return { select: () => jawab([]) };
      assert.equal(table, 'expense_entries');
      const query = { order: () => query, ...jawab(ledger) };
      return { select: () => query };
    },
    rpc(name: string, args?: unknown) {
      requests.push(name);
      // Kontrak RPC: proyeksi yang sama sebelum dan sesudah posting, bukan dua sumber tambahan.
      if (name === 'target_salary_rows') return jawab([salary]);
      if (name === 'planning_target_list') return jawab(generated ? [] : [siap]);
      assert.equal(name, 'kpi_generate_targets');
      assert.deepEqual(args, { p_ids: [siap.id] });
      generated = true;
      return jawab({ ...nol, created: 1, processedFound: 1 });
    },
  };
  const expense = expenseService(supabase);
  const mountTarget = () => setup('owner', {
    '@/lib/supabase': { supabase },
    '@/services/expenseEntries': expense,
    '@/services/registerPenjahit': { fetchAll: () => jawab([{ id: 72, picPenjahit: siap.namaPenjahit }]) },
    '@/services/targetJahit': { fetchAll: () => jawab(generated ? [{
      id: 31, nama: siap.namaPenjahit, posisi: 'Penjahit', bulan_tahun: 'Desember 2026', target_monthly: siap.qty,
    }] : []) },
  });
  const { harness, page } = mountTarget();
  const paid = async () => (await expense.fetchAll()).data!.reduce((sum, row) => sum + row.totalPayment, 0);
  assert.equal(await paid(), 100_000);
  terbuka(await page(), true);
  centang(await harness.settle(), siap.id);
  click(kirim(await harness.settle()));
  const target = (tree: unknown) => {
    const { data, columns } = satu(tree, 'DataTable')!.props as {
      data: Record<string, number>[]; columns: { key: string; render: (row: unknown) => unknown }[];
    };
    assert.equal(data.length, 1);
    assert.equal(data[0].targetCostPosisi, salary.total_payment);
    assert.ok(data[0].targetDaily > 0);
    assert.match(text(columns.find(c => c.key === 'targetCostPosisi')!.render(data[0])), /2[.,]500[.,]000/);
  };
  target(await harness.settle());
  assert.equal(await paid(), 100_000);
  assert.deepEqual(requests, ['target_salary_rows', 'planning_target_list', 'kpi_generate_targets', 'target_salary_rows']);
  ledger.push({ ...salary, id: 2 });
  assert.equal(await paid(), 2_600_000);
  target(await mountTarget().page());
});

test('izin gagal dimuat tidak dianggap tanpa potongan; hanya Owner/Finance Edit mengelola jenis', async () => {
  for (const role of ['owner', 'finance', 'staff', 'supervisor', 'inventory']) {
    let reads = 0;
    const { page } = setup(role, { '@/services/targetLeave': { fetchTargetLeaveDays: async () => {
      reads++; return { data: [], error: new Error('Izin gagal') };
    } } });
    const tree = await page();
    const allowed = role === 'owner' || role === 'finance';
    assert.equal(Boolean(satu(tree, 'TargetSettingsDialog')), allowed, role);
    assert.equal(reads, allowed ? 1 : 0, role);
    if (allowed) assert.equal(satu(tree, 'LoadError')?.props.error, 'Izin gagal');
  }
  assert.equal(satu(await setup('finance').page({ access: 'view' }), 'TargetSettingsDialog'), undefined);
});

test('RPC gaji gagal tidak dianggap sebagai gaji belum diinput dan tidak membaca ledger sebagai cadangan', async () => {
  const expense = expenseService({ rpc: () => tolak('gagal') });
  const { page } = setup('finance', { '@/services/expenseEntries': expense });
  assert.equal(satu(await page(), 'LoadError')?.props.error, 'Gaji untuk Target Jahit gagal dimuat.');
});

function expenseService(supabase: unknown) {
  return createHarness({ stubs: {
    '@/lib/supabase': { supabase }, '@/services/r2Storage': { attachmentUrlFor: () => null },
  } }).load('@/services/expenseEntries') as typeof import('../src/services/expenseEntries.ts');
}

test('sesudah berhasil: hanya yang dicentang yang dikirim, dialog menutup, dan target dimuat ulang', async () => {
  const { layar, log } = await buka(server => { server.generate = () => jawab({ ...nol, created: 1, merged: 1, processedFound: 2 }); });
  assert.equal(log.target, 1);
  centang(await layar(), 12, 11, 10);
  centang(await layar(), 10);
  assert.equal(text(kirim(await layar())), 'Generate Target (2)');
  click(kirim(await layar()));
  const selesai = await layar();
  assert.deepEqual(log.terkirim, [{ p_ids: [12, 11] }]);
  assert.deepEqual(log.pesan, [['berhasil', '1 target ditambah qty-nya, 1 target baru dibuat.']]);
  assert.equal(isi(selesai), undefined, 'dialog tertutup');
  assert.equal(log.target, 2, 'daftar target dimuat ulang sekali');

  terbuka(selesai, true);
  assert.equal(text(kirim(await layar())), 'Generate Target (0)', 'dibuka lagi tanpa centang lama');
  assert.equal(log.daftar, 2, 'daftarnya juga baru');
});

test('klik dua kali hanya mengirim sekali, dan dialog terkunci selama proses', async () => {
  let selesaikan: (answer: Answer) => void = () => {};
  const { layar, log } = await buka(server => { server.generate = () => new Promise(done => { selesaikan = done; }); });
  centang(await layar(), 12);
  const tombol = kirim(await layar());
  click(tombol);
  click(tombol);
  const proses = await layar();
  assert.equal(log.terkirim.length, 1);
  assert.equal(text(kirim(proses)), 'Membuat target…');
  assert.equal(kirim(proses)?.props.disabled, true);
  assert.equal(button(isi(proses), 'Batal')?.props.disabled, true);
  assert.equal(isi(proses)?.props.showCloseButton, false);
  terbuka(proses, false);
  centang(proses, 11);
  assert.deepEqual([...tabel(await layar())!.props.selectedRows as Set<number>], [12], 'tetap terbuka dan pilihannya tidak berubah');
  selesaikan(jawab({ ...nol, merged: 1 }));
  assert.equal(isi(await layar()), undefined);
  assert.equal(log.terkirim.length, 1);
});

test('gaji belum diinput: disebut nama dan bulannya, dialog tetap terbuka, target tidak dimuat ulang', async () => {
  const { layar, log } = await buka(server => { server.generate = () => jawab({ ...nol, processedFound: 1, ...gajiKosong }); });
  centang(await layar(), 10);
  click(kirim(await layar()));
  const sesudah = await layar();
  assert.deepEqual(log.pesan, [['gagal', 'Gaji belum diinput: Penjahit Dua (2026-12). Isi di Expense (MANPOWER › SALARY), lalu generate lagi.', undefined, 15000]]);
  assert.ok(isi(sesudah));
  assert.equal(log.daftar, 2, 'daftarnya diperiksa ulang');
  assert.equal(log.target, 1);
});

test('sebagian belum layak: yang lain tetap jadi target, yang dilewati disebutkan', async () => {
  const { layar, log } = await buka(server => {
    server.generate = () => jawab({ ...nol, merged: 1, processedFound: 4, skippedNotApproved: 1, skippedIncomplete: 2, ...gajiKosong });
  });
  centang(await layar(), 12, 10);
  click(kirim(await layar()));
  assert.equal(isi(await layar()), undefined);
  assert.deepEqual(log.pesan.map(pesan => pesan.slice(0, 2)), [
    ['berhasil', '1 target ditambah qty-nya. Dilewati: 1 belum approved, 2 data belum lengkap.'],
    ['gagal', 'Gaji belum diinput: Penjahit Dua (2026-12). Isi di Expense (MANPOWER › SALARY), lalu generate lagi.'],
  ]);
  assert.equal(log.target, 2);
});

test('planning yang dibatalkan approve-nya sebelum dikirim tidak dianggap berhasil', async () => {
  const { layar, server, log } = await buka();
  centang(await layar(), 12);
  server.generate = () => jawab({ ...nol, processedFound: 1, skippedNotApproved: 1 });
  server.daftar = () => jawab([bulanLain]);
  click(kirim(await layar()));
  const sesudah = await layar();
  assert.deepEqual(log.pesan, [['gagal', '1 planning belum approved. Ubah statusnya dulu.']]);
  assert.equal(text(kirim(sesudah)), 'Generate Target (0)', 'centang baris yang hilang ikut lepas');
  assert.equal(log.target, 1);
});

test('ditolak server: pesannya tampil, pilihan tetap, dan bisa dicoba lagi', async () => {
  const { layar, server, log } = await buka(server => { server.generate = () => tolak('KPI_MONTH_FINAL: 2026-12'); });
  centang(await layar(), 12);
  click(kirim(await layar()));
  const gagal = await layar();
  assert.deepEqual(log.pesan, [['gagal', 'Bulan sudah final. Owner harus membuka kunci sebelum mengubah data.', 'Target gagal dibuat.']]);
  assert.equal(text(kirim(gagal)), 'Generate Target (1)');
  assert.equal(log.target, 1);
  server.generate = () => jawab({ ...nol, created: 1 });
  click(kirim(gagal));
  assert.equal(isi(await layar()), undefined);
  assert.equal(log.target, 2);
});

test('daftar yang gagal atau tidak dikenal tidak pernah tampil sebagai daftar kosong', async () => {
  for (const jawaban of [tolak('KPI_FORBIDDEN'), jawab(null), jawab([{ ...siap, qty: 0 }]), jawab([{ ...siap, bulanTarget: 'November 2026' }]), jawab([{ id: 1 }])]) {
    const { layar, server } = await buka(server => { server.daftar = () => jawaban; });
    const gagal = await layar();
    assert.equal(tabel(gagal), undefined);
    assert.equal(kirim(gagal)?.props.disabled, true);
    server.daftar = () => jawab([siap]);
    ((satu(isi(gagal), 'LoadError') as HarnessElement).props.onRetry as () => void)();
    assert.equal((tabel(await layar())?.props.data as unknown[]).length, 1);
  }
});
