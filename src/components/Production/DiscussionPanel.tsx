import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Send, Trash2, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Message,
  MessageAvatar,
  MessageBubble,
  MessageBubbleContent,
  MessageContent,
  MessageGroup,
  MessageHeader,
} from '@/components/agents/message';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { softBadgeClass } from '@/lib/tableStyles';
import { STAGE_META, type StageKey } from '@/lib/productionTimeline';
import { formatDiscussionTime, initials, searchDiscussions } from '@/lib/productionDiscussion';
import {
  create as createDiscussion,
  fetchByProductNote,
  remove as removeDiscussion,
} from '@/services/productionDiscussions';
import type { ProductionDiscussion } from '@/types/pipeline';

// ===== Panel diskusi kartu Kanban =====
//
// Satu thread per kode produksi (`work_orders.product_note`), jadi panel ini
// bisa dibuka dari kartu berstatus apa pun — Cutting, Sewing, Kancing,
// Finishing, maupun Invoiced — dan isinya tetap percakapan yang sama.
//
// TIDAK ada tab per status variasi (permintaan user: "untuk diskusional
// sendiri nggak perlu ada tab per status variasi"). Satu daftar pesan, diurut
// terlama → terbaru, dengan pencarian kata kunci di atasnya. Kolom `stage`
// tetap ada di database dan badge tahap masih tampil untuk pesan lama yang
// terlanjur bertanda tahap; pesan baru selalu ditulis sebagai `'general'`.
//
// Komponen tampilan pesan memakai registry beUI (`@beui/message`, dipasang
// lewat shadcn CLI ke `src/components/agents/`) sesuai permintaan user —
// bukan komponen karangan sendiri. Balasan sendiri tampil di sisi kanan
// (`from="user"`), pesan orang lain di sisi kiri.

/** Badge tahap untuk pesan lama yang masih bertanda tahap; 'general' tanpa badge. */
const STAGE_BADGE: Record<StageKey, string> = {
  cutting: STAGE_META.cutting.tone,
  sewing: STAGE_META.sewing.tone,
  kancing: STAGE_META.kancing.tone,
  finishing: STAGE_META.finishing.tone,
};

interface Props {
  /** `work_orders.product_note` kartu yang sedang dibuka. */
  productNote: string;
  /** Menutup panel dari dalam dialog (opsional; header dialog juga punya toggle). */
  onClose?: () => void;
}

export function DiscussionPanel({ productNote, onClose }: Props) {
  const { profile } = useAuth();
  const [messages, setMessages] = useState<ProductionDiscussion[]>([]);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  // Kartu yang datanya sudah mendarat. `loading` DITURUNKAN dari nilai ini,
  // bukan di-set di dalam effect: setState sinkron di badan effect memicu
  // render berantai dan ditolak aturan `react-hooks/set-state-in-effect`.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loading = loadedFor !== productNote;
  const error = sendError ?? fetchError;

  // Muat thread sekali per kartu. `active` menjaga agar hasil fetch kartu lama
  // (user menutup lalu membuka kartu lain dengan cepat) tidak menimpa state
  // kartu yang sedang tampil.
  useEffect(() => {
    let active = true;

    void fetchByProductNote(productNote)
      .then(({ data, error: fetchFailure }) => {
        if (!active) return;
        setMessages(data ?? []);
        setFetchError(fetchFailure ? fetchFailure.message : null);
        setLoadedFor(productNote);
      })
      .catch(() => {
        if (!active) return;
        setMessages([]);
        setFetchError('Diskusi gagal dimuat.');
        setLoadedFor(productNote);
      });

    return () => {
      active = false;
    };
  }, [productNote]);

  // Aturan pencarian ada di `lib/productionDiscussion` supaya bisa diuji tanpa
  // merender komponen (lihat tests/productionDiscussion.test.ts).
  const visible = useMemo(() => searchDiscussions(messages, query), [messages, query]);
  const searching = query.trim().length > 0;

  // Selalu tampilkan pesan terbaru di bawah, termasuk sesudah mengirim.
  // Saat mencari, jangan lompat ke bawah: hasil pertama yang ingin dilihat.
  useEffect(() => {
    if (query.trim()) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visible.length, loading, query]);

  const handleSend = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending) return;

    setSending(true);
    setSendError(null);
    const { data, error: sendFailure } = await createDiscussion({
      productNote,
      // Tanpa tab tahap, setiap pesan baru milik kartu — bukan satu tahap.
      stage: 'general',
      author: profile.displayName,
      authorRole: profile.role,
      body,
    });
    setSending(false);

    if (sendFailure || !data) {
      setSendError(sendFailure?.message ?? 'Pesan gagal dikirim.');
      return;
    }

    setMessages((prev) => [...prev, data]);
    setDraft('');
  }, [draft, productNote, profile.displayName, profile.role, sending]);

  const handleDelete = useCallback(async (id: string) => {
    const { error: deleteFailure } = await removeDiscussion(id);
    if (deleteFailure) {
      setSendError(deleteFailure.message);
      return;
    }
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  return (
    <div id="kanban-discussion-panel" className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border px-4 pt-3 pb-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-bold text-slate-700">Diskusi</h3>
          <div className="flex items-center gap-1">
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {searching ? `${visible.length} dari ${messages.length} pesan` : `${messages.length} pesan`}
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup panel diskusi"
                title="Tutup panel diskusi"
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari pesan atau nama…"
            aria-label="Cari di diskusi"
            className="h-8 pl-8 pr-8 text-[12px]"
          />
          {searching && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Hapus kata kunci"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* `min-h-0` + `overflow-y-auto`: daftar ini yang bergulir, bukan dialognya. */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loading ? (
          <div className="flex items-center gap-2 py-6 text-[12px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Memuat diskusi…
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-[12px] text-muted-foreground">
            {searching
              ? `Tidak ada pesan yang cocok dengan “${query.trim()}”.`
              : 'Belum ada diskusi untuk kartu ini.'}
          </div>
        ) : (
          <MessageGroup spacing="default" className="gap-3">
            {visible.map((message) => {
              const own = message.author === profile.displayName;
              const stageTone = message.stage === 'general' ? null : STAGE_BADGE[message.stage];
              return (
                <Message
                  key={message.id}
                  from={own ? 'user' : 'assistant'}
                  animateIn
                  className="gap-2"
                >
                  <MessageAvatar aria-hidden="true">{initials(message.author)}</MessageAvatar>
                  <MessageContent>
                    <MessageHeader className="gap-2">
                      <span className={cn('font-semibold text-slate-700', own && 'text-right')}>
                        {message.author}
                      </span>
                      {stageTone && message.stage !== 'general' && (
                        <span className={softBadgeClass(stageTone)}>
                          {STAGE_META[message.stage as StageKey].label}
                        </span>
                      )}
                      <span className="tabular-nums">{formatDiscussionTime(message.createdAt)}</span>
                    </MessageHeader>
                    <MessageBubble variant={own ? 'solid' : 'soft'} className="group/message-row">
                      <MessageBubbleContent>{message.body}</MessageBubbleContent>
                      {own && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(message.id)}
                          aria-label={`Hapus pesan ${formatDiscussionTime(message.createdAt)}`}
                          title="Hapus pesan"
                          className="mt-1 self-end rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover/message-row:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </MessageBubble>
                  </MessageContent>
                </Message>
              );
            })}
          </MessageGroup>
        )}
      </div>

      <div className="shrink-0 border-t border-border px-4 py-2.5">
        {error && (
          <p className="mb-1.5 text-[11px] text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter mengirim, Shift+Enter menambah baris — pola kolom komentar.
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Tulis diskusi untuk kartu ini…"
            aria-label="Tulis pesan diskusi"
            rows={2}
            className="min-h-[52px] resize-none text-[12px]"
          />
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSend()}
            disabled={sending || draft.trim().length === 0}
            className="h-[52px] shrink-0 gap-1.5 px-3"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Kirim
          </Button>
        </div>
      </div>
    </div>
  );
}
