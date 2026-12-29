import { useRef, type ChangeEventHandler, type ReactNode } from 'react';
import { Camera, ChevronDown, CloudUpload, Expand, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UploadedFileCard } from '@/components/Upload/UploadedFileCard';

const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

interface Preview {
  src: string;
  alt: string;
  video?: boolean;
  wholePhoto?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}

interface Props {
  id: string;
  cameraId?: string;
  label: string;
  disabled?: boolean;
  title?: string;
  photosOnly?: boolean;
  onChange?: ChangeEventHandler<HTMLInputElement>;
  /** Overrides the accept list when the caller owns a different upload contract. */
  accept?: string;
  /** The camera capture input is optional: callers without capture keep a file-only picker. */
  camera?: boolean;
  /** Visible pill copy. Defaults to the reference wording. */
  actionLabel?: string;
  /** Table-cell variant: one dashed square tile, same picker and limits. */
  compact?: boolean;
  settingsRow?: boolean;
  /** Resolved evidence and pending selection controls owned by the stage. */
  attachments?: ReactNode;
  /** Already-uploaded media: replaces the icon tile and keeps the remove affordance. */
  preview?: Preview | null;
}

export function SamplingMediaPreview({ src, alt, video, wholePhoto, onRemove, removeLabel }: Preview) {
  const fullSize = 'h-[min(75dvh,50rem)] w-full object-contain';
  return <div className={wholePhoto
    ? 'relative flex max-w-full justify-center rounded-xl bg-muted pt-12 pb-2'
    : 'sampling-media-tile relative aspect-[3/4] w-32 max-w-full overflow-hidden rounded-xl bg-muted'}>
    {video
      ? <video src={src} controls playsInline preload="metadata" aria-label={alt} className="size-full object-cover" />
      : <img src={src} alt={alt} className={wholePhoto ? 'h-auto max-h-[70dvh] max-w-full object-contain' : 'size-full object-cover'} />}
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="icon" className="absolute left-2 top-2 bg-black/75 text-white hover:bg-black" aria-label={`Perbesar ${alt}`}>
          <Expand aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[95dvh] overflow-auto p-3 pt-10 sm:max-w-4xl">
        <DialogTitle className="sr-only">{alt}</DialogTitle>
        {video
          ? <video src={src} controls playsInline preload="metadata" aria-label={alt} className={fullSize} />
          : <img src={src} alt={alt} className={fullSize} />}
      </DialogContent>
    </Dialog>
    {onRemove && <Button type="button" size="icon" className="absolute right-2 top-2 bg-black/75 text-white hover:bg-destructive" aria-label={removeLabel ?? `Hapus ${alt}`} onClick={onRemove}>
      <Trash2 aria-hidden="true" />
    </Button>}
  </div>;
}

/** Presentation only: selection, upload timing and retry remain owned by the caller. */
export function SamplingMediaField({
  id, cameraId, label, disabled, title, photosOnly = false, onChange,
  accept, camera = true, actionLabel = 'Tambah', compact = false, settingsRow = false, preview, attachments,
}: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const selectFile: ChangeEventHandler<HTMLInputElement> = event => {
    onChange?.(event);
    // Clear the native picker, not the caller's File: retrying the same file fires change.
    event.target.value = '';
  };
  const fileAccept = accept ?? (photosOnly ? PHOTO_ACCEPT : `${PHOTO_ACCEPT},video/mp4,video/webm`);
  const hintId = `${id}-hint`;

  if (compact) {
    return <div className="flex min-w-0 justify-center" title={title}>
      <label
        htmlFor={id}
        title={title}
        className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md border border-dashed border-neutral-400 bg-background transition-colors hover:border-neutral-500 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
      >
        <span className="flex size-7 items-center justify-center rounded bg-neutral-100">
          <CloudUpload aria-hidden="true" className="size-4 text-neutral-500" />
        </span>
        <span className="sr-only">{title ?? label}</span>
      </label>
      <Input ref={fileInput} id={id} type="file" className="hidden" aria-label={title ?? label} aria-describedby={hintId} accept={fileAccept} disabled={disabled} onChange={selectFile} />
    </div>;
  }

  const hasAttachments = Boolean(attachments || (settingsRow && preview));
  const buttonText = hasAttachments ? 'Tambah lampiran lagi' : preview ? 'Ganti' : actionLabel;
  const button = <Button
    type="button" variant="outline" disabled={disabled} title={title} aria-label={`${buttonText} · ${label}`}
    className={hasAttachments
      ? 'w-full gap-1.5 whitespace-normal rounded-xl border-dashed px-2 text-xs font-medium shadow-none [&_svg]:size-4'
      : 'h-8 shrink-0 gap-1.5 rounded-full px-3 text-xs font-medium shadow-none [&_svg]:size-3.5'}
    onClick={camera ? undefined : () => fileInput.current?.click()}
  >
    <Plus aria-hidden="true" />{buttonText}{hasAttachments && camera && <ChevronDown aria-hidden="true" />}
  </Button>;
  const trigger = camera ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
          <CloudUpload aria-hidden="true" className="mr-2 size-4" />{fileAccept.includes('video/') ? 'Upload foto atau video' : 'Upload foto'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => cameraInput.current?.click()}>
          <Camera aria-hidden="true" className="mr-2 size-4" />Ambil foto
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : button;

  return <div className="min-w-0 space-y-2" title={title}>
    <div className={settingsRow ? 'sampling-row' : 'space-y-2'}>
      {hasAttachments ? <div>
        <Label htmlFor={id} className="text-[13px] font-semibold leading-5">{label}</Label>
        <p id={hintId} className="mt-0.5 text-xs leading-4 text-muted-foreground">{photosOnly ? 'Foto bukti' : 'Foto atau video bukti'}</p>
      </div> : <Label htmlFor={id} className="text-sm font-medium leading-5">{label}</Label>}
      {hasAttachments ? (
        <div className="min-w-0 space-y-2">
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            {preview && <SamplingMediaPreview {...preview} alt={preview.alt || label} onRemove={disabled ? undefined : preview.onRemove} />}
            {attachments}
          </div>
          {trigger}
        </div>
      ) : preview ? (
        <div className="space-y-2">
          <UploadedFileCard
            name={preview.alt || label}
            kind={photosOnly ? 'photo' : 'file'}
            onRemove={preview.onRemove}
            removeLabel={preview.removeLabel}
          />
          <div className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-2">
            <span className="text-[12px] text-muted-foreground">Ganti lampiran</span>
            {trigger}
          </div>
        </div>
      ) : (
        <div className="flex min-h-[68px] flex-wrap items-center gap-[10px] rounded-lg border border-dashed border-neutral-400 bg-background px-3 py-2">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100">
            <CloudUpload aria-hidden="true" className="size-5 text-foreground" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold leading-5">{photosOnly ? 'Tambah foto' : 'Tambah foto atau video'}</p>
            <p id={hintId} className={settingsRow ? 'sr-only' : 'mt-0.5 text-[11px] leading-4 text-muted-foreground'}>{photosOnly ? 'Maksimum 20 MB per foto.' : 'Maksimum 20 MB per foto atau video.'}</p>
          </div>
          {trigger}
        </div>
      )}
    </div>
    <Input ref={fileInput} id={id} type="file" className="hidden" aria-label={`${actionLabel} · ${label}`} aria-describedby={hintId} accept={fileAccept} disabled={disabled} title={title} onChange={selectFile} />
    {camera && <Input ref={cameraInput} id={cameraId} type="file" className="hidden" aria-label={`Ambil foto · ${label}`} aria-describedby={hintId} accept={PHOTO_ACCEPT} capture="environment" disabled={disabled} title={title} onChange={selectFile} />}
  </div>;
}