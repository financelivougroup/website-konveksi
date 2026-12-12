import type { DiscussionStage, ProductionDiscussion } from '../types/pipeline.ts';

export interface DraftMessage {
  id: string;
  body: string;
  author: string;
  authorRole: string | null;
  stage: DiscussionStage;
}
export type DiscussionInsert = DraftMessage & { productNote: string };

/** Local-only identity: getRandomValues also works on non-secure HTTP origins. */
export function createDraftDiscussionId(): string {
  return `DSC-${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Insert-only recovery: an ambiguous response is not permission to overwrite. */
export async function confirmDiscussionInsert(
  input: DiscussionInsert,
  insert: () => Promise<ProductionDiscussion>,
  read: () => Promise<ProductionDiscussion | null>,
): Promise<ProductionDiscussion> {
  try { return await insert(); }
  catch (failure) {
    const existing = await read();
    if (!existing) throw failure;
    if (existing.id !== input.id || existing.productNote !== input.productNote ||
        existing.body !== input.body.trim() || existing.author !== input.author ||
        existing.authorRole !== input.authorRole || existing.stage !== input.stage) {
      throw new Error('Discussion message ID collision; existing message does not match.');
    }
    return existing;
  }
}

/** One instance per creation session. Preview codes are deliberately not accepted. */
export class DraftDiscussionQueue {
  pending: DraftMessage[] = [];
  sent: DraftMessage[] = [];
  productNote: string | null = null;
  error: string | null = null;
  private running: Promise<void> | null = null;
  private send: (input: DiscussionInsert) => Promise<unknown>;
  constructor(send: (input: DiscussionInsert) => Promise<unknown>) { this.send = send; }
  enqueue(message: DraftMessage) {
    if (!message.body.trim() || [...this.pending, ...this.sent].some(item => item.id === message.id)) return;
    this.pending = [...this.pending, { ...message, body: message.body.trim() }];
  }
  bind(actualProductionCode: string) {
    if (!actualProductionCode.trim()) throw new Error('Saved production code is required.');
    if (this.productNote && this.productNote !== actualProductionCode) throw new Error('Creation session is already bound.');
    this.productNote = actualProductionCode;
  }
  flush(): Promise<void> {
    if (this.running) return this.running;
    if (!this.productNote) return Promise.resolve();
    this.running = this.drain().finally(() => { this.running = null; });
    return this.running;
  }
  private async drain() {
    this.error = null;
    while (this.pending.length && this.productNote) {
      const message = this.pending[0];
      try { await this.send({ ...message, productNote: this.productNote }); }
      catch (failure) { this.error = failure instanceof Error ? failure.message : 'Pesan gagal dikirim.'; return; }
      this.sent = [...this.sent, message];
      this.pending = this.pending.filter(item => item.id !== message.id);
    }
  }
}
