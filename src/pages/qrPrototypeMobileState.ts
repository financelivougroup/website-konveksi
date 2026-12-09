// Dev preview state only. Reloading the page restores the fixture.
export const qrPrototypeOrder = { id: 'PO-2026-0017', product: 'Soera Top', variant: 'G0005', color: 'Olive', size: 'M', labelDate: '14/10/2025 09:12' } as const;
export const qrPrototypeProducts = Array.from({ length: 8 }, (_, i) => `${qrPrototypeOrder.variant}-${String(i + 1).padStart(3, '0')}`);
export const qrPrototypeTailors = {
  'PNJ-01': { name: 'Penjahit Demo A', labelDate: '05/01/2025 08:00' },
  'PNJ-02': { name: 'Penjahit Demo B', labelDate: '20/05/2025 10:30' },
} as const;
export type QrTailorId = keyof typeof qrPrototypeTailors;
export const qrPrototypeStageLabels = { sewing: 'Selesai Jahit', kancing: 'Kancing', finishing: 'Finishing' } as const;
export type QrStage = keyof typeof qrPrototypeStageLabels;
export type QrPrototypeClip = Readonly<{ savedAt: string; durationSeconds: number }>;
export type QrPrototypeRecord = Readonly<{ tailorId: QrTailorId; sewing: QrPrototypeClip; kancing?: QrPrototypeClip; finishing?: QrPrototypeClip; published: boolean }>;
export type QrPrototypeSnapshot = Readonly<Partial<Record<string, QrPrototypeRecord>>>;
const seed: QrPrototypeSnapshot = Object.freeze({
  'G0005-001': { tailorId: 'PNJ-01', sewing: { savedAt: '2026-11-16T08:10:00+07:00', durationSeconds: 79 }, published: false },
  'G0005-005': { tailorId: 'PNJ-02', sewing: { savedAt: '2026-11-16T09:15:00+07:00', durationSeconds: 79 }, finishing: { savedAt: '2026-11-16T10:20:00+07:00', durationSeconds: 53 }, published: true },
});
let snapshot = seed;
const listeners = new Set<() => void>();
export const getQrPrototypeSnapshot = () => snapshot;
export function subscribeQrPrototype(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function replace(next: QrPrototypeSnapshot) {
  snapshot = Object.freeze(next);
  listeners.forEach((listener) => listener());
}
export const resetQrPrototype = () => replace(seed);
export function expectedQrTailor(serial: string): QrTailorId {
  return serial === 'G0005-003' || serial === 'G0005-005' ? 'PNJ-02' : 'PNJ-01';
}
export function qrProductScanIssue(serial: string, stage: QrStage) {
  if (!qrPrototypeProducts.includes(serial)) return 'Kode QR produk tidak dikenali.';
  const record = snapshot[serial];
  if (record?.[stage]) return `${serial} sudah tersimpan. Tidak dihitung ulang.`;
  if (stage !== 'sewing' && !record?.sewing) return `${serial} belum selesai jahit. Simpan Selesai Jahit dahulu.`;
  // The already-published fixture predates this station; keep it as-is.
  if (stage === 'kancing' && record?.finishing) return `${serial} sudah melewati Finishing. Kancing tidak dicatat ulang.`;
  if (stage === 'finishing' && !record?.kancing) return `${serial} belum melewati Kancing. Simpan Kancing dahulu.`;
  return undefined;
}
export function qrTailorScanIssue(serial: string, tailorId: QrTailorId) {
  const expected = snapshot[serial]?.tailorId ?? expectedQrTailor(serial);
  if (tailorId !== expected) return `Pasangan ditolak. ${serial} terdaftar pada ${qrPrototypeTailors[expected].name}.`;
  return undefined;
}
export function saveQrPrototype(serial: string, tailorId: QrTailorId, stage: QrStage, durationSeconds: number) {
  const issue = qrProductScanIssue(serial, stage) ?? qrTailorScanIssue(serial, tailorId);
  if (issue) return issue;
  const clip = { savedAt: new Date().toISOString(), durationSeconds };
  const record = snapshot[serial];
  if (record) replace({ ...snapshot, [serial]: { ...record, [stage]: clip } });
  else replace({ ...snapshot, [serial]: { tailorId, sewing: clip, published: false } });
  return undefined;
}
export function publishQrPrototype(serial: string) {
  const record = snapshot[serial];
  if (record?.finishing && !record.published) replace({ ...snapshot, [serial]: { ...record, published: true } });
}
