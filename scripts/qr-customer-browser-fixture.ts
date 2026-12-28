const productToken = '11111111-1111-4111-8111-111111111111';
const tailorToken = '22222222-2222-4222-8222-222222222222';
const unavailableToken = '33333333-3333-4333-8333-333333333333';
const calls: { path: string; body: Record<string, string>; method?: string; credentials?: RequestCredentials; referrerPolicy?: ReferrerPolicy; cache?: RequestCache }[] = [];
const revoked: string[] = [];
const revokeUrl = URL.revokeObjectURL;
URL.revokeObjectURL = (url: string) => { revoked.push(url); revokeUrl(url); };
async function recordFrame(color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  const context = canvas.getContext('2d')!;
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
  const blob = new Promise<Blob>(resolve => { recorder.ondataavailable = event => resolve(event.data); });
  recorder.start();
  const interval = setInterval(() => {
    context.fillStyle = color;
    context.fillRect(0, 0, 160, 90);
  }, 100);
  setTimeout(() => { recorder.stop(); clearInterval(interval); stream.getTracks().forEach(track => track.stop()); }, 750);
  return blob;
}
const recorded = recordFrame('#527a5a');
const opts = new URLSearchParams(location.search);
const finishing = location.pathname.startsWith('/scan/') && opts.has('both') ? recordFrame('#915836') : null;
const clock = Date.now.bind(Date);
let offset = 0;
Date.now = () => clock() + offset;
const deadline = Date.now() + 120_000;
const display = { alias: 'TEST Alias', avatarKey: 'ungu', registerName: 'DO NOT SHOW', startDate: 'DO NOT SHOW' };
let releaseVideo: (() => void) | undefined;
Object.assign(window, { qrFixture: { calls, revoked, expire() { offset += 180_000; document.dispatchEvent(new Event('visibilitychange')); }, release() { releaseVideo?.(); } } });

window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href);
  if (url.origin !== 'https://worker.invalid') throw new Error('Unexpected fixture fetch');
  const body = JSON.parse(String(init?.body));
  calls.push({ path: url.pathname, body, method: init?.method, credentials: init?.credentials, referrerPolicy: init?.referrerPolicy, cache: init?.cache });
  if (url.pathname === '/qr-customer/lookup') {
    if (body.tailorToken === tailorToken) return Response.json({ kind: 'tailor', requiresProductQr: true, tailor: display, products: ['DO NOT SHOW'] });
    if (body.productToken === unavailableToken) return new Response('DO NOT SHOW', { status: 404 });
    if (body.productToken !== productToken) throw new Error('Unexpected fixture token');
    return Response.json({ kind: 'product', product: 'TEST Garment', color: 'Olive', size: 'M', tailor: opts.has('no-consent') ? null : display, serial: 'DO NOT SHOW', proofs: [
      { stage: 'sewing', playback: 'available', state: 'published', expiresAt: new Date(deadline).toISOString() },
      { stage: 'finishing', playback: opts.has('both') ? 'available' : 'unavailable', state: 'published', expiresAt: new Date(deadline).toISOString() },
    ] });
  }
  if (url.pathname !== '/qr-customer/video' || body.productToken !== productToken) throw new Error('Unexpected fixture request');
  if (opts.has('hold')) await new Promise<void>(resolve => { releaseVideo = resolve; });
  if (body.stage === 'finishing' && finishing) return new Response(await finishing, { headers: { 'Content-Type': 'video/webm' } });
  if (body.stage === 'finishing') return new Response('DO NOT SHOW', { status: 404 });
  return new Response(await recorded, { headers: { 'Content-Type': 'video/webm' } });
};
localStorage.setItem('theme', 'dark');
await import('../src/main.tsx');
