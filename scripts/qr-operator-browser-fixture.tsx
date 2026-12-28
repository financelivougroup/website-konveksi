import React from 'react';
import { createRoot } from 'react-dom/client';
import qrcode from 'qrcode-generator';
import '@/index.css';
import { BrowserRouter, useNavigate } from 'react-router';
import App from '@/App';
import { QrOperatorStation } from '@/components/Production/QrOperatorStation';
import { AuthProvider } from '@/contexts/AuthContext';
import QrOperatorPage from '@/pages/QrOperatorPage';
import { connectQrOperator } from '@/services/qrOperatorApp';
import { qrLabelPayload } from '@/services/qrLabels';

const productToken = '00000000-0000-4000-8000-000000000001';
const tailorToken = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000003';
const sewingReservation = '00000000-0000-4000-8000-000000000004';
const duplicateToken = '00000000-0000-4000-8000-000000000005';
const nextSewnToken = '00000000-0000-4000-8000-000000000006';
type Station = 'sewing' | 'finishing';
const finishingId = (token: string) => `QR-FINISHING-${token}`;
const trackSets: MediaStreamTrack[][] = [];
const concurrentCameras: number[] = [];
const pairs: unknown[] = [];
const checks: unknown[] = [];
let releaseCheck: (() => void) | undefined;
let presented = productToken;
const reservations: unknown[] = [];
const requests: { url: string; body: BodyInit | null | undefined }[] = [];
const finalizations: unknown[] = [];
const finishes: unknown[] = [];
let releaseFinish: (() => void) | undefined;
const committed = new Map<string, object>();
const backendCalls: { path: string; method: string; select: string | null }[] = [];
let finishFirst: (() => void) | undefined;
const target = (stage: Station, pic: unknown, token: string) => ({ stage, orderId: 'PO-fixture', workOrderId: 'WO-fixture',
  variationId: productToken, serial: token === nextSewnToken ? 'G0005-008' : 'G0005-007', tailorId: 1, tailorCode: 'PNJ-01', finishingPicId: pic });
const isLive = () => trackSets.map(tracks => tracks.some(track => track.readyState === 'live'));
let cameraDenied = false;
let recorders = 0;
window.MediaRecorder = class extends MediaRecorder {
  constructor(...args: ConstructorParameters<typeof MediaRecorder>) {
    super(...args);
    recorders++;
  }
};
let nextCamera: 'product' | 'tailor' | 'video' = 'product';
// Disable the optional native decoder to exercise actual QR pixels through jsQR.
Object.defineProperty(window, 'BarcodeDetector', { value: undefined });
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { async value() {
  if (cameraDenied) throw new DOMException('fixture denial', 'NotAllowedError');
  concurrentCameras.push(isLive().filter(Boolean).length);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  const kind = nextCamera;
  let code: ReturnType<typeof qrcode> | undefined;
  let lastToken = '';
  function paint(frame: number) {
    const token = kind === 'tailor' ? tailorToken : presented;
    if (kind !== 'video' && lastToken !== token) {
      lastToken = token;
      code = qrcode(0, 'L');
      code.addData(qrLabelPayload(kind, token));
      code.make();
    }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 320, 320);
    if (code) {
      ctx.fillStyle = '#000';
      for (let y = 0; y < code.getModuleCount(); y++) for (let x = 0; x < code.getModuleCount(); x++) {
        if (code.isDark(y, x)) ctx.fillRect(29 + x * 7, 29 + y * 7, 7, 7);
      }
    } else { ctx.fillStyle = '#173d55'; ctx.fillRect(40 + frame % 80, 40, 100, 100); }
  }
  paint(0);
  const stream = canvas.captureStream(20);
  const tracks = stream.getTracks();
  trackSets.push(tracks);
  let frame = 0;
  const timer = setInterval(() => { if (tracks.some(track => track.readyState === 'live')) paint(frame++); else clearInterval(timer); }, 50);
  return stream;
} });

// Replace network transport only; the real App, operator page and service all run.
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, request) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.origin === location.origin) return originalFetch(input, request);
  backendCalls.push({ path: url.pathname, select: url.searchParams.get('select'), method: request?.method ?? (input instanceof Request ? input.method : 'GET') });
  if (url.origin === 'https://worker.invalid' || url.pathname.startsWith('/rest/v1/rpc/qr_operator_')
    || (url.pathname === '/rest/v1/register_penjahit' && url.searchParams.get('select') === 'id,pic_penjahit,posisi,status')) {
    if (new Headers(request?.headers).get('Authorization') !== 'Bearer fixture-operator-token') {
      throw new Error('Fixture: missing operator session token');
    }
  }
  if (url.origin === 'https://worker.invalid') {
    requests.push({ url: url.href, body: request?.body });
    if (requests.length === 1) throw new TypeError('fixture dropped upload response');
    return Response.json({ reservationId: url.pathname.split('/').at(-1), verified: true,
      contentType: new Headers(request?.headers).get('Content-Type'), sizeBytes: (request?.body as Blob).size });
  }
  if (url.origin !== 'https://supabase.invalid') throw new Error(`Non-fixture origin: ${url.origin}`);
  const args = typeof request?.body === 'string' ? JSON.parse(request.body) : {};
  const station = args.p_station as Station;
  const token = args.p_product_token;
  const sewn = token === nextSewnToken || (token === productToken && committed.has(sewingReservation));
  const done = (stage: Station) => stage === 'sewing' ? sewn : committed.has(finishingId(token));
  const denied = () => Response.json({ message: 'QR_PAIR_DENIED', code: '42501' }, { status: 403 });
  function allowed(stage: Station) {
    if (args.p_tailor_token !== tailorToken) return false;
    return stage === 'sewing' ? token === productToken && args.p_finishing_pic_id === null
      : stage === 'finishing' && sewn && args.p_finishing_pic_id === 7;
  }
  switch (url.pathname) {
    case '/rest/v1/rpc/qr_operator_product_check': {
      checks.push(args);
      if (args.p_product_token === actorId) return Response.json({ status: 'unavailable' });
      if (args.p_product_token === sewingReservation) await new Promise<void>(resolve => { releaseCheck = resolve; });
      if (token === duplicateToken || done(station)) {
        return Response.json({ status: 'already_recorded', picName: 'TEST PIC', recordedAt: '2026-12-08T19:01:02+00:00' });
      }
      if (station === 'finishing' && !sewn && token === productToken) {
        return Response.json({ status: 'sewing_required' });
      }
      return Response.json({ status: 'ready' });
    }
    case '/rest/v1/rpc/qr_operator_pair':
      pairs.push(args);
      if (!allowed(station) || done(station)) return denied();
      return Response.json({ ...target(station, args.p_finishing_pic_id, token),
        productName: 'Luna', productColor: 'Biru', productSize: 'M', tailorName: 'Contoh' });
    case '/rest/v1/rpc/qr_operator_finish': {
      finishes.push(args);
      if (!allowed('finishing')) return denied();
      const projectionId = finishingId(token);
      if (!committed.has(projectionId)) committed.set(projectionId, { ...target('finishing', args.p_finishing_pic_id, token),
        actorId, quantity: 1, recordedAt: '2026-12-08T12:05:02.123456+00:00', projectionId });
      if (finishes.length === 1) {
        await new Promise<void>(resolve => { releaseFinish = resolve; });
        throw new TypeError('fixture committed but dropped Finishing response');
      }
      return Response.json(committed.get(projectionId));
    }
    case '/rest/v1/rpc/qr_operator_reserve_video':
      reservations.push(args);
      if (station !== 'sewing' || !allowed(station) || done(station)) return denied();
      return Response.json({ reservationId: sewingReservation,
        contentType: args.p_content_type, sizeBytes: args.p_size_bytes, expiresAt: '2026-12-08T12:15:00+00:00', state: 'pending' });
    case '/rest/v1/rpc/qr_operator_finalize': {
      finalizations.push(args);
      const reservationId = args.p_reservation_id;
      if (reservationId !== sewingReservation || !reservations.length) throw new Error('Fixture: unknown reservation');
      if (!requests.some((row, i) => i > 0 && row.url.endsWith(reservationId))) throw new Error('Fixture: missing video attestation');
      if (!committed.has(reservationId)) committed.set(reservationId, { ...target('sewing', null, productToken),
        actorId, reservationId, quantity: 1, recordedAt: '2026-12-08T12:01:02.123456+00:00', projectionId: `QR-${reservationId}` });
      if (finalizations.length === 1) {
        await new Promise<void>(resolve => { finishFirst = resolve; });
        throw new TypeError('fixture committed but dropped finalize response');
      }
      if (finalizations.length === 2) return Response.json({ ...committed.get(reservationId), quantity: 2 });
      return Response.json(committed.get(reservationId));
    }
    case '/rest/v1/register_penjahit': return Response.json(url.searchParams.get('select') === '*' ? [
      { id: 8, pic_penjahit: 'TEST Karyawan Periksa Label', posisi: 'Penjahit', status: 'Aktif', tanggal_mulai_bekerja: '2026-01-12' },
    ] : [
      { id: 7, pic_penjahit: 'TEST Finishing PIC', posisi: 'Finishing', status: 'Aktif' },
      { id: 9, pic_penjahit: 'TEST Inactive PIC', posisi: 'Penjahit', status: 'Nonaktif' },
    ]);
    default:
      if (request?.method && request.method !== 'GET' && !url.pathname.startsWith('/rest/v1/rpc/')) throw new Error('Fixture only');
      return Response.json([]);
  }
};
Object.assign(window, { fixture: {
  chooseCamera: (kind: typeof nextCamera) => { nextCamera = kind; }, denyCamera: () => { cameraDenied = true; }, allowCamera: () => { cameraDenied = false; },
  releaseFinalize: () => finishFirst?.(),
  releaseFinish: () => releaseFinish?.(),
  present: (token: string) => { presented = token; },
  releaseCheck: () => releaseCheck?.(),
  snapshots: () => ({ checks, live: isLive(), concurrentCameras, recorders, pairs, reservations, finalizations, finishes,
    committed: [...committed.keys()], urls: requests.map(row => row.url),
    retrySameBlob: requests.length >= 2 && requests[0].body === requests[1].body, bytes: (requests[0]?.body as Blob | undefined)?.size }),
  backendCalls: () => backendCalls,
  tailorLabel: qrLabelPayload('tailor', tailorToken),
} });

document.documentElement.classList.add('dark');
export function Shell() {
  const [session, restart] = React.useReducer(value => value + 1, 0);
  Object.assign(window, { fixtureNavigate: useNavigate(), restart });
  if (location.search === '?station-test=local') {
    return <QrOperatorStation key={session} service={connectQrOperator(actorId)} scanOnly onUnresolvedChange={() => {}} />;
  }
  if (location.search === '?station-test') {
    const profile = { id: actorId, username: 'fixture', displayName: 'TEST Owner', role: 'owner', orangId: null } as const;
    return <AuthProvider value={{ profile, signOut: async () => {} }}>
      <QrOperatorPage key={session} onUnresolvedChange={() => {}} />
    </AuthProvider>;
  }
  return <App />;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><Shell /></BrowserRouter></React.StrictMode>);
