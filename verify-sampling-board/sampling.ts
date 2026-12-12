const params = new URLSearchParams(location.search);
const audit = { recordedBy: 'TEST', recordedAt: '2026-11-08', clientReportedDate: '2026-11-08', note: 'TEST fixture', evidenceRef: null };
const stages = ['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED'];
const items = stages.map((stage, i) => ({ id: `TEST-${i}`, sampleCode: `TEST-SMP-${i}`, clientId: '12', product: `TEST fixture product ${i}`, revision: 0, stage, activeAttemptId: i ? `attempt-${i}` : null, attempts: i ? [{ id: `attempt-${i}`, sequence: 1, stage, decision: { value: i === 1 ? 'REJECTED' : 'APPROVED', audit }, bomRevisions: [] }] : [] }));
export const list = async () => ({ data: { items: params.has('empty') ? [] : items, nextRequestId: null }, error: null });
export const get = async (id) => ({ data: items.find(item => item.id === id), error: null });
export class SamplingReadbackError extends Error {}
export const startAttempt = async () => ({ data: null, error: new Error('TEST ambiguous response') });
export const recoverOperation = async () => ({ data: null, error: new Error('TEST recovery unresolved') });
export const createRequest = startAttempt, recordDecision = startAttempt, saveBomDraft = startAttempt, confirmBom = startAttempt;
