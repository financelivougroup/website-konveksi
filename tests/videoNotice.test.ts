import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { button, click, createHarness, elements, text } from './renderHarness.ts';

const rows = [1, 2, 3].map(serial => ({
  reservationId: `aa000000-0000-4000-8000-00000000000${serial}`,
  product: 'Kemeja Contoh', serial, orderCode: 'PO/CONTOH', color: 'Biru', size: 'S',
  finishedAt: '2026-12-27T19:30:00Z',
}));
const label = (n: number) => `${n} video belum tampil ke customer`;

function mountNotice(t: TestContext) {
  const profile = { id: 'owner-test', role: 'owner' };
  const tab = Object.assign(new EventTarget(), { hidden: false });
  const success: string[] = [];
  const errors: unknown[] = [];
  let tick: (() => void) | undefined;
  Object.assign(globalThis, {
    document: tab,
    window: {
      setInterval(fn: () => void, ms: number) { assert.equal(ms, 60_000); tick = fn; return 1; },
      clearInterval() { tick = undefined; },
    },
  });
  const rpc = t.mock.fn(async (name: string): Promise<{ data: unknown; error: unknown }> => {
    assert.equal(name, 'qr_customer_unpublished');
    return { data: rows, error: null };
  });
  const app = createHarness({
    real: ['@/components/Control/VideoNotice'],
    stubs: {
      '@/lib/supabase': { supabase: { rpc } },
      '@/lib/notify': { notify: { success: (msg: string) => success.push(msg), error: (err: unknown) => errors.push(err) } },
      '@/contexts/AuthContext': { useAuth: () => ({ profile }) },
      '@/components/ui/sidebar': { Sidebar: 'Sidebar', useSidebar: () => ({ state: 'expanded', isMobile: false }) },
      './NavRail': { NavRail: ({ footer }: { footer: unknown }) => footer },
      './TeamSwitcher': { TeamSwitcher: 'TeamSwitcher' }, './NavUser': { NavUser: 'NavUser' }, './NavMain': { NavMain: 'NavMain' },
    },
  });
  t.after(async () => {
    await app.mount('Unmounted');
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  });
  const mount = (props = {}) => app.mount(app.load('@/components/Layout/AppSidebar').AppSidebar, {
    currentView: 'approval-center', canOpen: () => true, ...props,
  });
  const visible = (show: boolean) => { tab.hidden = !show; tab.dispatchEvent(new Event('visibilitychange')); };
  return { mount, settle: app.settle, profile, rpc, success, errors, visible, tick: () => tick?.() };
}

test('khusus Owner, termasuk Approval Center; hilang dan berhenti saat ada operasi tertunda', async t => {
  const env = mountNotice(t);
  for (const role of ['staff', 'inventory', 'finance', 'supervisor']) {
    env.profile.role = role;
    assert.equal(button(await env.mount(), label(3)), undefined);
  }
  assert.equal(env.rpc.mock.callCount(), 0);
  env.profile.role = 'owner';
  const icon = button(await env.mount(), label(3));
  assert.ok(icon);
  assert.equal(icon.props.title, label(3));
  assert.equal(icon.props.variant, 'ghost');
  assert.equal(icon.props.size, 'icon');
  assert.equal(text(icon), '3');
  assert.ok(elements(icon).some(node => node.type === 'VideoOff'));
  assert.ok(elements(icon).some(node => String(node.props.className).includes('bg-destructive')));
  assert.equal(button(await env.mount({ qrUnresolved: true }), label(3)), undefined);
  assert.equal(button(await env.mount({ samplingUnresolved: true }), label(3)), undefined);
  env.tick(); env.visible(true);
  assert.equal(env.rpc.mock.callCount(), 1);
  assert.ok(button(await env.mount({ currentView: 'production-monitoring', canOpen: () => false }), label(3)));
});

test('muat ketika terlihat, tiap 60 detik dan saat kembali aktif; balasan usang diabaikan, dan memuat ulang atau gagal memuat tidak menghapus peringatan', async t => {
  const env = mountNotice(t);
  const slow = Promise.withResolvers<{ data: unknown; error: null }>();
  env.rpc.mock.mockImplementationOnce(() => slow.promise);
  assert.equal(button(await env.mount(), label(3)), undefined);
  env.visible(false); env.tick();
  assert.equal(env.rpc.mock.callCount(), 1);
  env.visible(true);
  assert.ok(button(await env.settle(), label(3)));
  slow.resolve({ data: [], error: null });
  assert.ok(button(await env.settle(), label(3)));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: [], error: null }));
  env.tick();
  assert.equal(text(await env.settle()), '');
  env.tick();
  assert.ok(button(await env.settle(), label(3)));
  const refresh = Promise.withResolvers<{ data: unknown; error: unknown }>();
  env.rpc.mock.mockImplementationOnce(() => refresh.promise);
  env.tick();
  assert.ok(button(await env.settle(), label(3)));
  refresh.resolve({ data: null, error: { message: 'privat' } });
  assert.ok(button(await env.settle(), label(3)));
  assert.deepEqual(env.errors, []);
});

test('gagal pada pemuatan pertama tidak menampilkan apa pun dan pulih pada pemuatan berikutnya', async t => {
  const env = mountNotice(t);
  env.rpc.mock.mockImplementationOnce(async () => ({ data: null, error: { message: 'privat' } }));
  await env.mount();
  assert.equal(text(await env.settle()), '');
  env.tick();
  assert.ok(button(await env.settle(), label(3)));
});

const action = 'Tampilkan ke customer';
const dialogRows = (tree: unknown) => elements(tree).filter(node => node.type === 'TableRow' && elements(node).some(child => child.type === 'TableCell'));

test('dialog menampilkan identitas, waktu WIB dan satu aksi; kunci sampai hasil dibaca kembali, lalu hanya pcs gagal', async t => {
  const env = mountNotice(t);
  click(button(await env.mount(), label(3)));
  const opened = await env.settle();
  assert.equal(text(elements(opened).find(node => node.type === 'DialogTitle')), 'Video belum tampil ke customer');
  assert.deepEqual(elements(opened).filter(node => node.type === 'TableHead').map(text),
    ['Produk', 'Warna / Ukuran', 'Kode Produksi', 'Selesai Finishing']);
  assert.equal(dialogRows(opened).length, 3);
  assert.deepEqual(elements(dialogRows(opened)[0]).filter(node => node.type === 'TableCell').map(text),
    ['Kemeja Contoh #1', 'Biru / S', 'PO/CONTOH', '28/12/2026 02:30']);
  const save = Promise.withResolvers<{ data: unknown; error: null }>();
  const reload = Promise.withResolvers<{ data: unknown; error: null }>();
  env.rpc.mock.mockImplementationOnce(() => save.promise);
  const publish = button(opened, action);
  click(publish); click(publish);
  env.tick(); env.visible(true);
  assert.equal(env.rpc.mock.callCount(), 2);
  assert.equal(env.rpc.mock.calls[1].arguments[0], 'qr_customer_publish_unpublished');
  assert.equal(button(await env.settle(), action)?.props.disabled, true);
  env.rpc.mock.mockImplementationOnce(() => reload.promise);
  save.resolve({ data: { published: 2, failed: [{ reservationId: rows[1].reservationId, reason: 'QR_PUBLICATION_PROOF_REQUIRED' }] }, error: null });
  assert.equal(button(await env.settle(), action)?.props.disabled, true);
  assert.equal(env.rpc.mock.calls[2].arguments[0], 'qr_customer_unpublished');
  reload.resolve({ data: [rows[1]], error: null });
  const partial = await env.settle();
  assert.equal(dialogRows(partial).length, 1);
  assert.match(text(dialogRows(partial)[0]), /Kemeja Contoh #2.*Video Jahit atau Finishing belum terverifikasi\./);
  assert.ok(button(partial, label(1)));
  assert.deepEqual(env.success, []);
  env.rpc.mock.mockImplementationOnce(async () => ({ data: { published: 1, failed: [] }, error: null }));
  click(button(partial, action));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: [], error: null }));
  assert.equal(text(await env.settle()), '');
  assert.equal(env.success.length, 1);
});

test('daftar terbaru mengalahkan hasil tombol, termasuk saat balasan gagal atau muncul pcs baru', async t => {
  const env = mountNotice(t);
  click(button(await env.mount(), label(3)));
  const next = { ...rows[0], serial: 4, reservationId: 'aa000000-0000-4000-8000-000000000004' };
  env.rpc.mock.mockImplementationOnce(async () => ({ data: { published: 3, failed: [] }, error: null }));
  click(button(await env.settle(), action));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: [next, rows[2]], error: null }));
  const updated = await env.settle();
  assert.equal(dialogRows(updated).length, 2);
  assert.doesNotMatch(text(dialogRows(updated)[0]), /Gagal/);
  assert.match(text(dialogRows(updated)[1]), /Gagal\. Coba lagi\./);
  assert.deepEqual(env.success, []);
  env.rpc.mock.mockImplementationOnce(async () => { throw new Error('privat'); });
  click(button(updated, action));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: [next], error: null }));
  const uncertain = await env.settle();
  assert.ok(button(uncertain, label(1)));
  assert.match(text(uncertain), /Gagal\. Coba lagi\./);
  assert.doesNotMatch(text(uncertain), /privat/);
  env.rpc.mock.mockImplementationOnce(async () => ({ data: { published: 1, failed: [] }, error: null }));
  click(button(uncertain, action));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: null, error: { message: 'privat' } }));
  const unread = await env.settle();
  assert.ok(button(unread, label(1)));
  assert.equal(button(unread, action)?.props.disabled, false);
  assert.deepEqual(env.success, []);
  assert.equal(env.errors.length, 1);
});

test('alasan per reservasi tetap tepat saat urutan berubah dan respons lama tiba sesudah Owner keluar', async t => {
  const env = mountNotice(t);
  click(button(await env.mount(), label(3)));
  const failed = [
    { reservationId: rows[0].reservationId, reason: 'QR_PUBLICATION_HELD' },
    { reservationId: rows[1].reservationId, reason: 'QR_PUBLICATION_REVOKED' },
  ];
  env.rpc.mock.mockImplementationOnce(async () => ({ data: { published: 1, failed }, error: null }));
  click(button(await env.settle(), action));
  env.rpc.mock.mockImplementationOnce(async () => ({ data: [rows[1], rows[0]], error: null }));
  const partial = await env.settle();
  const remaining = dialogRows(partial);
  assert.equal(remaining.length, 2);
  assert.match(text(remaining[0]), /Kemeja Contoh #2.*Gagal\. Coba lagi\./);
  assert.match(text(remaining[1]), /Kemeja Contoh #1.*Penerbitan belum aktif\./);
  const late = Promise.withResolvers<{ data: unknown; error: null }>();
  env.rpc.mock.mockImplementationOnce(() => late.promise);
  click(button(partial, action));
  env.profile.role = 'staff';
  assert.equal(text(await env.mount()), '');
  const before = env.rpc.mock.callCount();
  late.resolve({ data: { published: 2, failed: [] }, error: null });
  assert.equal(text(await env.settle()), '');
  assert.equal(env.rpc.mock.callCount(), before);
  assert.deepEqual(env.success, []);
});
