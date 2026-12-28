import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createQrOperatorService, readOperatorScan } from '../src/services/qrOperator.ts';

const productToken = '00000000-0000-4000-8000-000000000001';
const tailorToken = '00000000-0000-4000-8000-000000000002';
const reservationId = '00000000-0000-4000-8000-000000000003';
const actorId = '00000000-0000-4000-8000-000000000004';
const input = { station: 'sewing', productToken, tailorToken, finishingPicId: null } as const;
const target = { stage: 'sewing', orderId: 'PO-1', workOrderId: 'WO-1', variationId: productToken, serial: 'G0005-007', tailorId: 1, tailorCode: 'PNJ-01', finishingPicId: null };
const receipt = { reservationId, verified: true, contentType: 'video/webm', sizeBytes: 3 };
const finalized = { ...target, reservationId, actorId, recordedAt: '2026-12-08T12:01:02.123456+00:00', projectionId: `QR-${reservationId}`, quantity: 1 };
const reservation = { reservationId, contentType: 'video/webm', sizeBytes: 3, expiresAt: '2026-12-08T12:15:00+00:00', state: 'pending' };

test('reads only correctly typed internal QR payloads, not serials or URLs', () => {
  const value = `KONVEKSI:QR:1:PRODUCT:${productToken.toUpperCase()}`;
  assert.equal(readOperatorScan(value, 'product'), productToken);
  for (const invalid of [value + '\n', 'G0005-007', `https://example.com/${value}`]) assert.equal(readOperatorScan(invalid, 'product'), null);
  assert.equal(readOperatorScan(value, 'tailor'), null);
});

test('public /scan/ URLs read as the current station step token; kinded payloads keep strict typing', () => {
  const scanUrl = `http://100.109.148.58:5173/scan/${tailorToken}`;
  // /scan/ on the tailor step is accepted as the tailor token, and on the
  // product step as the product token (the URL carries no kind of its own).
  assert.equal(readOperatorScan(scanUrl, 'tailor'), tailorToken);
  assert.equal(readOperatorScan(scanUrl, 'product'), tailorToken);
  assert.equal(readOperatorScan(`https://labels.example.com/scan/${tailorToken.toUpperCase()}`, 'tailor'), tailorToken);
  // Internal kinded payloads stay strict in both directions.
  assert.equal(readOperatorScan(`KONVEKSI:QR:1:PRODUCT:${productToken.toUpperCase()}`, 'tailor'), null);
  assert.equal(readOperatorScan(`KONVEKSI:QR:1:TAILOR:${tailorToken.toUpperCase()}`, 'tailor'), tailorToken);
  assert.equal(readOperatorScan(`KONVEKSI:QR:1:TAILOR:${tailorToken.toUpperCase()}`, 'product'), null);
  // Malformed /scan/ shapes and junk are still rejected on the tailor step.
  for (const invalid of [scanUrl + '/', scanUrl + '?x=1', scanUrl + '#frag', scanUrl + '/extra',
    `http://host/scan/not-a-uuid`, `ftp://host/scan/${tailorToken}`, 'ngawur-total', '']) {
    assert.equal(readOperatorScan(invalid, 'tailor'), null, invalid);
  }
});

test('configured operator decodes both label formats locally and rejects non-exact customer links', () => {
  const origin = 'https://labels.example.com';
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example', customerOrigin: origin,
    session: async () => assert.fail('unexpected session read'),
    rpc: async () => assert.fail('unexpected RPC'), upload: async () => assert.fail('unexpected network access'),
  });
  for (const [kind, key, token] of [['product', 'p', productToken], ['tailor', 't', tailorToken]] as const) {
    const link = `${origin}/qr-customer#${key}=${token}`;
    const legacy = `KONVEKSI:QR:1:${kind.toUpperCase()}:${token.toUpperCase()}`;
    assert.equal(service.readScan(legacy, kind), token);
    assert.equal(service.readScan(link, kind), token);
    assert.equal(service.readScan(link, kind === 'product' ? 'tailor' : 'product'), null);
    assert.equal(readOperatorScan(link, kind), null);
    for (const invalid of [link + '\n', ' ' + link, link + '&x=1', link + '#', link.slice(0, -1),
      `${origin}/qr-customer?x=1#${key}=${token}`, `${origin}/qr-customer?#${key}=${token}`,
      `${origin}/qr-customer/#${key}=${token}`, `${origin}/./qr-customer#${key}=${token}`,
      `${origin}/%71r-customer#${key}=${token}`, `${origin}/other#${key}=${token}`,
      `${origin}/qr-customer#${key}=%30${token.slice(1)}`, `${origin}/qr-customer#${key.toUpperCase()}=${token}`,
      `${origin}.evil.com/qr-customer#${key}=${token}`, `${origin}:443/qr-customer#${key}=${token}`,
      link.replace('https://', 'http://'), link.replace('https://', 'https://user@'),
      link.replace('labels.example.com', 'LABELS.example.com'), link.replace('labels.example.com', 'other.example.com')]) {
      assert.equal(service.readScan(invalid, kind), null, invalid);
    }
  }
});

test('pairs, then retries a lost reservation response and a lost upload with the original bytes and reservation', async () => {
  const calls: unknown[][] = [];
  let reserveCount = 0;
  let uploadCount = 0;
  const clip = new Blob(['abc'], { type: 'video/webm;codecs=vp8' });
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'qr_operator_pair') return { data: target, error: null };
      if (++reserveCount === 1) throw new Error('reserve timeout');
      return { data: reservation, error: null };
    },
    upload: async (path, options) => {
      calls.push([path, options]);
      assert.equal(options.body, clip);
      if (++uploadCount === 1) throw new Error('network timeout');
      return Response.json(receipt);
    },
  });
  const pair = await service.pair(input);
  assert.deepEqual(pair.target, target);
  const draft = service.prepare(pair, clip);
  await assert.rejects(draft.send());
  await assert.rejects(draft.send());
  assert.deepEqual(await draft.send(), receipt);
  assert.deepEqual(await draft.send(), receipt);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0], ['qr_operator_pair', { p_station: 'sewing', p_product_token: productToken, p_tailor_token: tailorToken, p_finishing_pic_id: null }]);
  assert.deepEqual(calls[1], ['qr_operator_reserve_video', { ...(calls[0][1] as object), p_content_type: 'video/webm', p_size_bytes: 3 }]);
  assert.deepEqual(calls[1], calls[2]);
  assert.equal(calls[3][0], `https://worker.example/qr-evidence/video/${reservationId}`);
  assert.deepEqual(calls[3], calls[4]);
  assert.equal((calls[3][1] as RequestInit).redirect, 'error');
});

test('legacy pair response without display fields still parses; new fields pass through', async () => {
  const richTarget = { ...target, productName: 'Rue Top', productColor: 'Black', productSize: 'S', tailorName: 'Arief Budiman' };
  let next: unknown = target; // old shape: no display fields at all
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name) => {
      if (name === 'qr_operator_pair') return { data: next, error: null };
      return { data: reservation, error: null };
    },
    upload: async () => Response.json(receipt),
  });
  // Pre-migration DB: fields absent -> parse ok, values stay undefined.
  const legacy = await service.pair(input);
  assert.equal(legacy.target.productName, undefined);
  assert.equal(legacy.target.tailorName, undefined);
  // Null display values (empty join) parse too.
  next = { ...richTarget, productName: null, productColor: null, productSize: null, tailorName: null };
  const nulled = await service.pair(input);
  assert.equal(nulled.target.productName, null);
  assert.equal(nulled.target.tailorName, null);
  // Migrated DB: display values pass through untouched.
  next = richTarget;
  const rich = await service.pair(input);
  assert.equal(rich.target.productName, 'Rue Top');
  assert.equal(rich.target.productColor, 'Black');
  assert.equal(rich.target.productSize, 'S');
  assert.equal(rich.target.tailorName, 'Arief Budiman');
  // Finalize reconciliation: the finalize RPC receipt carries no display
  // fields at all, so absent/null on either side means "no display data"
  // and must pass; only two present-but-different strings conflict.
  let finalizeData: unknown = { ...finalized, productName: null, productColor: null, productSize: null, tailorName: null };
  const receiptService = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name) => {
      if (name === 'qr_operator_pair') return { data: richTarget, error: null };
      if (name === 'qr_operator_reserve_video') return { data: reservation, error: null };
      return { data: finalizeData, error: null };
    },
    upload: async () => Response.json(receipt),
  });
  const mixedDraft = receiptService.prepare(await receiptService.pair(input), new Blob(['abc'], { type: 'video/webm' }));
  await mixedDraft.send();
  // Receipt drops the pair's display values (null) -> accepted, and the
  // stored receipt is enriched from the pair target (same identity).
  const nullReceiptAccepted = { ...(finalizeData as object), productName: 'Rue Top', productColor: 'Black', productSize: 'S', tailorName: 'Arief Budiman' };
  assert.deepEqual(await mixedDraft.finalize(), nullReceiptAccepted);
  // Receipt omits the display fields entirely (real qr_operator_finalize
  // shape) -> accepted too; the parent repro case (attested + retry
  // finalize returns 200 but the station stayed on "belum terkonfirmasi").
  const noDisplayReceipt = { ...finalized };
  const noDisplayService = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name) => {
      if (name === 'qr_operator_pair') return { data: richTarget, error: null };
      if (name === 'qr_operator_reserve_video') return { data: reservation, error: null };
      return { data: noDisplayReceipt, error: null };
    },
    upload: async () => Response.json(receipt),
  });
  const noDisplayDraft = noDisplayService.prepare(await noDisplayService.pair(input), new Blob(['abc'], { type: 'video/webm' }));
  await noDisplayDraft.send();
  const acceptedRealShape = { ...noDisplayReceipt, productName: 'Rue Top', productColor: 'Black', productSize: 'S', tailorName: 'Arief Budiman' };
  assert.deepEqual(await noDisplayDraft.finalize(), acceptedRealShape);
  // Identity fields still gate hard: a wrong serial/orderId on an otherwise
  // valid receipt must be rejected even with no display fields at all.
  for (const wrong of [{ serial: 'PDFF_LAIN-999' }, { orderId: 'PO-LAIN' }]) {
    const wrongService = createQrOperatorService({
      enabled: true, actorId, workerOrigin: 'https://worker.example',
      session: async () => ({ actorId, token: 'fixture-token' }),
      rpc: async (name) => {
        if (name === 'qr_operator_pair') return { data: richTarget, error: null };
        if (name === 'qr_operator_reserve_video') return { data: reservation, error: null };
        return { data: { ...noDisplayReceipt, ...wrong }, error: null };
      },
      upload: async () => Response.json(receipt),
    });
    const wrongDraft = wrongService.prepare(await wrongService.pair(input), new Blob(['abc'], { type: 'video/webm' }));
    await wrongDraft.send();
    await assert.rejects(wrongDraft.finalize(), /QR_INVALID_RESPONSE/, JSON.stringify(wrong));
  }
  // But a receipt that contradicts the pair's values is still rejected.
  const conflictDraft = receiptService.prepare(await receiptService.pair(input), new Blob(['abc'], { type: 'video/webm' }));
  await conflictDraft.send();
  finalizeData = { ...finalized, productName: 'Produk Lain' };
  await assert.rejects(conflictDraft.finalize(), /QR_INVALID_RESPONSE/);
});

// --- QrOperatorStation pair-failure UX wiring ------------------------------
// Source-level pins (jsdom-rendered component tests exist for the
// entry-scan field, but this station drives camera streams and is covered
// here by wiring assertions, matching the qrPublicScanDetail precedent).
// They lock the fix for the iPhone-Safari report: a rejected tailor scan
// used to close the camera and leave only a bottom-of-card alert, so the
// operator saw the camera shut with the Penjahit chip still unscanned.
const stationSrc = readFileSync(
  new URL('../src/components/Production/QrOperatorStation.tsx', import.meta.url), 'utf8',
);

test('station: pair failure reopens the tailor camera (same step, epoch/locked guards intact)', () => {
  // accept() still stops the camera first, but the pair catch now reopens
  // it for the same expected step instead of only setting the issue.
  assert.match(stationSrc, /catch \(error\) \{[\s\S]*rejectedToken\.current = token;[\s\S]*void startScan\(expected, true\);/);
  assert.match(stationSrc, /async function accept\(token: string, expected: 'product' \| 'tailor'\) \{/);
  assert.match(stationSrc, /if \(routedStep\.current !== expected \|\| locked\.current\) return;/);
  // The reopen only fires when the operation epoch is still current.
  assert.match(stationSrc, /catch \(error\) \{\s*\n\s*if \(operation\.current === epoch\) \{/);
  // startScan keeps its guards and stops the previous stream first (no
  // double streams); only manual reopen clears the failure message.
  assert.match(stationSrc, /async function startScan\(expected: 'product' \| 'tailor', resumeAfterFailure = false\) \{/);
  assert.match(stationSrc, /if \(locked\.current \|\| routedStep\.current !== expected\) return;/);
  // The reopened loop ignores the just-rejected token while it is alone in
  // view, so it cannot instantly re-pair the same sticker; a manual reopen
  // clears the held token.
  assert.match(stationSrc, /if \(rejected && tokens\.length === 1 && tokens\[0\] === rejected\)/);
  assert.match(stationSrc, /if \(!resumeAfterFailure\) \{ rejectedToken\.current = undefined; reportIssue\(''\);/);
});

test('station: manual Bluetooth/paste QR panel removed; camera scan path intact', () => {
  // The owner removed the manual text-input panel (label, help text, input
  // and submit button) below the camera button. Camera scanning — frame
  // tap, the Buka/Tutup kamera scan button, and the status chips — stays.
  assert.doesNotMatch(stationSrc, /Scanner Bluetooth \/ isi QR/);
  assert.doesNotMatch(stationSrc, /Fokuskan kolom ini/);
  assert.doesNotMatch(stationSrc, /Periksa QR/);
  assert.doesNotMatch(stationSrc, /tempel isi QR lengkap/);
  assert.match(stationSrc, /Buka kamera scan/);
  assert.match(stationSrc, /Tutup kamera scan/);
});

test('station: pair failure message renders inside the scan block, never duplicated at card bottom', () => {
  const scanStart = stationSrc.indexOf('{isScan && <>');
  const frameAt = stationSrc.indexOf('<div className={cn(frame', scanStart);
  const alertAt = stationSrc.indexOf('role="alert"', scanStart);
  assert.ok(scanStart >= 0 && alertAt > scanStart && alertAt < frameAt,
    'scan-block alert sits before the camera frame');
  // Exactly one of the two alert renders carries the issue on scan steps:
  // the in-block alert has no !isScan guard, the card-bottom one now does.
  assert.match(stationSrc, /\{!isScan && issue && <p role="alert"/);
  assert.equal((stationSrc.match(/<p role="alert"[^>]*>\{issue\}<\/p>/g) ?? []).length, 2);
  // QR_PAIR_DENIED has no single generic issueText entry anymore: the
  // station maps it per stage (sewing keeps the old pairing text;
  // finishing names the missing predecessor and PIC == penjahit).
  // The mapped text itself explains what failed and the retry options,
  // and stays reachable from the scan block.
  assert.match(stationSrc, /sewing: 'Pasangan QR tidak diizinkan untuk stasiun ini\. Periksa label produk dan stiker penjahit, lalu pastikan desain sudah lolos dan planning PO bulan ini sudah di-ACC\.'/);
  assert.match(stationSrc, /\{issue\}/);
});

// Finishing regression ("pas finishing rekam masih gabisa ke save"): domain
// sequence is sewing -> finishing, and qr_operator_target requires a
// finalized sewing event for the same piece + tailor before finishing can
// pair. A sewing-only piece correctly fails closed at pair time
// (QR_PAIR_DENIED, never reaching reserve/upload/finalize) until Selesai
// Jahit is recorded. The generic "coba penjahit lain" text could not fix
// that; the station now names the missing predecessor (and PIC == penjahit).
test('station: pair denied names the missing predecessor per stage (finishing needs Selesai Jahit first)', () => {
  assert.match(stationSrc, /finishing: 'Pasangan QR tidak diizinkan untuk stasiun ini\. Finishing butuh Jahit selesai untuk pcs ini dengan penjahit yang sama — rekam Selesai Jahit dulu \(form Selesai Jahit, scan produk dan penjahit yang sama\), lalu kembali ke Finishing\. PIC Finishing juga tidak boleh orang yang sama dengan penjahit yang discan; pilih PIC lain bila itu penyebabnya\.'/);
  // The mapping is what the pair catch (and the send/finalize catch, where
  // a rechecked QR_PAIR_DENIED from reserve also lands) actually reports.
  assert.match(stationSrc, /const stationErrorText = \(error: unknown, fallback: string, st: Station\) =>/);
  assert.match(stationSrc, /error\.message === 'QR_PAIR_DENIED' \? pairDeniedText\[st\] : errorText\(error, fallback\)/);
  assert.match(stationSrc, /reportIssue\(stationErrorText\(error, 'Pasangan QR belum dapat diperiksa\. Coba scan kembali\.', station\)\);/);
  // The old generic entry is gone: it stays only as the sewing-stage text.
  assert.doesNotMatch(stationSrc, /^\s+QR_PAIR_DENIED:/m);
  assert.match(stationSrc, /QR_BATCH_APPROVAL_REQUIRED: 'Batch QR .*petugas berwenang.*sebelum merekam/);
  assert.equal((stationSrc.match(/Pasangan QR tidak diizinkan untuk stasiun ini\. Periksa label produk/g) ?? []).length, 1);
});

const finishing = { ...input, station: 'finishing', finishingPicId: 9 } as const;
const finishingTarget = { ...target, stage: 'finishing', finishingPicId: 9 };
const finished = { ...finishingTarget, actorId, recordedAt: '2026-12-08T19:12:02.123456+07:00',
  projectionId: `QR-FINISHING-${productToken}`, quantity: 1 };

test('only a verified Finishing pair can finish, never prepare a video; retries reuse the same tokens and PIC', async () => {
  const calls: unknown[] = [];
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: '',
    session: async () => ({ actorId, token: 'fixture-token' }),
    rpc: async (name, args, token) => {
      if (name === 'qr_operator_pair') {
        if (args.p_station === 'sewing') return { data: target, error: null };
        assert.deepEqual(args, { p_station: 'finishing', p_product_token: productToken, p_tailor_token: tailorToken, p_finishing_pic_id: 9 });
        return { data: { ...finishingTarget, productName: 'TEST Top', tailorName: 'TEST Penjahit' }, error: null };
      }
      calls.push([name, args, token]);
      if (calls.length === 1) throw new Error('lost response');
      return { data: finished, error: null };
    },
    upload: async () => assert.fail('no video for Finishing'),
  });
  await assert.rejects(service.pair({ ...finishing, finishingPicId: null }), /QR_PAIR_INPUT/);
  const request = { ...finishing };
  const pair = await service.pair(request);
  assert.throws(() => service.prepare(pair, new Blob(['abc'], { type: 'video/webm' })), /QR_PAIR_INPUT/);
  await assert.rejects(service.finish(await service.pair(input)), /QR_PAIR_INPUT/);
  await assert.rejects(service.finish({ ...pair }), /QR_PAIR_INPUT/);
  const first = service.finish(pair);
  assert.equal(service.finish(pair), first);
  await assert.rejects(first, /lost response/);
  request.productToken = tailorToken;
  assert.deepEqual(await service.finish(pair), finished);
  const expected = ['qr_operator_finish', { p_product_token: productToken, p_tailor_token: tailorToken, p_finishing_pic_id: 9 }, 'fixture-token'];
  assert.deepEqual(calls, [expected, expected]);
});

test('Finishing requires the same actor and verified target, a strict receipt, and reports server denials', async () => {
  let sessionActor = actorId;
  let data: unknown = finished;
  let error: { message: string } | null = null;
  let writes = 0;
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: '',
    session: async () => ({ actorId: sessionActor, token: 'fixture-token' }),
    rpc: async name => {
      if (name === 'qr_operator_pair') return { data: finishingTarget, error: null };
      assert.equal(name, 'qr_operator_finish');
      writes++;
      return { data, error };
    },
    upload: async () => assert.fail('unexpected upload'),
  });
  const pair = await service.pair(finishing);
  sessionActor = tailorToken;
  await assert.rejects(service.finish(pair), /QR_SESSION_REQUIRED/);
  assert.equal(writes, 0);
  sessionActor = actorId;
  for (const message of ['QR_PAIR_DENIED', 'QR_BATCH_APPROVAL_REQUIRED']) {
    error = { message };
    await assert.rejects(service.finish(pair), new RegExp(message));
  }
  error = null;
  const wrong = { actorId: tailorToken, serial: 'other', stage: 'sewing', orderId: 'PO-2', workOrderId: 'WO-2',
    variationId: tailorToken, tailorId: 2, tailorCode: 'PNJ-02', finishingPicId: 8, quantity: 2,
    projectionId: `OTHER-${productToken}`, recordedAt: '2026-12-08T19:12:02', reservationId, productName: 'TEST Top' };
  for (const [key, value] of Object.entries(wrong)) {
    data = { ...finished, [key]: value };
    await assert.rejects(service.finish(pair), /QR_INVALID_RESPONSE/, key);
  }
  data = finished;
  assert.deepEqual(await service.finish(pair), finished);
});

test('station: in-scan guidance gone, section shrink-0, empty frame tap starts scan', () => {
  // The above-frame instruction text was removed so the scan frame sits at
  // the top of the block; the status chips already show the active step.
  assert.doesNotMatch(stationSrc, /Arahkan kamera ke QR produk di hangtag/);
  assert.doesNotMatch(stationSrc, /Sekarang arahkan kamera ke stiker QR penjahit/);
  // The root cause of the dead scroll on phones: the section is a flex item
  // of the overflow-auto container in App.tsx, and overflow-hidden made its
  // automatic minimum size zero, so it shrank to the container height and
  // permanently clipped the chips and the camera button below. shrink-0
  // gives it its full content height so the shell container scrolls.
  assert.match(stationSrc, /<section aria-label="Stasiun QR" className="[^"]*max-w-\[484px\] shrink-0 overflow-hidden/);
  // Tapping the empty frame starts the scan (guarded; the dedicated button
  // below the chips stays and the frame click never stops an active scan).
  assert.match(stationSrc, /cn\(frame, 'grid place-items-center', !scanning && 'cursor-pointer'\)\} onClick=\{\(\) => \{ if \(!scanning && !busy\) void startScan\(step\); \}\}/);
});

test('station: successful paths unchanged (product success waits closed on tailor, pair success goes ready)', () => {
  const accept = stationSrc.slice(stationSrc.indexOf('async function accept('), stationSrc.indexOf('async function startScan('));
  assert.match(accept, /if \(scanOnly\)/);
  assert.match(accept, /await service\.checkProduct\(station, token\);[\s\S]*operation\.current !== epoch[\s\S]*status === 'ready'[\s\S]*setProduct\(token\); go\('tailor'\)/);
  assert.match(accept, /if \(operation\.current === epoch\) \{ setPair\(result\); go\('ready'\); \}/);
});

// Browser-rehearsal pin (scripts/check-qr-operator-browser.mjs): the blocked
// pair flow must prove the camera auto-reopens for the tailor step and the
// failure alert renders inside the scan block, not only at card bottom.
test('station: browser rehearsal asserts auto-reopened camera + in-block pairing alert', () => {
  const rehearsal = readFileSync(
    new URL('../scripts/check-qr-operator-browser.mjs', import.meta.url), 'utf8',
  );
  assert.match(rehearsal, /see\('Tutup kamera scan'\); \/\/ pair failure auto-reopens the tailor camera/);
  assert.match(rehearsal, /const scanAlert = await js\(`\(\(\) => \{\s*const alert = document\.querySelector\('section\[aria-label="Stasiun QR"\] \[role="alert"\]'\);/);
  assert.match(rehearsal, /scanAlert\?\.text\.includes\('Pasangan QR tidak diizinkan'\)/);
  assert.match(rehearsal, /alert\.getBoundingClientRect\(\)\.top < video\.getBoundingClientRect\(\)\.bottom/);
  assert.match(rehearsal, /assert\.equal\(\(await js\(`\[\.\.\.document\.querySelectorAll\('section\[aria-label="Stasiun QR"\] \[role="alert"\]'\)\]\.length`\)\), 1\);/);
});

test('station: summary + chips show product/tailor display names, soft-emerald done chips, portrait frame', () => {
  // Display helpers are used for the summary lines and the done chips.
  assert.match(stationSrc, /productLabelBottomText\(pair\.target\.productName, pair\.target\.productColor, pair\.target\.productSize\)/);
  assert.match(stationSrc, /tailorLabelDisplayName\(pair\.target\.tailorId, pair\.target\.tailorName\)/);
  // Summary identity lines share one text class; the serial no longer leads
  // the summary (it only feeds the saved-screen pcsHeading fallback).
  assert.match(stationSrc, /<p className="text-base font-bold">\{summaryProduct\}<\/p><p className="text-base font-bold">\{summaryTailor\}<\/p>/);
  // Done chips are soft emerald by explicit request; pending stays neutral.
  assert.match(stationSrc, /const chipDone = 'border-emerald-200 bg-emerald-50 font-bold text-emerald-800';/);
  assert.match(stationSrc, /text-emerald-600/);
  assert.match(stationSrc, /const chipPending = 'border-slate-200 bg-white text-slate-600';/);
  // Portrait frame replaces the old landscape strip everywhere.
  assert.doesNotMatch(stationSrc, /aspect-video/);
  assert.match(stationSrc, /aspect-\[3\/4\]/);
  // The PIC line still shows the picked person's real name.
  assert.match(stationSrc, /PIC \{stages\[pair\.target\.stage\]\} · \{pics\.find\(person => person\.id === pair\.target\.finishingPicId\)\?\.name\}/);
});

test('disabled and changed-session services cannot access the RPC', async () => {
  let sessionReads = 0;
  const deps = { actorId, workerOrigin: 'https://worker.example', session: async () => { sessionReads++; return { actorId: tailorToken, token: 'fixture-token' }; }, rpc: async () => assert.fail('unexpected RPC'), upload: async () => assert.fail('unexpected upload') };
  await assert.rejects(createQrOperatorService({ ...deps, enabled: false }).pair(input), /QR_OPERATOR_NOT_READY/);
  assert.equal(sessionReads, 0);
  await assert.rejects(createQrOperatorService({ ...deps, enabled: true }).pair(input), /QR_SESSION_REQUIRED/);
});

// Node has no Vite env, so load qrOperatorApp in a vm with a stubbed
// import.meta.env (same pattern as the label-admin and sidebar tests) and a
// capturing createQrOperatorService. This pins which env combinations enable
// the station; SQL actor/activation checks still govern real writes.
type QrOperatorAppModule = {
  isQrOperatorAvailable: () => boolean;
  connectQrOperator: (actorId: string) => unknown;
};

function loadQrOperatorApp(env: Record<string, unknown>, captured: { deps?: { enabled: boolean } }) {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/services/qrOperatorApp.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText.replaceAll('import.meta.env', 'env'),
    {
      exports,
      module: { exports },
      env,
      console,
      Error,
      fetch,
      require(name: string) {
        if (name === '@supabase/supabase-js') {
          return { createClient: () => { throw new Error('createClient must not run in this harness'); } };
        }
        if (name === '@/lib/supabase') {
          return { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } } };
        }
        if (name.includes('qrOperator')) {
          return { createQrOperatorService: (deps: { enabled: boolean }) => { captured.deps = deps; return deps; } };
        }
        throw new Error(`unexpected require ${name}`);
      },
    },
  );
  return exports as unknown as QrOperatorAppModule;
}

test('Vite DEV makes the operator available without the readiness flag; production still gates on it', () => {
  const devCaptured: { deps?: { enabled: boolean } } = {};
  const dev = loadQrOperatorApp({ DEV: true }, devCaptured);
  assert.equal(dev.isQrOperatorAvailable(), true);
  dev.connectQrOperator(actorId);
  // enabled=true is what drives QrOperatorPage scanOnly=false.
  assert.equal(devCaptured.deps?.enabled, true);
  assert.equal(!dev.isQrOperatorAvailable(), false);

  const prodCaptured: { deps?: { enabled: boolean } } = {};
  const prod = loadQrOperatorApp({ DEV: false }, prodCaptured);
  assert.equal(prod.isQrOperatorAvailable(), false);
  prod.connectQrOperator(actorId);
  assert.equal(prodCaptured.deps?.enabled, false);

  const prodReadyCaptured: { deps?: { enabled: boolean } } = {};
  const prodReady = loadQrOperatorApp({ DEV: false, VITE_QR_OPERATOR_READY: 'true' }, prodReadyCaptured);
  assert.equal(prodReady.isQrOperatorAvailable(), true);
  prodReady.connectQrOperator(actorId);
  assert.equal(prodReadyCaptured.deps?.enabled, true);
});

test('validates returned pair, clip and Worker identity without treating attestation as finalization', async () => {
  let returnedTarget: unknown = { ...target, stage: 'finishing' };
  let reservations = 0;
  const service = createQrOperatorService({ enabled: true, actorId, workerOrigin: 'https://worker.example', session: async () => ({ actorId, token: 'fixture-token' }), rpc: async (name) => {
    if (name === 'qr_operator_pair') return { data: returnedTarget, error: null };
    reservations++;
    return { data: reservation, error: null };
  }, upload: async () => Response.json({ ...receipt, reservationId: tailorToken }) });
  await assert.rejects(service.pair(input), /QR_INVALID_RESPONSE/);
  returnedTarget = target;
  const pair = await service.pair(input);
  for (const blob of [new Blob([],{ type: 'video/webm' }), new Blob(['abc'], {type:'video/ogg'}), new Blob([new Uint8Array(20_971_521)], {type:'video/webm'})]) {
    assert.throws(() => service.prepare(pair, blob), /QR_INVALID_VIDEO_INPUT/);
  }
  assert.equal(reservations, 0);
  const draft = service.prepare(pair, new Blob(['abc'], { type: 'video/webm' }));
  await assert.rejects(draft.send(), /QR_INVALID_RESPONSE/);
  await assert.rejects(draft.send(), /QR_INVALID_RESPONSE/);
  await assert.rejects(draft.finalize(), /QR_ATTESTATION_REQUIRED/);
  assert.equal(reservations, 1);
});

test('finalizes only after attestation and reconciles a lost response without reserving or uploading again', async () => {
  const calls: string[] = [];
  let response: unknown = undefined;
  let sessionActor = actorId;
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => ({ actorId: sessionActor, token: 'fixture-token' }),
    rpc: async (name, args) => {
      calls.push(name);
      if (name === 'qr_operator_pair') return { data: target, error: null };
      if (name === 'qr_operator_reserve_video') return { data: reservation, error: null };
      assert.deepEqual(args, { p_reservation_id: reservationId });
      if (!response) throw new Error('finalize response lost');
      return { data: response, error: null };
    },
    upload: async () => { calls.push('upload'); return Response.json(receipt); },
  });
  const draft = service.prepare(await service.pair(input), new Blob(['abc'], { type: 'video/webm' }));
  await assert.rejects(draft.finalize(), /QR_ATTESTATION_REQUIRED/);
  await draft.send();
  const first = draft.finalize();
  assert.equal(first, draft.finalize());
  await assert.rejects(first, /finalize response lost/);
  const wrong = { reservationId: tailorToken, actorId: tailorToken, serial: 'other', stage: 'finishing',
    orderId: 'PO-2', workOrderId: 'WO-2', variationId: tailorToken, tailorId: 2, tailorCode: 'PNJ-02',
    finishingPicId: 7, quantity: 2, projectionId: `QR-${tailorToken}`, recordedAt: 'yesterday', extra: true };
  for (const [key, value] of Object.entries(wrong)) {
    response = { ...finalized, [key]: value };
    await assert.rejects(draft.finalize(), /QR_INVALID_RESPONSE/, key);
  }
  response = finalized;
  sessionActor = tailorToken;
  await assert.rejects(draft.finalize(), /QR_SESSION_REQUIRED/);
  sessionActor = actorId;
  assert.deepEqual(await draft.finalize(), finalized);
  assert.deepEqual(await draft.finalize(), finalized);
  assert.deepEqual(calls.slice(0, 3), ['qr_operator_pair', 'qr_operator_reserve_video', 'upload']);
  assert.deepEqual(calls.slice(3), Array(Object.keys(wrong).length + 2).fill('qr_operator_finalize'));
});

test('product check uses only station and piece, requires a session and rejects unknown responses', async () => {
  const calls: unknown[] = [];
  let data: unknown;
  let signedIn = true;
  const service = createQrOperatorService({
    enabled: true, actorId, workerOrigin: 'https://worker.example',
    session: async () => signedIn ? { actorId, token: 'fixture-session' } : null,
    rpc: async (name, args, token) => { calls.push([name, args, token]); return { data, error: null }; },
    upload: async () => { throw new Error('unexpected upload'); },
  });
  for (data of [{ status: 'ready' }, { status: 'unavailable' }, { status: 'sewing_required' },
    { status: 'already_recorded', picName: null, recordedAt: null },
    { status: 'already_recorded', picName: 'TEST PIC', recordedAt: '2026-12-08T19:01:02.123456+00:00' }]) {
    assert.deepEqual(await service.checkProduct('finishing', productToken), data);
    assert.deepEqual(calls.pop(), ['qr_operator_product_check', { p_station: 'finishing', p_product_token: productToken }, 'fixture-session']);
  }
  data = { status: 'unexpected' };
  await assert.rejects(service.checkProduct('sewing', productToken), /QR_INVALID_RESPONSE/);
  signedIn = false;
  await assert.rejects(service.checkProduct('sewing', productToken), /QR_SESSION_REQUIRED/);
  assert.equal(calls.length, 1);
});
