import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  createEmptySamplingRequestDetails, defaultSamplingUnit, mapSamplingIssues, normalizeRequestDetails,
  normalizeSamplingDate, samplingErrorMessage, SAMPLING_UNIT_OPTIONS, todayIso, validateSamplingCreate,
  validateSamplingRequestDetails,
} from '../src/lib/samplingFormErrors.ts';

const details = (overrides: Record<string, unknown> = {}) => ({
  size: 'L', requestDate: '2026-12-09', materialSource: 'CLIENT',
  materials: [{ materialId: 'cotton', name: 'Cotton', category: 'Fabric', quantity: 2, unit: 'meter' }],
  additionalItems: '', ...overrides,
});

test('date input accepts ISO and both slash orders, and rejects impossible calendar days', () => {
  assert.equal(normalizeSamplingDate('2026-12-09'), '2026-12-09');
  assert.equal(normalizeSamplingDate(' 2026-1-5 '), '2026-01-05');
  assert.equal(normalizeSamplingDate('09/12/2026'), '2026-12-09');
  assert.equal(normalizeSamplingDate('25/12/2026'), '2026-12-25');
  assert.equal(normalizeSamplingDate('12/25/2026'), '2026-12-25');
  assert.equal(normalizeSamplingDate('9.12.2026'), '2026-12-09');
  assert.equal(normalizeSamplingDate('09-12-2026'), '2026-12-09');
  assert.equal(normalizeSamplingDate('2026-02-30'), null);
  assert.equal(normalizeSamplingDate('31/04/2026'), null);
  assert.equal(normalizeSamplingDate('kemarin'), null);
  assert.equal(normalizeSamplingDate(''), null);
  assert.equal(normalizeSamplingDate('   '), null);
});

test('today is the local calendar day and create draft seeds today plus meter', () => {
  assert.equal(todayIso(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
  const draft = createEmptySamplingRequestDetails(new Date(2026, 0, 5, 8, 0));
  assert.equal(draft.requestDate, '2026-01-05');
  assert.equal(draft.materialSource, 'CLIENT');
  assert.equal(draft.materials[0].unit, 'meter');
  assert.equal(draft.materials[0].name, '');
  assert.equal(defaultSamplingUnit('CLIENT'), 'meter');
  assert.equal(defaultSamplingUnit('KONVEKSI'), '');
  assert.deepEqual([...SAMPLING_UNIT_OPTIONS], ['meter', 'yard', 'kg', 'pcs', 'roll', 'lembar', 'pack']);
});

test('normalising a draft converts the date and copies lines without touching a typed unit', () => {
  const source = details({ requestDate: '25/12/2026' });
  const next = normalizeRequestDetails(source);
  assert.equal(next.requestDate, '2026-12-25');
  assert.equal(next.materials[0].unit, 'meter');
  assert.notEqual(next.materials, source.materials);
  assert.notEqual(next.materials[0], source.materials[0]);
  // An unparseable value stays verbatim so pre-flight can still explain what is wrong.
  assert.equal(normalizeRequestDetails(details({ requestDate: '31/04/2026' })).requestDate, '31/04/2026');
});

test('pre-flight lists every required field with a row-specific Indonesian message', () => {
  const issues = validateSamplingRequestDetails(details({
    size: '  ', requestDate: '',
    materials: [
      { materialId: '', name: '', category: '', quantity: 0, unit: '' },
      { materialId: 'x', name: 'Linen', category: 'Fabric', quantity: 0, unit: '' },
    ],
  }));
  assert.deepEqual(issues.map(issue => issue.message), [
    'Size wajib diisi',
    'Tanggal wajib diisi (format YYYY-MM-DD)',
    'Nama kain baris 1 belum diisi',
    'Kategori kain baris 1 belum diisi',
    'Jumlah kain baris 1 harus lebih dari 0',
    'Satuan kain baris 1 belum diisi',
    'Jumlah kain baris 2 harus lebih dari 0',
    'Satuan kain baris 2 belum diisi',
  ]);
  assert.deepEqual(issues.map(issue => issue.path).slice(0, 4), ['size', 'requestDate', 'materials[0].name', 'materials[0].category']);
  assert.deepEqual(validateSamplingRequestDetails(details({ requestDate: 'kemarin' })).map(issue => issue.message), ['Tanggal request tidak valid (YYYY-MM-DD)']);
  assert.deepEqual(validateSamplingRequestDetails(details({ materials: [] })).map(issue => issue.message), ['Minimal satu material kain wajib diisi']);
  assert.deepEqual(validateSamplingRequestDetails(details()), []);
});

test('create pre-flight adds product and client before the detail rows', () => {
  const issues = validateSamplingCreate({ product: ' ', clientId: '', details: details({ size: '' }) });
  assert.deepEqual(issues.map(issue => issue.message), ['Nama produk wajib diisi', 'Client wajib dipilih', 'Size wajib diisi']);
  assert.deepEqual(validateSamplingCreate({ product: 'Kaos', clientId: '12', details: details() }), []);
});

/** Mirrors the service contract closely enough to produce real Zod v4 issues. */
const serviceSchema = z.strictObject({
  size: z.string().refine(value => value.trim().length > 0),
  requestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }),
  materialSource: z.enum(['CLIENT', 'KONVEKSI']),
  materials: z.array(z.strictObject({
    materialId: z.string().refine(value => value.trim().length > 0),
    name: z.string().refine(value => value.trim().length > 0),
    category: z.string().refine(value => value.trim().length > 0),
    quantity: z.number().finite().positive(),
    unit: z.string().refine(value => value.trim().length > 0),
  })).nonempty(),
  additionalItems: z.string(),
});

test('a real ZodError maps to Indonesian sentences without the raw JSON payload', () => {
  const parsed = serviceSchema.safeParse(details({ requestDate: '09/12/2026', materials: [{ materialId: 'x', name: 'Cotton', category: '', quantity: 0, unit: '' }] }));
  assert.equal(parsed.success, false);
  if (parsed.success) return;
  const messages = mapSamplingIssues(parsed.error);
  assert.deepEqual(messages.sort(), [
    'Jumlah kain baris 1 harus lebih dari 0',
    'Kategori kain baris 1 belum diisi',
    'Satuan kain baris 1 belum diisi',
    'Tanggal request tidak valid (YYYY-MM-DD)',
  ].sort());
  const text = samplingErrorMessage(parsed.error);
  assert.ok(text.includes('Tanggal request tidak valid'));
  for (const forbidden of ['invalid_format', 'origin', 'code', '[{', '\\"']) assert.equal(text.includes(forbidden), false, forbidden);
});

test('the serialised Zod message that the service throws is parsed, not printed', () => {
  const parsed = serviceSchema.safeParse(details({ materials: [{ materialId: 'x', name: 'Cotton', category: 'Fabric', quantity: 2, unit: '' }] }));
  assert.equal(parsed.success, false);
  if (parsed.success) return;
  const serviceStyleError = new Error(parsed.error.message);
  assert.ok(serviceStyleError.message.startsWith('['), 'Zod v4 message is JSON');
  assert.deepEqual(mapSamplingIssues(serviceStyleError), ['Satuan kain baris 1 belum diisi']);
  const text = samplingErrorMessage(serviceStyleError);
  assert.equal(text, 'Satuan kain baris 1 belum diisi');
  assert.equal(text.includes('['), false);
});

test('unknown issue paths keep the field path and never expose the schema message', () => {
  const issues = [
    { path: ['materials', 1, 'unit'], code: 'custom', message: 'Invalid input: expected string, received undefined' },
    { path: ['additionalItems'], code: 'invalid_type', message: 'Invalid input' },
  ];
  assert.deepEqual(mapSamplingIssues(issues), ['Satuan kain baris 2 belum diisi', 'Field additionalItems tidak valid.']);
  assert.deepEqual(mapSamplingIssues({ issues }), ['Satuan kain baris 2 belum diisi', 'Field additionalItems tidak valid.']);
  assert.deepEqual(mapSamplingIssues([{ path: [], code: 'custom', message: 'x' }]), ['Data request tidak valid.']);
  // Repeats collapse into one sentence.
  assert.deepEqual(mapSamplingIssues([issues[0], issues[0]]), ['Satuan kain baris 2 belum diisi']);
});

test('non-validation errors keep their human message; JSON dumps become a fallback', () => {
  assert.equal(samplingErrorMessage(new Error('create response lost')), 'create response lost');
  assert.equal(samplingErrorMessage({ message: 'permission denied for table sampling', code: '42501' }), 'permission denied for table sampling');
  // A JSON object that is not a Zod issue list is hidden.
  assert.equal(samplingErrorMessage(new Error(JSON.stringify({ actionKey: 'abc', requestDetails: { size: 'L' } }))), 'Operasi gagal tanpa detail.');
  assert.equal(samplingErrorMessage('[1,2,3]'), 'Operasi gagal tanpa detail.');
  assert.equal(samplingErrorMessage({ code: 'PGRST301' }), 'Operasi gagal (kode PGRST301).');
  assert.equal(samplingErrorMessage(undefined), 'Operasi gagal tanpa detail.');
  // A reused attempt id surfaces a 23505 duplicate-key error; never show the raw SQLSTATE text.
  assert.equal(samplingErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint' }), 'Data duplikat: ID attempt atau material sudah dipakai. Muat ulang data lalu coba lagi.');
  assert.equal(samplingErrorMessage({ code: 'P0001', details: 'STALE_REVISION', message: 'stale' }), 'Data sudah berubah. Muat ulang data sebelum mencoba lagi.');
  assert.deepEqual(mapSamplingIssues(new Error('plain failure')), []);
});
