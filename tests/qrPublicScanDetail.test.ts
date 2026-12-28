import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createQrCustomerService } from '../src/services/qrCustomer.ts';
import { createQrPublicScanService, publicPlaybackDeadline } from '../src/services/qrPublicScan.ts';

const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const identity = {
  workOrderId: 'WO-1', orderId: 'ORD-1', variationId: token, serialNo: 7,
  productName: 'Petal Top', kodeKonveksi: 'PDFF_CSC-TOP-20_B-00_PRDN',
  kodeClient: 'PO/02-CSC/2609/P032/B01/G0027', warna: 'Ivory', size: 'M', brand: 'Cassca',
};

const detail = {
  ...identity,
  tailorId: 1, tailorCode: 'PNJ-01', tailorName: 'Arief Budiman', avatarKey: 'biru', joinDate: '2025-10-06',
  videos: {
    sewing: { state: 'available', expiresAt: '2026-09-01T00:00:00Z', recordedAt: '2026-06-01T00:00:00Z' },
    finishing: { state: 'unavailable', expiresAt: null, recordedAt: null },
  },
};

test('only the Worker publication grants playback, never scan metadata', () => {
  const now = Date.parse('2026-01-20T10:30:00Z');
  const proof = { stage: 'sewing', state: 'published', playback: 'available', expiresAt: '2027-01-20T10:30:00.123456+07:00' } as const;
  const deadline = Date.parse(proof.expiresAt);
  assert.equal(publicPlaybackDeadline(proof, now), deadline);
  assert.equal(publicPlaybackDeadline(proof, deadline), null);
  assert.equal(publicPlaybackDeadline({ ...proof, state: 'expired' }, now), null);
  assert.equal(publicPlaybackDeadline({ ...proof, playback: 'unavailable' }, now), null);
  assert.equal(publicPlaybackDeadline({ ...proof, expiresAt: 'invalid' }, now), null);
  assert.equal(publicPlaybackDeadline(undefined, now), null);
});

test('playback follows the Worker projection even if scan metadata reports an old Finishing video', async () => {
  const product = await createQrPublicScanService(async () => ({ data: {
    ...identity, videos: { finishing: { state: 'available' } },
  }, error: null })).resolvePublicScanDetail(token);
  assert.equal(product.videos?.finishing?.state, 'available');
  const now = Date.parse('2026-01-20T10:30:00Z');
  const expiresAt = '2026-02-20T10:30:00Z';
  const sewing = { stage: 'sewing', state: 'published', playback: 'available', expiresAt };
  for (const playback of ['unavailable', 'available']) {
    const service = createQrCustomerService('https://worker.invalid', async () => Response.json({
      kind: 'product', product: product.productName, color: product.warna, size: product.size, tailor: null,
      proofs: [{ ...sewing, stage: 'finishing', playback }, sewing],
    }));
    const publication = await service.lookup({ productToken: token }, new AbortController().signal);
    assert.equal(publication?.kind, 'product');
    const stages = publication.proofs.map(proof => [proof.stage, publicPlaybackDeadline(proof, now)]);
    const deadline = Date.parse(expiresAt);
    assert.deepEqual(stages, playback === 'available' ? [['sewing', deadline], ['finishing', deadline]] : [['sewing', deadline]]);
  }
});

test('detail schema parses the new RPC shape (tailor + video metadata)', async () => {
  const service = createQrPublicScanService(async (name, args) => {
    assert.equal(name, 'qr_public_scan_detail');
    assert.deepEqual(args, { p_token: token });
    return { data: detail, error: null };
  });
  const result = await service.resolvePublicScanDetail(token);
  assert.equal(result.tailorName, 'Arief Budiman');
  assert.equal(result.tailorCode, 'PNJ-01');
  assert.equal(result.avatarKey, 'biru');
  assert.equal(result.joinDate, '2025-10-06');
  assert.equal(result.videos?.sewing?.state, 'available');
  assert.equal(result.videos?.sewing?.expiresAt, '2026-09-01T00:00:00Z');
  assert.equal(result.videos?.finishing?.state, 'unavailable');
});

test('old RPC identity shape (no detail keys) still parses via resolvePublicScanDetail', async () => {
  const service = createQrPublicScanService(async () => ({ data: identity, error: null }));
  const result = await service.resolvePublicScanDetail(token);
  assert.equal(result.productName, 'Petal Top');
  assert.equal(result.tailorName ?? null, null);
  assert.equal(result.videos?.sewing?.state ?? 'unavailable', 'unavailable');
});

test('extra unknown keys from a newer RPC are stripped, not rejected', async () => {
  const service = createQrPublicScanService(async () => ({
    data: { ...detail, futureField: 'x', another: { deep: true } }, error: null,
  }));
  const result = await service.resolvePublicScanDetail(token);
  assert.equal(result.tailorName, 'Arief Budiman');
  assert.equal('futureField' in result, false);
});

test('malformed detail fields degrade to honest absent values, identity still resolves', async () => {
  const service = createQrPublicScanService(async () => ({
    data: {
      ...identity, tailorId: 'one', tailorName: 42, avatarKey: 'merah', joinDate: '06/10/2025',
      videos: { sewing: { state: 'weird' }, finishing: 'nope' },
    },
    error: null,
  }));
  const result = await service.resolvePublicScanDetail(token);
  assert.equal(result.productName, 'Petal Top');
  assert.equal(result.tailorName ?? null, null);
  assert.equal(result.avatarKey ?? null, null);
  assert.equal(result.videos?.sewing?.state ?? 'unavailable', 'unavailable');
});

test('missing detail RPC (PGRST202 / function-absent) falls back silently to identity RPC', async () => {
  for (const message of [
    'PGRST202: Could not find the function public.qr_public_scan_detail(uuid) in the schema cache',
    'Could not find the function public.qr_public_scan_detail(uuid) in the schema cache',
    'function public.qr_public_scan_detail(uuid) does not exist',
  ]) {
    const calls: string[] = [];
    const service = createQrPublicScanService(async (name) => {
      calls.push(name);
      if (name === 'qr_public_scan_detail') return { data: null, error: { message } };
      return { data: identity, error: null };
    });
    const result = await service.resolvePublicScanDetail(token);
    assert.equal(result.productName, 'Petal Top', message);
    assert.deepEqual(calls, ['qr_public_scan_detail', 'qr_public_scan'], message);
  }
});

test('genuine detail errors propagate (disabled / not-found / invalid input stay typed)', async () => {
  for (const code of ['QR_PUBLIC_SCAN_DISABLED', 'QR_PRODUCT_NOT_FOUND', 'QR_SCAN_INVALID_INPUT']) {
    const calls: string[] = [];
    const service = createQrPublicScanService(async (name) => {
      calls.push(name);
      return { data: null, error: { message: code } };
    });
    await assert.rejects(service.resolvePublicScanDetail(token), new RegExp(code));
    assert.deepEqual(calls, ['qr_public_scan_detail'], code);
  }
});

test('resolvePublicScanDetail never calls RPC for a non-UUID token', async () => {
  const service = createQrPublicScanService(async () => assert.fail('RPC called for invalid token'));
  await assert.rejects(service.resolvePublicScanDetail('PNJ-23'), /QR_SCAN_INVALID_INPUT/);
});

test('customer page order: header -> tailor -> product -> Video Produk -> Video Finishing', () => {
  const page = readFileSync(new URL('../src/pages/PublicScanPage.tsx', import.meta.url), 'utf8');
  const header = page.indexOf('product.brand');
  const tailor = page.indexOf('Dijahit oleh');
  // Render order in ScanResult: tailor card, product name, then the video
  // sections mapped in sewing->finishing order (titles live in a top map).
  const product = page.indexOf('product.productName');
  const videosMap = page.indexOf('videoStages.map');
  const sewingFirst = page.indexOf("['sewing', 'finishing']");
  assert.ok(header >= 0 && tailor > header, 'tailor after header');
  assert.ok(product > tailor, 'product after tailor');
  assert.ok(videosMap > product, 'video sections rendered after product');
  assert.ok(sewingFirst >= 0 && sewingFirst < videosMap, 'sewing before finishing in stage order');
  assert.match(page, /'Video Produk'/);
  assert.match(page, /'Video Finishing'/);
  assert.match(page, /Penjahit belum tercatat\./);
  assert.match(page, /Video belum tersedia\./);
  assert.match(page, /Video belum dapat diputar\./);
  assert.match(page, /Putar \$\{title\}/);
  assert.match(page, /createQrCustomerService/);
  assert.doesNotMatch(page, /emerald|orange|violet/);
});

test('operator station: no station colour accents, saved flow + chips present', () => {
  const station = readFileSync(
    new URL('../src/components/Production/QrOperatorStation.tsx', import.meta.url), 'utf8',
  );
  // Legacy station colour accents (per-stage orange/violet/peach) stay gone.
  // Emerald is allowed only as the explicit soft-green on completed scan
  // chips (emerald-50/200/800 + check) — never as a station accent.
  assert.doesNotMatch(station, /orange-|violet-|peach-/);
  assert.doesNotMatch(station, /const accent/);
  assert.match(station, /bg-emerald-50/);
  assert.match(station, /border-emerald-200/);
  assert.match(station, /Scan produk berikutnya/);
  assert.match(station, /Kembali ke pilih form/);
  assert.match(station, /pcsHeading/);
  assert.match(station, /Pcs #/);
  assert.match(station, /belum discan/);
  assert.match(station, /Produk/);
  assert.match(station, /Penjahit/);
  assert.match(station, /Stop &amp; simpan/);
  // Stop button must not be red-filled anymore.
  assert.doesNotMatch(station, /border-red-600 text-red-800/);
});