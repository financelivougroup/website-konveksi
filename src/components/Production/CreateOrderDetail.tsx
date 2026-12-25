import { useEffect, useRef, useState } from 'react';
import { MessageCircleMore, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { OrderEntryDialog, type OrderPresentationSnapshot } from '@/components/OrderEntry/OrderEntryDialog';
import { KanbanCardDetail } from '@/components/Production/KanbanCardDetail';
import { LifecycleStepper } from '@/components/Production/LifecycleStepper';
import { createDraftDiscussionId, DraftDiscussionQueue } from '@/lib/draftDiscussion';
import { create } from '@/services/productionDiscussions';
import * as productionOrders from '@/services/productionOrders';
import type { OrderEntryDetail } from '@/types/pipeline';

/** Session-owned local discussion. No discussion IO exists until onPersisted. */
export function CreateOrderDetail({ actor, authorRole, onClose, onStartProduction, onSaved }: {
  actor: string;
  authorRole: string | null;
  onClose: () => void;
  onStartProduction: (detail: OrderEntryDetail) => Promise<void>;
  onSaved: (detail: OrderEntryDetail, warning: string | null) => void;
}) {
  const [presentation, setPresentation] = useState<OrderPresentationSnapshot>({ product: '', brand: '', productionCode: '', clientProductionCode: '', displayedPhotoUrl: null });
  const [discussionOpen, setDiscussionOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const draftRef = useRef('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [saved, setSaved] = useState<OrderEntryDetail | null>(null);
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const mounted = useRef(true);
  const refreshRequest = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [, render] = useState(0);
  const [queue] = useState(() => new DraftDiscussionQueue(async input => {
    const result = await create(input);
    if (result.error || !result.data) throw result.error ?? new Error('Pesan gagal dikirim.');
  }));
  const refresh = () => render(value => value + 1);
  async function flush() {
    setBusy(true);
    try { await queue.flush(); } finally { setBusy(false); refresh(); }
  }
  function send() {
    const body = draftRef.current.trim();
    if (!body) return;
    // Clear synchronously: keyboard + click in the same render cannot enqueue twice.
    draftRef.current = '';
    setDraft('');
    queue.enqueue({ id: createDraftDiscussionId(), body, author: actor, authorRole, stage: 'general' });
    refresh();
    if (queue.productNote) void flush();
  }
  function requestClose() {
    if (formBusy) return;
    if (queue.pending.length || draftRef.current.trim() || busy) setConfirmClose(true);
    else onClose();
  }
  const discussion = <div id="kanban-discussion-panel" className="flex h-full min-h-0 flex-col">
    <div className="flex items-center justify-between border-b p-3"><h3 className="text-xs font-semibold">Diskusi</h3><Button variant="ghost" size="icon" aria-label="Tutup panel diskusi" onClick={() => setDiscussionOpen(false)}><X className="h-4 w-4" /></Button></div>
    <p className="px-4 py-2 text-xs text-muted-foreground">{queue.productNote ? 'Pesan terhubung ke order tersimpan.' : 'Pesan lokal — menunggu order disimpan. Belum terkirim ke server.'}</p>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      {[...queue.sent, ...queue.pending].map(message => <div key={message.id} className="rounded-lg border bg-muted/40 p-3 text-xs"><p className="font-semibold">{message.author}</p><p className="whitespace-pre-wrap break-words py-1">{message.body}</p><p className="text-muted-foreground">{queue.pending.includes(message) ? queue.productNote ? 'Menunggu pengiriman' : 'Menunggu order disimpan' : 'Terkirim'}</p></div>)}
    </div>
    <div className="space-y-2 border-t p-3">
      {queue.error && <div role="alert" className="text-xs text-destructive">{queue.error}<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void flush()}>Coba kirim lagi</Button></div>}
      <Textarea aria-label="Tulis pesan diskusi" placeholder="Tulis diskusi untuk kartu ini…" value={draft} onChange={event => { draftRef.current = event.target.value; setDraft(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} />
      <Button type="button" size="sm" disabled={!draft.trim()} onClick={send}>Kirim</Button>
    </div>
  </div>;
  const discussionButton = <Button variant="outline" size="icon" className="h-8 w-8" aria-label={discussionOpen ? 'Sembunyikan diskusi' : 'Buka diskusi'} aria-pressed={discussionOpen} aria-controls="kanban-discussion-panel" onClick={() => setDiscussionOpen(value => !value)}><MessageCircleMore className="h-4 w-4" /></Button>;
  const orderEntry = <OrderEntryDialog key={complete ? saved?.id : 'creation-session'} embedded open mode={complete ? 'edit' : 'create'} orderId={complete ? saved?.id : null} actor={actor}
    onPresentationChange={setPresentation} onOpenChange={open => { if (!open) requestClose(); }}
    onBusyChange={setFormBusy}
    onPersisted={detail => { queue.bind(detail.productionCode); setSaved(detail); void flush(); }}
    onStartProduction={onStartProduction}
    onSaved={(detail, warning) => {
      // Pull has finished. Only now may the guarded form be reloaded from the server.
      const request = ++refreshRequest.current;
      void productionOrders.fetchById(detail.id).then(result => {
        if (mounted.current && request === refreshRequest.current && result.data?.id === detail.id) { setSaved(result.data); setComplete(true); }
      }).catch(() => { /* Keep the saved form/session when authoritative refresh is unavailable. */ });
      onSaved(detail, warning);
    }} />;
  return <>
    <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
      <DialogContent onOpenAutoFocus={event => {
      const first = (event.target as HTMLElement).querySelector<HTMLElement>('input:not([disabled],[readonly],[type="hidden"],[type="file"]), [role="combobox"]:not([disabled])');
      if (first) { event.preventDefault(); first.focus({ preventScroll: true }); }
    }} showCloseButton={!formBusy} className="flex min-h-0 max-h-[94dvh] w-[98vw] max-w-none flex-col gap-3 overflow-hidden border-0 bg-muted/90 p-3 shadow-none sm:max-w-none">
        <DialogTitle className="sr-only">{saved ? `Detail produksi ${saved.productionCode}` : 'Create New Order'}</DialogTitle>
        {complete ? (
          <KanbanCardDetail sample={presentation.sample} group={{ productNote: saved?.productionCode ?? (presentation.productionCode || 'Belum disimpan'), clientProductionCode: presentation.clientProductionCode || null, product: presentation.product || 'Produk baru', brand: presentation.brand, totalQty: saved?.variations.reduce((sum, variation) => sum + variation.quantity, 0) ?? 0, status: 'NEW', workOrders: [], photoUrl: presentation.displayedPhotoUrl }} lifecycleStage="NEW"
            cuttingRecords={[]} sewingRecords={[]} finishingRecords={[]}
            lifecycleNavigation={complete ? <LifecycleStepper lifecycleCurrent="REQUEST" lifecycleSelected="REQUEST" onLifecycleSelect={() => {}} /> : <div className="flex h-8 items-center justify-center text-sm font-semibold">Create New Order</div>}
            lifecycleActions={discussionButton}
            showDiscussion={discussionOpen} discussionContent={discussion}
            newContent={orderEntry}
          />
        ) : (
          /* V4 creation: two panes only — form+gallery (inside OrderEntryDialog) and opt-in discussion.
             No identity/photo aside before the order exists. */
          <div data-kanban-layout className={discussionOpen ? 'grid w-full flex-1 min-h-0 gap-4 grid-cols-[minmax(0,74fr)_minmax(240px,26fr)]' : 'grid w-full flex-1 min-h-0 grid-cols-1'}>
            <section aria-label="Konten lifecycle" className="production-order-tables flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-background">
              <div data-order-toolbar className="flex items-center gap-2 shrink-0 border-b pl-3 pr-12 py-3">
                <div className="flex h-8 items-center justify-center text-sm font-semibold">Create New Order</div>
                <div data-order-actions className="ml-auto shrink-0">{discussionButton}</div>
              </div>
              <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">{orderEntry}</div>
            </section>
            {discussionOpen && <section aria-label="Diskusi produksi" className="min-h-0 min-w-0 overflow-hidden rounded-xl border bg-background">{discussion}</section>}
          </div>
        )}
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Tutup diskusi yang belum terkirim?</AlertDialogTitle><AlertDialogDescription>Pesan lokal atau pesan yang gagal dikirim akan hilang jika dialog ditutup. Order yang sudah disimpan tetap tersimpan.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Kembali</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={onClose}>Buang pesan dan tutup</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
}