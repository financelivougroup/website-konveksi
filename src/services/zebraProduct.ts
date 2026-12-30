import { encodeQrMatrix } from './qrLabelGraphic.ts';

// One bit per dot: rasterize locally, never interpolate user text into printer commands.
export function rasterZpl(url: string, caption: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 160;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Tidak dapat menyiapkan stiker.');
  const qr = encodeQrMatrix(url);
  const scale = Math.floor(135 / qr.extent);
  if (scale < 2) throw new Error('QR terlalu padat untuk ZD230.');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 400, 160);
  ctx.fillStyle = '#000';
  ctx.save();
  ctx.translate(Math.floor((400 - scale * qr.extent) / 2), Math.floor((135 - scale * qr.extent) / 2));
  ctx.scale(scale, scale);
  ctx.fill(new Path2D(qr.path));
  ctx.restore();
  ctx.textAlign = 'center'; ctx.font = 'bold 19px Arial, sans-serif';
  ctx.fillText(caption, 200, 150, 370);
  const pixels = ctx.getImageData(0, 0, 400, 160).data;
  let hex = '';
  for (let i = 0; i < pixels.length; i += 32) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = byte * 2 + Number(pixels[i + j * 4] < 150);
    hex += byte.toString(16).padStart(2, '0');
  }
  return `^XA^PW400^LL160^LH0,0^FO0,0^GFA,8000,8000,50,${hex.toUpperCase()}^FS^PQ1^XZ\n`;
}

// Only discover locally; never retry writes automatically (duplicate physical labels).
export async function sendZebra(labels: { url: string; caption: string }[]) {
  let target: { base: string; device: { name: string; uid: string } } | undefined;
  for (const base of ['https://localhost:9101/', 'http://localhost:9100/']) {
    try {
      const res = await fetch(base + 'available', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(9000) });
      if (!res.ok) continue;
      const devices = (await res.json())?.printer;
      if (!Array.isArray(devices)) continue;
      const matches = devices.filter(d => typeof d?.uid === 'string' && typeof d?.name === 'string' && /ZD230/i.test(d.name));
      if (matches.length !== 1) throw new RangeError('Hubungkan satu Zebra ZD230 di Browser Print.');
      target = { base, device: matches[0] }; break;
    } catch (e) { if (e instanceof RangeError) throw e; }
  }
  if (!target) throw new Error('Buka Zebra Browser Print di komputer printer dan izinkan akses lokal, atau gunakan PDF.');
  if (!window.confirm(`Kirim ${labels.length} stiker ke ${target.device.name}?`)) return '';
  const { device, base } = target;
  let sent = 0;
  for (let i = 0; i < labels.length; i += 10) {
    const group = labels.slice(i, i + 10);
    const data = group.map(l => rasterZpl(l.url, l.caption)).join('');
    const res = await fetch(base + 'write', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ device, data }) }).catch(() => null);
    if (!res?.ok) throw new Error(`${sent} stiker sudah dikirim. Periksa antrean Zebra sebelum mengulang.`);
    sent += group.length;
  }
  return `${sent} stiker dikirim ke Zebra Browser Print. Periksa hasil cetak.`;
}
