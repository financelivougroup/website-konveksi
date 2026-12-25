import type { ReactNode } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** Satu blok bernomor; dipakai form maupun detail supaya urutannya terbaca sama. */
export function ExpenseSection({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h2 className="mb-1 flex items-center gap-2 text-[13px] font-semibold tracking-tight">
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">{number}</span>
        {title}
      </h2>
      <div className="min-w-0 divide-y divide-border/60">{children}</div>
    </section>
  );
}

/** Baris isian: label di kiri, kontrol di kanan; di layar sempit label di atas. */
export function FormRow({ htmlFor, label, error, children }: { htmlFor?: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 items-center gap-x-6 gap-y-1.5 py-3 md:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
      <Label htmlFor={htmlFor} className="min-w-0 text-[13px] font-medium leading-5">{label}</Label>
      <div className="min-w-0 md:[&_input]:text-[13px]">
        {children}
        {error && <p role="alert" className="mt-1.5 text-[12px] text-destructive">{error}</p>}
      </div>
    </div>
  );
}

/** Baris baca saja: teks biasa, bukan kotak yang terlihat bisa diketik. */
export function DetailRow({ label, strong, children }: { label: string; strong?: boolean; children?: ReactNode }) {
  const empty = children === null || children === undefined || children === '';
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,42fr)_minmax(0,58fr)] items-baseline gap-x-6 py-2.5">
      <span className="min-w-0 text-[13px] leading-5 text-muted-foreground">{label}</span>
      <div className={cn('min-w-0 break-words text-[13px] leading-5 text-foreground', strong && 'font-semibold tabular-nums')}>
        {empty ? '—' : children}
      </div>
    </div>
  );
}

/** Lampiran tersimpan: nama berkasnya, sekali klik langsung terunduh atau terbuka. */
export function AttachmentButton({ name, disabled, onClick }: { name: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" className="max-w-full" disabled={disabled} onClick={onClick}>
      <Download /><span className="truncate">{name}</span>
    </Button>
  );
}
