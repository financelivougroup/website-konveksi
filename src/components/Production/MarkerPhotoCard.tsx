import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SamplingMediaField } from '@/components/Sampling/SamplingMediaField';
import { productPhotoUrl } from '@/services/productPhotos';

interface Props {
  id: string;
  /** Judul blok persis sheet, mis. "Foto | Marker di atas kain sudah gelar". */
  title: string;
  /** Path objek di R2 (bukan URL). */
  path: string | null;
  alt: string;
  locked: boolean;
  busy?: boolean;
  onSelect: (file: File) => void;
  onRemove: () => void;
}

/**
 * Satu blok "FOTO | ..." dari sheet: satu foto besar dengan aksi ganti/hapus.
 *
 * Sheet hanya meminta satu foto per blok, jadi tidak ada galeri maupun
 * upload banyak berkas di sini.
 */
export function MarkerPhotoCard({ id, title, path, alt, locked, busy = false, onSelect, onRemove }: Props) {
  const url = productPhotoUrl(path);
  return <Card aria-label={title}>
    <CardHeader className="pb-2"><CardTitle className="text-[13px]">{title}</CardTitle></CardHeader>
    <CardContent className="space-y-2">
      <div className="flex min-h-[120px] items-center justify-center overflow-hidden rounded-md border border-dashed border-neutral-300 bg-slate-50">
        {url
          ? <img src={url} alt={alt} className="max-h-[280px] w-full object-contain" />
          : <span className="px-3 py-8 text-[12px] text-slate-500">Belum ada foto</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SamplingMediaField id={id} label={title} photosOnly compact disabled={locked || busy}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) onSelect(file);
          }} />
        <span className="text-[11px] text-muted-foreground">Tambah / ganti foto</span>
        {url && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={locked || busy}
          onClick={onRemove}>Hapus foto</Button>}
      </div>
    </CardContent>
  </Card>;
}
