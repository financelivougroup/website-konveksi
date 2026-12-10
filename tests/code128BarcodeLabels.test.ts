import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { code128ModuleCount, code128Widths, encodeCode128 } from '../src/services/code128.ts';
import { productLabelBottomText, qrLabelPayload, tailorLabelDisplayName } from '../src/services/qrLabels.ts';
import { readOperatorScan } from '../src/services/qrOperator.ts';
import { encodeQrMatrix, printedLabelEncoding, publicScanUrl } from '../src/services/qrLabelGraphic.ts';
import { parseQrLabelPayload } from '../src/services/qrLabels.ts';

test('Code128 tailor payload from parent verification is 651 modules including quiet zones', () => {
  const payload = 'KONVEKSI:QR:1:TAILOR:D93601A8-CFA2-4EF7-98B8-0789840FC8AF';
  assert.equal(code128ModuleCount(payload), 651);
  // 10-module quiet zone each side in the printed SVG.
  assert.equal(code128Widths(payload).reduce((a, b) => a + b, 0) + 20, 671);
});

test('Code128 short payload hand-computed checksum (AB12)', () => {
  // Start B=104; A=33, B=34, '1'=17, '2'=18 (subset B: charCode-32).
  // Checksum = 104 + 33*1 + 34*2 + 17*3 + 18*4 = 104+33+68+51+72 = 328; 328 mod 103 = 19.
  assert.deepEqual(encodeCode128('AB12'), { widths: [104, 33, 34, 17, 18, 19], checksum: 19, start: 104 });
});

test('Code128 rejects empty and non-printable input', () => {
  assert.throws(() => encodeCode128(''), /CODE128_EMPTY/);
  assert.throws(() => encodeCode128('héllo'), /CODE128_UNSUPPORTED_CHAR/);
  assert.throws(() => code128Widths('A\tB'), /CODE128_UNSUPPORTED_CHAR/);
});

test('tailor honorific map: Pak Arief (1), Bu Suwati (2), plain Ince (5), unknowns plain', () => {
  assert.equal(tailorLabelDisplayName(1, 'Arief Budiman'), 'Pak Arief');
  assert.equal(tailorLabelDisplayName(2, 'Suwati'), 'Bu Suwati');
  assert.equal(tailorLabelDisplayName(3, 'Asmeriani Buulolo'), 'Bu Asmeriani');
  assert.equal(tailorLabelDisplayName(4, 'Fajar Budiman'), 'Pak Fajar');
  assert.equal(tailorLabelDisplayName(5, 'Ince'), 'Ince');
  assert.equal(tailorLabelDisplayName(6, 'Umul Munfaridah'), 'Bu Umul');
  assert.equal(tailorLabelDisplayName(7, 'Iman'), 'Pak Iman');
  assert.equal(tailorLabelDisplayName(99, 'Someone Else'), 'Someone');
  assert.equal(tailorLabelDisplayName(1, '  Arief   Budiman '), 'Pak Arief');
});

test('label titles and bottom text builders (Penjahit/Produk)', () => {
  const tailorSource = readFileSync(new URL('../src/components/Contact/QrTailorAdmin.tsx', import.meta.url), 'utf8');
  const productSource = readFileSync(new URL('../src/components/Production/QrCuttingAdmin.tsx', import.meta.url), 'utf8');
  assert.match(tailorSource, /title: 'Penjahit'/);
  assert.match(tailorSource, /tailorLabelDisplayName/);
  assert.match(productSource, /title: 'Produk'/);
  assert.match(productSource, /productLabelBottomText/);
  assert.equal(productLabelBottomText('Gena Pants', 'Hitam', 'XL'), 'Gena Pants Hitam XL');
  assert.equal(productLabelBottomText('Gena Pants', null, null), 'Gena Pants');
  assert.equal(productLabelBottomText('Gena Pants', 'Hitam', null), 'Gena Pants Hitam');
});

test('printed label uses the internal KONVEKSI payload only via the Code-128 fallback (browser prints the /scan QR)', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  // Code-128 encoder kept exported for compatibility/tests.
  assert.match(printable, /export function encodeBarcodeLabel/);
  assert.match(printable, /qrLabelPayload\(item\.kind, item\.token\)/);
  assert.match(printable, /code128Widths/);
  // Browser path renders the native-camera QR from the runtime origin.
  assert.match(printable, /printedLabelEncoding/);
  assert.match(printable, /window\.location\.origin/);
  assert.match(printable, /aria-label=\{`QR \$\{item\.code\}`\}/);
  assert.doesNotMatch(printable, /client_production|batchCode|product_note/);
});

test('user removals: helper texts gone, product small code gone, bottom matches title typography', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  const cutting = readFileSync(new URL('../src/components/Production/QrCuttingAdmin.tsx', import.meta.url), 'utf8');
  const tailor = readFileSync(new URL('../src/components/Contact/QrTailorAdmin.tsx', import.meta.url), 'utf8');
  // Removed explanatory / range / date helpers.
  assert.doesNotMatch(cutting, /Label QR internal/);
  assert.doesNotMatch(cutting, /DialogDescription/);
  assert.doesNotMatch(cutting, /sampai/);
  assert.doesNotMatch(cutting, /Label dibuat/);
  assert.doesNotMatch(tailor, /Kode penjahit/);
  assert.doesNotMatch(tailor, /qr-tailor-code/);
  assert.doesNotMatch(tailor, /Label dibuat/);
  // Removed product small code line (9px slate) and old bottom size/weight.
  assert.doesNotMatch(printable, /text-\[9px\]/);
  assert.doesNotMatch(printable, /kind === 'product' && <p/);
  assert.doesNotMatch(printable, /text-\[11px\] font-medium/);
  // Equal typography + vertical centering kept.
  assert.match(printable, /justify-center/);
  const titleClass = /className="([^"]*text-xs font-bold leading-tight[^"]*)"/.exec(printable)?.[1];
  assert.ok(titleClass);
  const bottomClass = /className="([^"]*text-xs font-bold leading-tight[^"]*)">\{bottom\}</.exec(printable)?.[1];
  assert.equal(bottomClass, titleClass);
  // Tailor fallback (bottom = code when bottom absent) kept.
  assert.match(printable, /item\.bottom \?\? item\.code/);
  // Kept positives.
  assert.match(cutting, /batchCode/);
  assert.match(cutting, /Cetak semua label/);
  assert.match(tailor, /Jumlah stiker/);
  assert.match(tailor, /Avatar/);
});

test('browser label prototype: Code-128 left + square QR right, both encoding the same /scan URL, title above, bottom below', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  // Both graphics present with their data hooks and aria-labels.
  assert.match(printable, /data-label-code128/);
  assert.match(printable, /data-label-qr/);
  assert.match(printable, /aria-label=\{`Barcode \$\{item\.code\}`\}/);
  assert.match(printable, /aria-label=\{`QR \$\{item\.code\}`\}/);
  assert.match(printable, /size-20 shrink-0/);
  assert.match(printable, /h-16 w-full min-w-0/);
  // QR svg never stretches: its tag slice must not carry preserveAspectRatio.
  const qrTag = printable.slice(printable.indexOf('data-label-qr'));
  const qrTagEnd = qrTag.indexOf('>');
  assert.ok(qrTagEnd > 0);
  assert.doesNotMatch(qrTag.slice(0, qrTagEnd), /preserveAspectRatio/);
  // Order in the dual-code component: title, code row, bottom.
  const dual = printable.slice(printable.indexOf('function DualCodeGraphic'));
  const dualEnd = dual.indexOf('function BarcodeGraphic');
  const chunk = dual.slice(0, dualEnd);
  const titleIdx = chunk.indexOf('{item.title}');
  const code128Idx = chunk.indexOf('data-label-code128');
  const qrIdx = chunk.indexOf('data-label-qr');
  const bottomIdx = chunk.indexOf('{bottom}');
  assert.ok(titleIdx >= 0 && code128Idx > titleIdx && qrIdx > code128Idx && bottomIdx > qrIdx,
    'title above code row (Code-128 left, QR right), bottom below');
  // No-window fallback still renders the old single BarcodeGraphic untouched.
  assert.match(printable, /function BarcodeGraphic/);
  assert.match(printable, /return <BarcodeGraphic item=\{item\} encoded=\{encoded\} \/>/);
  // Both encoders receive the identical /scan URL string.
  const origin = 'http://100.109.148.58:5173';
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const url = publicScanUrl(origin, token);
  const encoding = printedLabelEncoding('product', token, origin);
  assert.equal(encoding.graphic, 'qr');
  if (encoding.graphic !== 'qr') assert.fail('expected qr graphic');
  assert.equal(encoding.url, url);
  // QR matrix derives from the same string; barcode widths derive from it too.
  const matrix = encodeQrMatrix(url);
  assert.deepEqual(matrix, encoding.matrix);
  assert.equal(code128Widths(url).reduce((a, b) => a + b, 0) + 20 > 0, true);
  // The shared URL parses back as a product label.
  assert.deepEqual(parseQrLabelPayload(url), { kind: 'product', token });
});

test('qrFrameReader requests qr_code and code_128', () => {
  const media = readFileSync(new URL('../src/lib/qrOperatorMedia.ts', import.meta.url), 'utf8');
  assert.match(media, /'qr_code', 'code_128'/);
  assert.match(media, /getSupportedFormats/);
  // jsQR fallback retained for QR codes.
  assert.match(media, /jsqr/);
});

test('manual paste of Code128-decoded payload still parses via readOperatorScan', () => {
  const token = 'd93601a8-cfa2-4ef7-98b8-0789840fc8af';
  const payload = qrLabelPayload('tailor', token);
  assert.equal(payload, 'KONVEKSI:QR:1:TAILOR:D93601A8-CFA2-4EF7-98B8-0789840FC8AF');
  assert.equal(readOperatorScan(payload, 'tailor'), token);
  assert.equal(readOperatorScan(payload, 'product'), null);
});
