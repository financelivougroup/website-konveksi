import { useRef, type ChangeEventHandler } from 'react';
import { Camera, CloudUpload, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UploadedFileCard } from '@/components/Upload/UploadedFileCard';

const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

interface Preview {
  src: string;
  alt: string;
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
  /** Already-uploaded media: replaces the icon tile and keeps the remove affordance. */
  preview?: Preview | null;
}

/** Presentation only: selection, upload timing and retry remain owned by the caller. */
export function SamplingMediaField({
  id, cameraId, label, disabled, title, photosOnly = false, onChange,
  accept, camera = true, actionLabel = 'Tambah', compact = false, preview,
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

  const trigger = camera ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-8 shrink-0 gap-1.5 rounded-full px-3 text-xs font-medium shadow-none [&_svg]:size-3.5" disabled={disabled} title={title} aria-label={`${actionLabel} · ${label}`}>
          <Plus aria-hidden="true" />{preview ? 'Ganti' : actionLabel}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
          <CloudUpload aria-hidden="true" className="mr-2 size-4" />Upload foto
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => cameraInput.current?.click()}>
          <Camera aria-hidden="true" className="mr-2 size-4" />Ambil foto
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <Button type="button" variant="outline" className="h-8 shrink-0 gap-1.5 rounded-full px-3 text-xs font-medium shadow-none [&_svg]:size-3.5" disabled={disabled} title={title} aria-label={`${actionLabel} · ${label}`} onClick={() => fileInput.current?.click()}>
      <Plus aria-hidden="true" />{preview ? 'Ganti' : actionLabel}
    </Button>
  );

  return <div className="min-w-0 space-y-2" title={title}>
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-medium leading-5">{label}</Label>
      {preview ? (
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
            <p id={hintId} className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{photosOnly ? 'Maksimum 20 MB per foto.' : 'Maksimum 20 MB per foto atau video.'}</p>
          </div>
          {trigger}
        </div>
      )}
    </div>
    <Input ref={fileInput} id={id} type="file" className="hidden" aria-label={`${actionLabel} · ${label}`} aria-describedby={hintId} accept={fileAccept} disabled={disabled} title={title} onChange={selectFile} />
    {camera && <Input ref={cameraInput} id={cameraId} type="file" className="hidden" aria-label={`Ambil foto · ${label}`} aria-describedby={hintId} accept={PHOTO_ACCEPT} capture="environment" disabled={disabled} title={title} onChange={selectFile} />}
  </div>;
}
