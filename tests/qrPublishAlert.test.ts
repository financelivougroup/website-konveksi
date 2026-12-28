import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './renderHarness.ts';

const row = {
  reservationId: 'aa000000-0000-4000-8000-000000000001', serial: 3, product: 'Produk Uji',
  orderCode: 'PO/CONTOH', color: 'Biru', size: 'S', finishedAt: '2026-12-27T19:30:00.123456+00:00',
};

function service(data: unknown, error: unknown = null) {
  const calls: unknown[][] = [];
  const rpc = async (...args: unknown[]) => {
    calls.push(args);
    if (error instanceof Error) throw error;
    return { data, error };
  };
  const app = createHarness({ stubs: { '@/lib/supabase': { supabase: { rpc } } } });
  const api = app.load('@/services/qrPublishAlert') as typeof import('../src/services/qrPublishAlert.ts');
  return { ...api, calls };
}

test('daftar Finishing tanpa token: validasi ketat, tanggal dengan zona, kolom opsional bisa null', async () => {
  const rows = [row, { ...row, reservationId: 'aa000000-0000-4000-8000-000000000002', orderCode: null, color: null, size: null }];
  const api = service(rows);
  assert.deepEqual(await api.readUnpublishedVideos(), rows);
  assert.deepEqual(api.calls, [['qr_customer_unpublished']]);
  assert.deepEqual(await service([]).readUnpublishedVideos(), []);
  for (const bad of [null, {}, [row, row], [{ ...row, reservationId: 'bukan-uuid' }],
    [{ ...row, serial: 0 }], [{ ...row, serial: '3' }], [{ ...row, product: ' ' }],
    [{ ...row, productToken: 'rahasia' }], [{ ...row, size: 42 }], [{ ...row, color: undefined }],
    [{ ...row, finishedAt: '2026-02-30T19:30:00Z' }], [{ ...row, finishedAt: '2026-12-28' }]]) {
    await assert.rejects(service(bad).readUnpublishedVideos(), { message: 'Daftar video gagal dimuat. Coba lagi.' });
  }
});

test('terbitkan semua tanpa argumen dan petakan hanya alasan yang dikenal', async () => {
  const { reservationId } = row;
  for (const [reason, message] of [
    ['QR_PUBLICATION_HELD', 'Penerbitan belum aktif.'],
    ['QR_PUBLICATION_PROOF_REQUIRED', 'Video Jahit atau Finishing belum terverifikasi.'],
    ['QR_PUBLICATION_REVOKED', 'Gagal. Coba lagi.'],
    ['ERROR', 'Gagal. Coba lagi.'],
  ]) {
    const api = service({ published: 2, failed: [{ reservationId, reason }] });
    const result = await api.publishUnpublishedVideos();
    assert.deepEqual(result, { published: 2, failed: [{ reservationId, reason }] });
    assert.equal(api.publicationFailureMessage(result.failed[0].reason), message);
    assert.deepEqual(api.calls, [['qr_customer_publish_unpublished']]);
  }
});

test('respons tidak valid dan kegagalan jaringan tidak membocorkan pesan mentah', async () => {
  const failure = { reservationId: row.reservationId, reason: 'ERROR' };
  const valid = { published: 1, failed: [failure] };
  for (const bad of [null, true, {}, { ...valid, productToken: 'rahasia' },
    { ...valid, published: -1 }, { ...valid, published: 1.5 }, { ...valid, published: '1' },
    { ...valid, failed: [failure, failure] }, { ...valid, failed: [{ ...failure, reason: 'rahasia' }] },
    { ...valid, failed: [{ ...failure, reservationId: 'salah' }] }, { ...valid, failed: [{ ...failure, sql: 'rahasia' }] }]) {
    await assert.rejects(service(bad).publishUnpublishedVideos(), { message: 'Gagal. Coba lagi.' });
  }
  for (const error of [new Error('rahasia'), { message: 'rahasia' }]) {
    await assert.rejects(service(valid, error).publishUnpublishedVideos(), { message: 'Gagal. Coba lagi.' });
    await assert.rejects(service([], error).readUnpublishedVideos(), { message: 'Daftar video gagal dimuat. Coba lagi.' });
  }
});
