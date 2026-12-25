import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, LoaderCircle, Search, Unlink } from 'lucide-react';

import { BrandBadge } from '@/components/BrandBadge';
import { LoadError } from '@/components/LoadError';
import { PillTabs } from '@/components/Production/PillTabs';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import type { DesignLink } from '@/lib/designLinks';
import type { Design } from '@/lib/designRegister';
import { notify } from '@/lib/notify';
import { groupDesigns, type SamplingDesignGroup } from '@/lib/samplingDesign';
import { cn } from '@/lib/utils';
import * as designLinkSvc from '@/services/designLinks';
import * as samplingSvc from '@/services/sampling';
import type { SamplingRequest } from '@/types/sampling';

const keyOf = (link: Pick<DesignLink, 'clientId' | 'productId'>) => `${link.clientId}|${link.productId}`;

interface ProductionNamesProps {
  links: DesignLink[];
  register: Design[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
  onClose: () => void;
}

/** Memasangkan nama produksi (Gena Pants) dengan desain sample asalnya (Pleats Pants). */
export function ProductionNames({ links, register, canWrite, onChanged, onClose }: ProductionNamesProps) {
  const [requests, setRequests] = useState<SamplingRequest[]>();
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'open' | 'all'>(() => links.some(link => !link.sampleCode) ? 'open' : 'all');
  /** Baris yang baru dipasangkan tetap terlihat sampai tab diganti, supaya mudah dikoreksi. */
  const [pinned, setPinned] = useState<ReadonlySet<string>>(() => new Set(links.filter(link => !link.sampleCode).map(keyOf)));
  const [saving, setSaving] = useState<string>();

  useEffect(() => {
    let live = true;
    void samplingSvc.listAll().then(result => {
      if (!live) return;
      if (result.error) { setLoadError(result.error.message); return; }
      setLoadError(undefined);
      setRequests(result.data);
    });
    return () => { live = false; };
  }, [attempt]);

  const designs = useMemo(() => {
    const byClient = new Map<string, SamplingDesignGroup[]>();
    if (requests) for (const clientId of new Set(links.map(link => link.clientId))) byClient.set(clientId, groupDesigns(requests, register, clientId));
    return byClient;
  }, [links, register, requests]);

  const open = links.filter(link => !link.sampleCode).length;
  const term = query.trim().toLowerCase();
  const rows = links.filter(link => (view === 'all' || !link.sampleCode || pinned.has(keyOf(link)))
    && (!term || [link.client, link.product, link.productId, link.sampleProduct, link.sampleCode].some(value => value?.toLowerCase().includes(term))));

  function changeView(next: 'open' | 'all') {
    setView(next);
    setPinned(new Set(links.filter(link => !link.sampleCode).map(keyOf)));
  }

  async function save(link: DesignLink, design: SamplingDesignGroup | null) {
    if (saving || (design?.code ?? null) === link.sampleCode) return;
    setSaving(keyOf(link));
    try {
      await designLinkSvc.save({ clientId: link.clientId, productId: link.productId, sampleCode: design?.code ?? null });
      await onChanged();
      notify.success(design ? `${link.product} tersambung ke ${design.product}.` : `Sambungan ${link.product} dilepas.`);
    } catch (failure) {
      notify.error(failure, 'Sambungan gagal disimpan.');
    } finally { setSaving(undefined); }
  }

  return <Dialog open onOpenChange={next => { if (!next && !saving) onClose(); }}>
    <DialogContent className="flex max-h-[88dvh] w-[calc(100vw-24px)] max-w-[880px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[880px]">
      <DialogHeader className="shrink-0 px-5 pb-3 pt-4 text-left">
        <DialogTitle>Nama Produksi</DialogTitle>
        <DialogDescription className="sr-only">Pasangkan nama produksi dengan desain sample.</DialogDescription>
      </DialogHeader>
      <div className="flex shrink-0 flex-col gap-2 px-5 pb-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1 sm:max-w-[280px]">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Cari nama produksi" placeholder="Cari nama atau kode" value={query} onChange={event => setQuery(event.target.value)} className="h-8 rounded-lg pl-8 text-[13px] shadow-none md:text-[13px]" />
        </div>
        <PillTabs
          size="sm"
          className="sm:ml-auto"
          aria-label="Pilih daftar nama produksi"
          active={view}
          onChange={changeView}
          items={[{ id: 'open', label: `Belum tersambung ${open}` }, { id: 'all', label: `Semua ${links.length}` }]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t">
        {loadError ? <LoadError error={loadError} onRetry={() => { setLoadError(undefined); setAttempt(value => value + 1); }} />
          : rows.length === 0 ? <p role="status" className="px-5 py-10 text-center text-[13px] text-muted-foreground">{term ? 'Tidak ada yang cocok' : 'Semua sudah tersambung'}</p>
          : <ul>
            {rows.map(link => <li key={keyOf(link)} data-production-name={link.productId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b px-5 py-2.5 last:border-b-0 sm:grid-cols-[88px_minmax(0,1fr)_72px_300px]">
              <span className="flex items-center max-sm:order-2"><BrandBadge brand={link.client} /></span>
              <span className="min-w-0 max-sm:order-1">
                <span className="block truncate text-[13px] font-medium leading-[18px]">{link.product ?? '—'}</span>
                <span className="block truncate text-[11px] leading-4 text-muted-foreground">{link.productId}</span>
              </span>
              <span className="whitespace-nowrap text-right text-[12px] tabular-nums text-muted-foreground max-sm:hidden">{link.orders} order</span>
              <span className="min-w-0 max-sm:order-3 max-sm:col-span-2">
                {!canWrite
                  ? <span className={cn('block truncate text-[13px]', !link.sampleCode && 'text-muted-foreground')}>{link.sampleCode ? `${link.sampleProduct ?? link.sampleCode} · ${link.sampleCode}` : 'Belum tersambung'}</span>
                  : !requests ? <Skeleton className="h-9 w-full" />
                  : <DesignCombobox link={link} designs={designs.get(link.clientId) ?? []} saving={saving === keyOf(link)} disabled={Boolean(saving)} onSelect={design => { void save(link, design); }} />}
              </span>
            </li>)}
          </ul>}
      </div>
    </DialogContent>
  </Dialog>;
}

function DesignCombobox({ link, designs, saving, disabled, onSelect }: {
  link: DesignLink; designs: SamplingDesignGroup[]; saving: boolean; disabled: boolean; onSelect: (design: SamplingDesignGroup | null) => void;
}) {
  const [open, setOpen] = useState(false);
  function pick(design: SamplingDesignGroup | null) { setOpen(false); onSelect(design); }
  return <Popover open={open} onOpenChange={setOpen} modal>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={`Desain sample untuk ${link.product ?? link.productId}`} disabled={disabled} className="h-9 w-full justify-between gap-2 px-3 text-[13px] font-normal shadow-none">
        <span className={cn('min-w-0 truncate', !link.sampleCode && 'text-muted-foreground')}>{link.sampleCode ? `${link.sampleProduct ?? link.sampleCode} · ${link.sampleCode}` : 'Pilih desain sample'}</span>
        {saving ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ChevronsUpDown aria-hidden="true" className="size-4 opacity-50" />}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" collisionPadding={12} className="w-[var(--radix-popover-trigger-width)] min-w-[300px] p-0">
      <Command>
        <CommandInput placeholder="Cari desain atau kode" />
        <CommandList className="max-h-[min(300px,calc(var(--radix-popover-content-available-height)-3rem))] overscroll-contain">
          <CommandGroup>
            {designs.map(design => <CommandItem key={design.code} value={`${design.product} ${design.code}`} onSelect={() => pick(design)} className="h-9 cursor-pointer gap-2 max-md:min-h-11">
              <Check aria-hidden="true" className={cn('size-4', design.code !== link.sampleCode && 'opacity-0')} />
              <span className="min-w-0 flex-1 truncate font-medium">{design.product}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{design.code}</span>
            </CommandItem>)}
          </CommandGroup>
          {link.sampleCode && <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="lepas sambungan" onSelect={() => pick(null)} className="h-9 cursor-pointer gap-2 text-destructive max-md:min-h-11"><Unlink aria-hidden="true" className="size-4" />Lepas sambungan</CommandItem>
            </CommandGroup>
          </>}
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>;
}
