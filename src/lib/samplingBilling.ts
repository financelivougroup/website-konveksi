import type { SamplingBillingCandidate, SamplingInvoiceDraft } from '../types/samplingBilling.ts';

export function buildSamplingInvoiceDraft(candidates: readonly SamplingBillingCandidate[]): SamplingInvoiceDraft {
  if (candidates.length === 0) throw new Error('Pilih minimal satu attempt.');
  const ids = new Set<string>();
  let totalRupiah = 0;
  for (const candidate of candidates) {
    if (![candidate.attemptId, candidate.requestId, candidate.sampleCode, candidate.clientId].every(value => typeof value === 'string' && value.trim())) {
      throw new Error('Identitas attempt, request, kode sample dan client wajib diisi.');
    }
    if (ids.has(candidate.attemptId)) throw new Error('Attempt duplikat tidak diperbolehkan.');
    ids.add(candidate.attemptId);
    if (candidate.billed !== false) throw new Error('Attempt sudah ditagih atau status penagihan belum diketahui.');
    if (candidate.clientId !== candidates[0].clientId) throw new Error('Semua attempt harus milik client yang sama.');
    if (!Number.isSafeInteger(candidate.amountRupiah) || candidate.amountRupiah <= 0) throw new Error('Nominal rupiah harus bilangan bulat positif yang aman.');
    totalRupiah += candidate.amountRupiah;
    if (!Number.isSafeInteger(totalRupiah)) throw new Error('Total melebihi batas nominal yang aman.');
  }
  return {
    clientId: candidates[0].clientId,
    items: candidates.map(({ attemptId, requestId, sampleCode, amountRupiah }) => ({ attemptId, requestId, sampleCode, amountRupiah })),
    totalRupiah,
  };
}
