import { useState, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Eraser, Pencil, Plus, Trash2, Undo2, X, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { maxPhotos, mediaTypes, type Design, type Photo, type Stroke } from '@/lib/designRegister';
import { listPhotos, saveDesign } from '@/services/designRegister';
import { DesignPhoto } from './DesignPhoto';
import { appendMedia } from './photos';
import './viewer.css';

type Props = { row: Design; canWrite: boolean; canDelete?: boolean; close: () => void };
export function ProductViewer({ row, canWrite, canDelete = true, close }: Props) {
  const [photos, setPhotos] = useState<Photo[]>();
  const [original, setOriginal] = useState<Photo[]>([]);
  const [pic, setPic] = useState(row.pic ?? '');
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [eraser, setEraser] = useState(false);
  const [color, setColor] = useState('#ef4444');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const current = photos?.[index];
  const [imageId, setImageId] = useState<string>();
  const canDraw = !!current && current.id === imageId;
  const count = photos?.length ?? 0;
  useEffect(() => {
    let live = true;
    listPhotos(row.id)
      .then((data) => {
        if (live) {
          setPhotos(data);
          setOriginal(data);
        }
      })
      .catch(() => {
        if (live) setError('Gagal memuat media. Buka kembali desain.');
      });
    return () => {
      live = false;
    };
  }, [row.id]);
  function navigate(delta: number) {
    if (!busy.current && !drawing && count) setIndex((i) => (i + delta + count) % count);
  }
  function cancel() {
    if (busy.current) return;
    setPhotos(original);
    setIndex(0);
    setPic(row.pic ?? '');
    setError('');
    setEditing(false);
    setDrawing(false);
  }
  function changeDrawing(strokes: Stroke[]) {
    if (!canWrite || busy.current || !drawing || !canDraw) return;
    setPhotos((items) => items?.map((p) => (p.id === current?.id ? { ...p, drawing: strokes } : p)));
  }
  async function upload(files: File[]) {
    if (!canWrite || busy.current || !photos || !files.length) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      setPhotos(await appendMedia(photos, files));
      setIndex(count);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Media tidak dapat dibaca.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function save() {
    if (!canWrite || busy.current || !editing || !photos || drawing) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await saveDesign(row, pic, photos);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan desain.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const fields = [
    ['Nama Desain', row.product],
    ['Brand', row.brand],
    ['PIC', pic],
    ['Kode Produk', row.kodeProduk ?? ''],
    ['Kode Sample Design', row.sampleCode],
    [
      'Date Created',
      new Date(row.createdAt).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' WIB',
    ],
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) {
          if (drawing) setDrawing(false);
          else if (editing) cancel();
          else close();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="design-viewer w-fit max-w-[96vw] gap-3 border-0 bg-transparent p-0 shadow-none sm:max-w-[96vw]"
        onInteractOutside={(e) => {
          if (editing) e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (e.target instanceof HTMLInputElement || e.target instanceof HTMLVideoElement) return;
          if (e.key === 'ArrowLeft') navigate(-1);
          if (e.key === 'ArrowRight') navigate(1);
        }}
      >
        <DialogTitle className="sr-only">
          {[row.product, row.kodeProduk, row.sampleCode].filter(Boolean).join(' · ')}
        </DialogTitle>
        <div className="design-preview relative flex flex-col overflow-hidden rounded-2xl bg-black text-white">
          <div className="flex h-14 shrink-0 items-center justify-end gap-2 px-3">
            {!editing ? (
              <>
                {canWrite && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="border border-white/50"
                    disabled={!photos}
                    onClick={() => setEditing(true)}
                  >
                    <Pencil />
                    Edit
                  </Button>
                )}
                <Button size="icon" variant="ghost" aria-label="Tutup" onClick={close}>
                  <X />
                </Button>
              </>
            ) : drawing ? (
              <>
                <Input
                  key="pen"
                  type="color"
                  aria-label="Warna pena"
                  value={color}
                  className="size-8 p-0"
                  onChange={(e) => {
                    setColor(e.target.value);
                    setEraser(false);
                  }}
                />
                <Button
                  size="icon"
                  variant={eraser ? 'secondary' : 'ghost'}
                  aria-label="Penghapus"
                  aria-pressed={eraser}
                  onClick={() => setEraser(!eraser)}
                >
                  <Eraser />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Undo"
                  disabled={!current?.drawing.length}
                  onClick={() => current && changeDrawing(current.drawing.slice(0, -1))}
                >
                  <Undo2 />
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDrawing(false)}>
                  <Check />
                  Selesai
                </Button>
              </>
            ) : (
              <>
                <Input
                  ref={picker}
                  key="upload"
                  type="file"
                  multiple
                  accept={mediaTypes.join(',')}
                  className="hidden"
                  aria-label="Unggah media"
                  onChange={(e) => {
                    void upload(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  className="border border-white/50 px-2"
                  disabled={pending || count >= maxPhotos}
                  onClick={() => picker.current?.click()}
                >
                  <Plus />
                  Tambah media
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="border border-white/50 px-2"
                  disabled={pending || !canDraw}
                  onClick={() => {
                    setEraser(false);
                    setDrawing(true);
                  }}
                >
                  <Pencil />
                  Drawing
                </Button>
                {current && canDelete && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Hapus media"
                    disabled={pending}
                    onClick={() => {
                      setPhotos(photos?.filter((p) => p.id !== current.id));
                      setIndex(Math.max(0, index - 1));
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </>
            )}
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center text-sm">
            {current ? (
              <DesignPhoto
                key={current.id}
                photo={current}
                onImage={setImageId}
                pen={
                  drawing
                    ? {
                        color,
                        tool: eraser ? 'eraser' : 'pen',
                        commit: (stroke) => changeDrawing([...current.drawing, stroke]),
                      }
                    : undefined
                }
              />
            ) : photos ? (
              'Belum ada media'
            ) : (
              error || 'Memuat…'
            )}
            {!drawing && count > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute left-1 rounded-full bg-black/40"
                  aria-label="Media sebelumnya"
                  onClick={() => navigate(-1)}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 rounded-full bg-black/40"
                  aria-label="Media berikutnya"
                  onClick={() => navigate(1)}
                >
                  <ChevronRight />
                </Button>
              </>
            )}
          </div>
          <div className="h-20 shrink-0 px-4 py-2 text-sm">
            <div className="truncate font-semibold">{row.product}</div>
            <div className="truncate text-xs text-white/80">
              {[row.brand, pic].filter(Boolean).join(' · ')}
            </div>
            <div className="mx-auto mt-1 w-fit rounded-full bg-white px-2 text-xs text-black">
              {count ? index + 1 : 0} dari {count}
            </div>
          </div>
        </div>
        {!!count && (
          <div className="design-thumbs flex gap-2 overflow-auto">
            {photos?.map((p, i) => (
              <Button
                key={p.id}
                variant="ghost"
                className={`relative h-24 w-14 shrink-0 overflow-hidden rounded-lg bg-black p-0 text-white ${index === i ? 'border-2 border-white' : 'opacity-60'}`}
                disabled={pending || drawing}
                aria-label={`Media ${i + 1}`}
                aria-pressed={index === i}
                onClick={() => setIndex(i)}
              >
                <DesignPhoto photo={p} cover />
              </Button>
            ))}
          </div>
        )}
        {editing && (
          <section className="design-form flex flex-col overflow-hidden rounded-2xl bg-background text-foreground">
            <header className="flex items-center justify-between border-b px-5 py-3">
              <h2 className="font-semibold">Edit Desain</h2>
              <Button
                variant="ghost"
                size="icon"
                disabled={pending}
                aria-label="Tutup editor"
                onClick={cancel}
              >
                <X />
              </Button>
            </header>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {fields.map(([label, value]) => (
                <div className="space-y-1" key={label}>
                  <Label htmlFor={label.replaceAll(' ', '-')}>{label}</Label>
                  {label === 'PIC' ? (
                    <Input
                      id="PIC"
                      maxLength={160}
                      disabled={pending || !canWrite}
                      value={pic}
                      onChange={(e) => setPic(e.target.value)}
                    />
                  ) : (
                    <Input id={label.replaceAll(' ', '-')} readOnly value={value} className="bg-muted" />
                  )}
                </div>
              ))}
            </div>
            {error && (
              <div role="alert" className="px-5 pb-2 text-sm text-destructive">
                {error}
              </div>
            )}
            <footer className="flex justify-end gap-2 border-t p-4">
              <Button variant="secondary" disabled={pending} onClick={cancel}>
                Batal
              </Button>
              <Button disabled={pending || drawing || !canWrite} onClick={save}>
                {pending ? 'Memproses…' : 'Simpan'}
              </Button>
            </footer>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
