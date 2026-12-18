import type { Design } from './designRegister';
import type { SamplingRequest } from '../types/sampling';
import { samplingProductCode } from './sampling.ts';

export function designCode(code: string) {
  return samplingProductCode(code.trim().toUpperCase().replace(/^AD_/, 'SMPL_'));
}

function productKey(name: string) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function registeredDesign(rows: Design[], request: Pick<SamplingRequest, 'clientId' | 'sampleCode'>) {
  const code = designCode(request.sampleCode);
  return rows.find(row => String(row.clientId) === request.clientId && designCode(row.sampleCode) === code);
}

// A typed name may resolve a preview, but never selects another request's reviews.
export function createDesignPreview(rows: Design[], requests: SamplingRequest[], clientId: string, product: string, selected?: Design | SamplingRequest) {
  const key = productKey(product);
  const match = selected ?? rows.find(row => String(row.clientId) === clientId && productKey(row.product) === key)
    ?? requests.find(row => row.clientId === clientId && productKey(row.product) === key);
  if (!key || !match) return { version: 1 };
  const code = designCode(match.sampleCode);
  const history = requests.filter(row => row.clientId === clientId && designCode(row.sampleCode) === code);
  const register = 'attempts' in match ? registeredDesign(rows, match) : match;
  let version = 1;
  let latest = -1;
  for (const row of history) {
    for (const attempt of row.attempts) {
      if (attempt.designVersion == null) continue;
      const suffix = /_AT-(\d+)$/.exec(attempt.sampleCode ?? row.sampleCode);
      const order = suffix ? Number(suffix[1]) : attempt.sequence;
      if (order >= latest) { latest = order; version = attempt.designVersion; }
    }
  }
  return { register, version, legacy: 'attempts' in match ? match : history.find(row => row.requestDetails?.designPhoto) };
}
