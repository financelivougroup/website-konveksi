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
const finishingReservation = '00000000-0000-4000-8000-000000000005';
const stationData = {
  sewing: { reservation: sewingReservation, pics: [null] },
  finishing: { reservation: finishingReservation, pics: [7] },
} as const;
type Station = keyof typeof stationData;
const trackSets: MediaStreamTrack[][] = [];
const concurrentCameras: number[] = [];
const pairs: unknown[] = [];
const checks: unknown[] = [];
let releaseCheck: (() => void) | undefined;
let presented = productToken;
const reservations: unknown[] = [];
const requests: { url: string; body: BodyInit | null | undefined }[] = [];
const finalizations: unknown[] = [];
const committed = new Map<string, object>();
const backendCalls: { path: string; method: string; select: string | null }[] = [];
let finishFirst: (() => void) | undefined;
const target = (stage: unknown, pic: unknown) => ({ stage, orderId: 'PO-fixture', workOrderId: 'WO-fixture',
  variationId: productToken, serial: 'G0005-007', tailorId: 1, tailorCode: 'PNJ-01', finishingPicId: pic });
const isLive = () => trackSets.map(tracks => tracks.some(track => track.readyState === 'live'));
let cameraDenied = false;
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
  const entry = stationData[station];
  const denied = () => Response.json({ message: 'QR_PAIR_DENIED', code: '42501' }, { status: 403 });
  function allowed() {
    const prerequisite = { sewing: null, finishing: sewingReservation }[station];
    return entry && (entry.pics as readonly unknown[]).includes(args.p_finishing_pic_id)
      && !committed.has(entry.reservation) && (!prerequisite || committed.has(prerequisite));
  }
  switch (url.pathname) {
    case '/rest/v1/rpc/qr_operator_product_check': {
      checks.push(args);
      if (args.p_product_token === actorId) return Response.json({ status: 'unavailable' });
      if (args.p_product_token === sewingReservation) await new Promise<void>(resolve => { releaseCheck = resolve; });
      if (args.p_product_token === finishingReservation || committed.has(entry.reservation)) {
        return Response.json({ status: 'already_recorded', picName: 'TEST PIC', recordedAt: '2026-12-08T19:01:02+00:00' });
      }
      if (station === 'finishing' && !committed.has(sewingReservation) && args.p_product_token === productToken) {
        return Response.json({ status: 'sewing_required' });
      }
      return Response.json({ status: 'ready' });
    }
    case '/rest/v1/rpc/qr_operator_pair':
      pairs.push(args);
      if (!allowed()) return denied();
      return Response.json(target(station, args.p_finishing_pic_id));
    case '/rest/v1/rpc/qr_operator_reserve_video':
      reservations.push(args);
      if (!allowed()) return denied();
      return Response.json({ reservationId: entry.reservation,
        contentType: args.p_content_type, sizeBytes: args.p_size_bytes, expiresAt: '2026-12-08T12:15:00+00:00', state: 'pending' });
    case '/rest/v1/rpc/qr_operator_finalize': {
      finalizations.push(args);
      const reservationId = args.p_reservation_id;
      const stage = Object.keys(stationData).find(key => stationData[key as Station].reservation === reservationId) as Station;
      const reserved = reservations.findLast(row => (row as { p_station: Station }).p_station === stage) as { p_finishing_pic_id: number | null } | undefined;
      if (!stage || !reserved) throw new Error('Fixture: unknown reservation');
      if (!requests.some((row, i) => i > 0 && row.url.endsWith(reservationId))) throw new Error('Fixture: missing video attestation');
      if (!committed.has(reservationId)) committed.set(reservationId, { ...target(stage, reserved.p_finishing_pic_id),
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
  present: (token: string) => { presented = token; },
  releaseCheck: () => releaseCheck?.(),
  snapshots: () => ({ checks, live: isLive(), concurrentCameras, pairs, reservations, finalizations,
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