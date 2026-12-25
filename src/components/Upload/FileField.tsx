import { useRef, useState, type ReactNode } from 'react';
import { Paperclip, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PickerProps {
  /** Dipasang pada input aslinya, jadi `<Label htmlFor>` tetap membuka pemilih berkas. */
  id: string;
  accept?: string;
  disabled?: boolean;
}

/** Tombol pilih berkas untuk halaman yang menampilkan daftar berkasnya sendiri. */
export function FileButton({ id, accept, disabled, multiple, onPick, children }: PickerProps & {
  multiple?: boolean;
  onPick: (files: File[]) => void;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        id={id}
        type="file"
        tabIndex={-1}
        className="sr-only"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) onPick(files);
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
        <Upload />{children}
      </Button>
    </>
  );
}

/**
 * Satu berkas: tombol pilih, lalu nama berkasnya dengan Ganti dan Hapus.
 * Pengganti "Choose File · No file chosen", yang bahasanya mengikuti browser.
 */
export function FileField({ id, file, onChange, accept, maxMb, disabled, required, className }: PickerProps & {
  /** Cukup namanya, untuk halaman yang menyimpan isi berkas dalam bentuk lain. */
  file: Pick<File, 'name'> | null;
  onChange: (file: File | null) => void;
  /** Batas ukuran; berkas yang lebih besar ditolak sebelum dikirim. */
  maxMb?: number;
  required?: boolean;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Input dipasang ulang hanya saat berkasnya dihapus, supaya `required` tetap
  // membaca berkas yang sedang terpilih.
  const [round, setRound] = useState(0);
  const [problem, setProblem] = useState('');
  const open = () => input.current?.click();

  return (
    <div className={cn('relative flex min-h-9 min-w-0 flex-wrap items-center gap-1', className)}>
      <input
        key={round}
        ref={input}
        id={id}
        type="file"
        tabIndex={-1}
        className="sr-only"
        accept={accept}
        disabled={disabled}
        required={required}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (!picked) return;
          const tooBig = maxMb !== undefined && picked.size > maxMb * 1024 * 1024;
          setProblem(tooBig ? `Ukuran berkas maksimal ${maxMb} MB.` : '');
          if (!tooBig) onChange(picked);
        }}
      />
      {file ? (
        <>
          <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate px-1 text-[13px]" title={file.name}>{file.name}</span>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={open}>Ganti</Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            aria-label={`Hapus ${file.name}`}
            disabled={disabled}
            onClick={() => { setRound(round + 1); setProblem(''); onChange(null); }}
          >
            <X />
          </Button>
        </>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={open}><Upload />Pilih berkas</Button>
      )}
      {problem && <p role="alert" className="w-full text-[12px] text-destructive">{problem}</p>}
    </div>
  );
}
