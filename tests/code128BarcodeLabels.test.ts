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

test('label bottom text builders (no printed title on tailor or product labels)', () => {
  const tailorSource = readFileSync(new URL('../src/components/Contact/QrTailorAdmin.tsx', import.meta.url), 'utf8');
  const productSource = readFileSync(new URL('../src/components/Production/QrCuttingAdmin.tsx', import.meta.url), 'utf8');
  // Tailor labels are QR + bottom name only: no top title is installed.
  assert.doesNotMatch(tailorSource, /title: 'Penjahit'/);
  assert.match(tailorSource, /tailorLabelDisplayName/);
  assert.match(tailorSource, /bottom: tailorLabelDisplayName\(identity\.tailorId, identity\.name\)/);
  assert.match(tailorSource, /bottom: tailorLabelDisplayName\(latest\.tailorId, latest\.name\)/);
  // Honorific bottom-name fixture for the printed tailor label.
  assert.equal(tailorLabelDisplayName(1, 'Arief Budiman'), 'Pak Arief');
  assert.doesNotMatch(productSource, /title: 'Produk'/);
  assert.doesNotMatch(productSource, /'Produk'/);
  assert.match(productSource, /productLabelBottomText/);
  assert.equal(productLabelBottomText('Gena Pants', 'Hitam', 'XL'), 'Gena Pants | Hitam XL');
  assert.equal(productLabelBottomText('Gena Pants', null, null), 'Gena Pants');
  assert.equal(productLabelBottomText('Gena Pants', 'Hitam', null), 'Gena Pants | Hitam');
  assert.equal(productLabelBottomText('Gena Pants', null, 'XL'), 'Gena Pants | XL');
  assert.equal(productLabelBottomText('Rhea Top', 'Midnight Black', 'S/M'), 'Rhea Top | Midnight Black S/M');
});

test('printed label renders QR only; internal KONVEKSI payload stays in the parser (no bar render, code128 service kept)', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  // No Code-128 rendering path remains in the printable label component.
  assert.doesNotMatch(printable, /code128Widths/);
  assert.doesNotMatch(printable, /data-label-code128/);
  assert.doesNotMatch(printable, /encodeBarcodeLabel/);
  assert.doesNotMatch(printable, /function BarcodeGraphic/);
  // QR-only renders: browser /scan QR via runtime origin, no-window QR fallback of internal payload.
  assert.match(printable, /function QrOnlyGraphic/);
  assert.match(printable, /printedLabelEncoding/);
  assert.match(printable, /window\.location\.origin/);
  assert.match(printable, /qrLabelPayload\(item\.kind, item\.token\)/);
  assert.match(printable, /aria-label=\{`QR \$\{item\.code\}`\}/);
  assert.doesNotMatch(printable, /client_production|batchCode|product_note/);
});

test('only product print sheets break between consecutive labels on 50 × 20 mm thermal stickers', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  const productPrint = printable.match(/sheet\.every\(item => item\.kind === 'product'\) && <style media="print">\{`([\s\S]*?)`\}<\/style>/)?.[1];
  assert.ok(productPrint);
  assert.match(productPrint, /\[data-qr-admin-print\] > div\s*\{\s*display: block;/);
  assert.match(productPrint, /\[data-barcode-label\] \+ \[data-barcode-label\]\s*\{\s*break-before: page;/);
  assert.match(productPrint, /@page \{ size: 50mm 20mm; margin: 0; \}/);
  assert.doesNotMatch(productPrint, /break-after:/);
  assert.match(printable, /h-\[20mm\] w-\[50mm\]/);
  assert.match(printable, /item\.kind === 'product' \? ThermalProductLabel : QrOnlyGraphic/);
  assert.match(printable, /className="grid grid-cols-3 gap-2"/);
});

test('user removals: helper texts gone, product small code gone, bottom typography', () => {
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
  // Equal typography + vertical centering kept (bottom-only text line).
  assert.match(printable, /justify-center/);
  assert.match(printable, /className="max-w-full break-words text-xs font-bold leading-tight">\{bottom\}</);
  // Tailor fallback (bottom = code when bottom absent) kept.
  assert.match(printable, /item\.bottom \?\? item\.code/);
  // Kept positives.
  assert.match(cutting, /batchCode/);
  assert.match(cutting, /Cetak semua label/);
  assert.match(tailor, /Jumlah stiker/);
  assert.match(tailor, /Avatar/);
});

test('redesign: square QR only (no bar strip, no top title), bottom below — tailor and product labels have no title', () => {
  const printable = readFileSync(new URL('../src/components/Production/QrPrintableLabel.tsx', import.meta.url), 'utf8');
  const cutting = readFileSync(new URL('../src/components/Production/QrCuttingAdmin.tsx', import.meta.url), 'utf8');
  const tailor = readFileSync(new URL('../src/components/Contact/QrTailorAdmin.tsx', import.meta.url), 'utf8');
  // No strip/bar graphic anywhere in the printable label or its print CSS.
  assert.doesNotMatch(printable, /data-label-code128/);
  assert.doesNotMatch(printable, /preserveAspectRatio="none"/);
  assert.doesNotMatch(printable, /Barcode \$\{item\.code\}/);
  // Square QR present, never stretched (its tag carries no preserveAspectRatio).
  assert.match(printable, /data-label-qr/);
  assert.match(printable, /aria-label=\{`QR \$\{item\.code\}`\}/);
  assert.match(printable, /size-20 shrink-0/);
  const qrTag = printable.slice(printable.indexOf('data-label-qr'));
  const qrTagEnd = qrTag.indexOf('>');
  assert.ok(qrTagEnd > 0);
  assert.doesNotMatch(qrTag.slice(0, qrTagEnd), /preserveAspectRatio/);
  // No top title render at all in QrOnlyGraphic: QR first, bottom below.
  const chunk = printable.slice(printable.indexOf('function QrOnlyGraphic'), printable.indexOf('function LabelGraphic'));
  assert.doesNotMatch(chunk, /item\.title/);
  assert.doesNotMatch(chunk, /\{item\.title\}/);
  assert.doesNotMatch(printable, /title\?: string/);
  const qrIdx = chunk.indexOf('data-label-qr');
  const bottomIdx = chunk.indexOf('{bottom}');
  assert.ok(qrIdx >= 0 && bottomIdx > qrIdx,
    'square QR, bottom name below, no top title');
  // QR centered in the landscape card.
  assert.match(chunk, /items-center justify-center/);
  // Tailor: no printed title at all, bottom honorific name kept. Product: no printed title.
  assert.doesNotMatch(tailor, /title: 'Penjahit'/);
  assert.match(tailor, /bottom: tailorLabelDisplayName\(identity\.tailorId, identity\.name\)/);
  assert.equal(tailorLabelDisplayName(1, 'Arief Budiman'), 'Pak Arief');
  assert.doesNotMatch(cutting, /title: 'Produk'/);
  assert.match(cutting, /productLabelBottomText/);
  // Shared URL / matrix + old internal payload still parse (printed old labels stay scannable).
  const origin = 'http://100.109.148.58:5173';
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const url = publicScanUrl(origin, token);
  const encoding = printedLabelEncoding('product', token, origin);
  assert.equal(encoding.graphic, 'qr');
  if (encoding.graphic !== 'qr') assert.fail('expected qr graphic');
  assert.equal(encoding.url, url);
  const matrix = encodeQrMatrix(url);
  assert.deepEqual(matrix, encoding.matrix);
  assert.deepEqual(parseQrLabelPayload(url), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('product', token)), { kind: 'product', token });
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
