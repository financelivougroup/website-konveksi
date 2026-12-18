import { useRef, useState } from 'react';
import { CloudUpload, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { invalidCode, maxPhotos, mediaTypes, validCode, type Photo } from '@/lib/designRegister';
import { randomUuid } from '@/lib/utils';
import { createDesign } from '@/services/designRegister';
import { DesignPhoto } from './DesignPhoto';
import { appendMedia } from './photos';

const field =
  'h-[50px] rounded-2xl px-4 shadow-none placeholder:text-neutral-400 focus-visible:ring-2 focus-visible:ring-neutral-300 md:text-[17px]';
const heading = 'text-base font-semibold leading-6 md:text-lg';

type Props = { close: () => void; created: (id: number) => void };
export function CreateDesign({ close, created }: Props) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [media, setMedia] = useState<Photo[]>([]);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const invalid = !!code && !validCode(code);

  async function perform(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memproses desain.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function upload(files: File[]) {
    if (files.length) void perform(async () => setMedia(await appendMedia(media, files)));
  }
  function save() {
    if (!name.trim() || !validCode(code)) return;
    void perform(async () => {
      const key = JSON.stringify([name.trim(), code.trim(), media.map((item) => item.id)]);
      if (request.current?.key !== key) request.current = { key, id: randomUuid() };
      created(await createDesign(request.current.id, name, code, media));
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(event) => event.preventDefault()}
        className="design-create block max-w-[calc(100%_-_1rem)] overflow-hidden rounded-none border-0 p-0 shadow-xl sm:max-w-[min(1224px,96vw)]"
      >
        <form
          className="flex max-h-[96dvh] flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader className="relative shrink-0 gap-1 border-b p-4 text-left sm:px-6 sm:py-5">
            <DialogTitle className="text-xl font-bold leading-8 sm:text-2xl">Tambah desain</DialogTitle>
            <DialogDescription className="pr-8 text-[15px] leading-5">
              Daftarkan desain baru untuk sampling.
            </DialogDescription>
            <Button
              className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground sm:right-8"
              type="button"
              variant="ghost"
              size="icon"
              disabled={pending}
              aria-label="Tutup"
              onClick={close}
            >
              <X className="!size-5" />
            </Button>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto p-4 sm:px-6 sm:pb-8 sm:pt-5">
            <div className="grid items-start gap-4 border-b pb-5 md:grid-cols-3">
              <div className="grid gap-2">
                <Label htmlFor="design-name" className={`${heading} pl-1`}>
                  Nama desain
                </Label>
                <Input
                  autoFocus
                  required
                  disabled={pending}
                  id="design-name"
                  placeholder="mis. Pleats Pants"
                  className={field}
                  maxLength={180}
                  value={name}
                  aria-invalid={!!name && !name.trim()}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError('');
                  }}
                />
                {!!name && !name.trim() && <span className="text-sm text-destructive">Isi nama desain.</span>}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="design-code" className={`${heading} pl-1`}>
                  Kode sample design
                </Label>
                <Input
                  required
                  disabled={pending}
                  id="design-code"
                  placeholder="mis. AD_LVU-09"
                  className={field}
                  value={code}
                  aria-invalid={invalid}
                  onChange={(event) => {
                    setCode(event.target.value.toUpperCase());
                    setError('');
                  }}
                />
                {invalid && <span className="text-sm text-destructive">{invalidCode}</span>}
              </div>
              <p className="text-[13.5px] leading-6 tracking-tight text-muted-foreground">
                Brand dibaca dari formula Base setelah desain disimpan.
              </p>
            </div>
            <div className="mb-3.5 mt-4 flex items-center justify-between">
              <h3 className={heading}>Foto</h3>
              <Badge
                variant="secondary"
                className="rounded-full px-3 py-1 text-sm font-normal"
                aria-live="polite"
              >
                {media.length} media
              </Badge>
            </div>
            <Input
              ref={picker}
              type="file"
              multiple
              className="hidden"
              aria-label="Unggah media"
              accept={mediaTypes.join(',')}
              disabled={pending || media.length >= maxPhotos}
              onChange={(event) => {
                upload(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                upload(Array.from(event.dataTransfer.files));
              }}
              className={`flex min-h-[148px] flex-wrap items-center gap-4 rounded-2xl border border-dashed p-4 sm:gap-5 sm:p-6 ${dragging ? 'border-foreground bg-muted' : ''}`}
            >
              <span className="grid size-12 place-items-center rounded-3xl bg-muted sm:size-[70px]">
                <CloudUpload className="size-7" />
              </span>
              <div className="min-w-36 flex-1">
                <p className={heading}>Tambah media desain</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Foto atau video, maksimum 20 MB per file.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-[42px] w-full rounded-full font-semibold shadow-none sm:w-auto"
                disabled={pending || media.length >= maxPhotos}
                onClick={() => picker.current?.click()}
              >
                Pilih file
              </Button>
            </div>
            {media.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-3">
                {media.map((item) => (
                  <div
                    key={item.id}
                    className="relative size-24 overflow-hidden rounded-lg bg-muted"
                    title={item.name}
                  >
                    <DesignPhoto photo={item} cover />
                    <Button
                      type="button"
                      size="icon"
                      className="absolute right-1 top-1 size-7 rounded-full"
                      aria-label={`Hapus ${item.name}`}
                      disabled={pending}
                      onClick={() => {
                        setMedia(media.filter((m) => m.id !== item.id));
                        setError('');
                      }}
                    >
                      <X />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-6 sm:py-4">
            {error && (
              <span role="alert" className="mr-auto w-full break-words text-sm text-destructive sm:w-auto">
                {error}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={close}
              className="rounded-full font-semibold text-muted-foreground"
            >
              Batal
            </Button>
            <Button
              type="submit"
              className="h-10 rounded-full font-semibold disabled:opacity-100"
              disabled={pending || !name.trim() || !validCode(code)}
            >
              {pending ? 'Memproses…' : 'Simpan desain'}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
