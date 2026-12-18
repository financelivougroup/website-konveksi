import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, RefreshCw, Search } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { searchClientOrders, type PdffOrder } from '@/lib/clientProductionCodes';
import { fetchAvailablePdff } from '@/services/clientProductionCodes';
import { T_CODE } from '@/lib/tableStyles';
import { cn } from '@/lib/utils';

interface ClientProductionCodePickerProps {
  onOpenChange: (open: boolean) => void;
  onSelect: (order: PdffOrder) => void;
}

// Mounted only while open: each session reloads eligibility, with no previous selection.
export function ClientProductionCodePicker({ onOpenChange, onSelect }: ClientProductionCodePickerProps) {
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [orders, setOrders] = useState<PdffOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchAvailablePdff().then(rows => {
      if (active) setOrders(rows);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [revision]);

  const loading = !orders && !failed;
  const results = useMemo(() => searchClientOrders(orders ?? [], keyword), [orders, keyword]);
  const selected = results.find(order => order.code === selectedId);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle className="text-[14px]">Ambil kode produksi client</DialogTitle>
          <DialogDescription className="sr-only">Pilih PDFF Pancake yang belum masuk produksi.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="Cari kode produksi, nomor order, atau kode client…"
                className={`h-9 pl-8 text-[13px] ${T_CODE}`}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => {
                setSelectedId(null);
                setOrders(null);
                setFailed(false);
                setRevision(value => value + 1);
              }}
              className="h-9 shrink-0 text-[12px]"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Muat ulang
            </Button>
          </div>

          <div className="overflow-hidden rounded-lg border border-gray-200">
            <ScrollArea className="h-[320px]">
              {results.length === 0 ? (
                <div className="flex h-[120px] items-center justify-center text-[12px] text-slate-500">
                  {loading ? 'Memuat PDFF…' : failed ? <span role="alert">PDFF tidak dapat dimuat. Coba muat ulang.</span> : 'Tidak ada PDFF yang cocok.'}
                </div>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {results.map((order) => {
                    const isSelected = order.code === selectedId;
                    return (
                      <li key={order.code}>
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedId(order.code)}
                          onDoubleClick={() => onSelect(order)}
                          className={cn(
                            'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors',
                            isSelected ? 'bg-blue-50' : 'hover:bg-slate-50',
                          )}
                        >
                          <Check
                            className={cn(
                              'h-3.5 w-3.5 shrink-0 text-blue-700',
                              isSelected ? 'opacity-100' : 'opacity-0',
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-[13px] text-slate-800 ${T_CODE}`}>
                              {order.code}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              {order.brand} · {order.productId} · {order.product}
                            </span>
                            <span className="block text-[11px] text-slate-500">
                              {order.orderNumber}{order.date && ` · ${order.date}`}
                            </span>
                          </span>
                          <Badge
                            variant="outline"
                            className="shrink-0 border-slate-200 text-[10px] font-normal text-slate-600"
                          >
                            {order.clientCode}
                          </Badge>
                          <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-slate-600">
                            {order.quantity} pcs
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </ScrollArea>
          </div>

        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="h-8 text-[12px]"
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            className="h-8 text-[12px]"
            disabled={!selected}
            onClick={() => selected && onSelect(selected)}
          >
            Pakai kode ini
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}