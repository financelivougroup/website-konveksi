import { useState } from 'react';
import { Users } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import {
  gelarDraftTotalPcsPerGelar,
  gelarNumber,
  gelarRowTotal,
  gelarTotals,
  type GelarDraftRow,
  type GelarSharedDraft,
} from '@/lib/markerGelar';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';
import * as orders from '@/services/productionOrders';

const decimal = (value: number) => value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pcsNumber = (value: number) => value.toLocaleString('id-ID', { maximumFractionDigits: 4 });
const signedLabel = (date: string) => {
  const parsed = date ? new Date(`${date}T00:00:00`) : null;
  return parsed && !Number.isNaN(parsed.getTime())
    ? parsed.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';
};

function pcsLabel(own: number | null, total: number | null): string {
  if (own == null) return '—';
  if (total == null || Math.abs(total - own) < 1e-9) return pcsNumber(own);
  return `${pcsNumber(own)} / ${pcsNumber(total)}`;
}

function ownerLabel(row: GelarDraftRow): string {
  const owner = row.members.find(member => member.orderId === row.ownerOrderId);
  return owner?.product?.trim() || row.ownerOrderId || 'order lain';
}

function orderLabel(order: orders.ShareableOrder): string {
  const product = order.product?.trim() || order.id;
  return order.clientProductionCode ? `${product} · ${order.clientProductionCode}` : product;
}

interface Props {
  orderId: string;
  rows: readonly GelarDraftRow[];
  picId: string;
  date: string;
  people: readonly RegisterPenjahitRow[];
  locked: boolean;
  onRowChange: (index: number, patch: Partial<GelarDraftRow>) => void;
  onPicChange: (picId: string) => void;
  onDateChange: (date: string) => void;
}

/**
 * Tabel "GELAR KAIN" persis urutan sheet: NO · WORKCODE KAIN · WARNA KAIN ·
 * PANJANG 1 GELAR · JUMLAH GELAR · PCS/GELAR · TOTAL PANJANG · NOTES · TTD,
 * dengan footer total lembar + total meter.
 *
 * Baris milik order lain (isOwner=false) ditampilkan read-only; baris milik
 * order ini bisa dibagikan ke order lain lewat dialog "Bersama".
 *
 * Total panjang dan footer dihitung dari input, bukan disimpan: server hanya
 * menyimpan panjang/jumlah, jadi angka turunan tidak bisa berbeda dari
 * datanya.
 */
export function GelarKainCard({
  orderId, rows, picId, date, people, locked, onRowChange, onPicChange, onDateChange,
}: Props) {
  const totals = gelarTotals(rows.map(row => ({
    panjangPerGelar: gelarNumber(row.panjangPerGelar),
    jumlahGelar: gelarNumber(row.jumlahGelar),
  })));
  const ttd = signedLabel(date);

  const [shareIndex, setShareIndex] = useState<number | null>(null);
  const [shareable, setShareable] = useState<orders.ShareableOrder[]>([]);
  const [shareError, setShareError] = useState('');
  const [shareLoading, setShareLoading] = useState(false);
  const shareRow = shareIndex == null ? null : rows[shareIndex] ?? null;

  function openShare(index: number) {
    setShareIndex(index);
    setShareError('');
    setShareLoading(true);
    void orders.fetchShareableOrders()
      .then(result => {
        if (result.error || !result.data) {
          setShareError(result.error?.message ?? 'Order gagal dimuat');
          setShareable([]);
          return;
        }
        setShareable(result.data);
      })
      .catch((failure: unknown) => setShareError(failure instanceof Error ? failure.message : 'Order gagal dimuat'))
      .finally(() => setShareLoading(false));
  }

  function updateShare(entryIndex: number, patch: Partial<GelarSharedDraft>) {
    if (shareIndex == null || !shareRow) return;
    const next = shareRow.sharedWith.map((entry, index) => (index === entryIndex ? { ...entry, ...patch } : entry));
    onRowChange(shareIndex, { sharedWith: next });
  }

  function addShare() {
    if (shareIndex == null || !shareRow) return;
    onRowChange(shareIndex, { sharedWith: [...shareRow.sharedWith, { orderId: '', pcsPerGelar: '' }] });
  }

  function removeShare(entryIndex: number) {
    if (shareIndex == null || !shareRow) return;
    onRowChange(shareIndex, { sharedWith: shareRow.sharedWith.filter((_, index) => index !== entryIndex) });
  }

  function optionsFor(entry: GelarSharedDraft) {
    if (!shareRow) return [];
    const chosen = new Set(shareRow.sharedWith.map(item => item.orderId).filter(Boolean));
    return shareable.filter(order => order.id !== orderId
      && (order.id === entry.orderId || !chosen.has(order.id)));
  }

  function hasUnusedOrder(): boolean {
    if (!shareRow) return false;
    const chosen = new Set(shareRow.sharedWith.map(item => item.orderId).filter(Boolean));
    return shareable.some(order => order.id !== orderId && !chosen.has(order.id));
  }

  return <Card aria-label="Gelar kain">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-2">
      <CardTitle className="text-[13px]">Gelar Kain</CardTitle>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="gelar-pic" className="text-sm font-medium leading-5">Person in charge</Label>
          <Select value={picId} disabled={locked} onValueChange={onPicChange}>
            <SelectTrigger id="gelar-pic" aria-label="Person in charge gelar" className="h-8 w-[190px] text-[12px]">
              <SelectValue placeholder="Pilih karyawan" />
            </SelectTrigger>
            <SelectContent>
              {people.map(person => <SelectItem key={person.id} value={String(person.id)}>{person.picPenjahit}</SelectItem>)}
              {picId && !people.some(person => String(person.id) === picId) && <SelectItem value={picId}>{picId} (tersimpan)</SelectItem>}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="gelar-date" className="text-sm font-medium leading-5">Tanggal gelar</Label>
          <AppDatePicker id="gelar-date" aria-label="Tanggal gelar" className="h-8 w-[190px] text-[12px] [&>input]:h-8 [&>input]:text-[12px] [&>button]:h-8"
            disabled={locked} value={date} onChange={onDateChange} />
        </div>
      </div>
    </CardHeader>
    <CardContent className="space-y-2">
      <Card className={BOM_TABLE_CARD}><CardContent className={`${BOM_TABLE_CONTENT} overflow-x-auto`}>
        <Table className={`${BOM_TABLE} min-w-[1080px]`}>
          <TableHeader><TableRow>
            <TableHead className="w-10">No</TableHead>
            <TableHead>Workcode kain</TableHead>
            <TableHead>Warna kain</TableHead>
            <TableHead className="!text-right">Panjang 1 gelar (meter)</TableHead>
            <TableHead className="!text-right">Jumlah gelar (lembar)</TableHead>
            <TableHead className="!text-right">Pcs/gelar</TableHead>
            <TableHead className="!text-right">Total panjang</TableHead>
            <TableHead>Notes</TableHead>
            <TableHead>Ttd</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((row, index) => {
              const rowLocked = locked || !row.isOwner;
              const total = gelarRowTotal({ panjangPerGelar: gelarNumber(row.panjangPerGelar), jumlahGelar: gelarNumber(row.jumlahGelar) });
              const ownPcs = gelarNumber(row.pcsPerGelar);
              const totalPcs = row.isOwner ? gelarDraftTotalPcsPerGelar(row) : (row.totalPcsPerGelar ?? ownPcs);
              return <TableRow key={row.color}>
                <TableCell className="tabular-nums text-[12px] text-muted-foreground">{index + 1}</TableCell>
                <TableCell><Input aria-label={`Workcode kain ${row.color}`} disabled={rowLocked} value={row.workCode}
                  onChange={event => onRowChange(index, { workCode: event.target.value })} /></TableCell>
                <TableCell className="whitespace-nowrap text-[12px] font-medium">
                  <div>{row.color}</div>
                  {!row.isOwner && <Badge variant="outline" className="mt-0.5 h-5 px-1.5 text-[10px] font-normal">
                    Ikut marker {ownerLabel(row)}
                  </Badge>}
                </TableCell>
                <TableCell><Input aria-label={`Panjang 1 gelar ${row.color} (meter)`} type="number" min={0} step={0.01} inputMode="decimal"
                  disabled={rowLocked} value={row.panjangPerGelar}
                  onChange={event => onRowChange(index, { panjangPerGelar: event.target.value })} /></TableCell>
                <TableCell><Input aria-label={`Jumlah gelar ${row.color} (lembar)`} type="number" min={0} step={1} inputMode="numeric"
                  disabled={rowLocked} value={row.jumlahGelar}
                  onChange={event => onRowChange(index, { jumlahGelar: event.target.value })} /></TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">
                  <div className="flex items-center justify-end gap-1">
                    <span>{pcsLabel(ownPcs, totalPcs)}</span>
                    {row.isOwner && <Button type="button" variant="ghost" size="icon" className="size-7"
                      aria-label={`Bersama ${row.color}`} title="Bersama" disabled={locked} onClick={() => openShare(index)}>
                      <Users className="h-4 w-4" />
                    </Button>}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{total == null ? '—' : decimal(total)}</TableCell>
                <TableCell><Input aria-label={`Notes gelar ${row.color}`} disabled={rowLocked} value={row.notes}
                  onChange={event => onRowChange(index, { notes: event.target.value })} /></TableCell>
                <TableCell className="whitespace-nowrap text-[12px]">{ttd}</TableCell>
              </TableRow>;
            })}
            {rows.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-[12px] text-slate-500">Belum ada warna dari rencana variasi.</TableCell></TableRow>}
          </TableBody>
          <tfoot><TableRow>
            <TableCell colSpan={5} className="text-[12px] font-semibold">Total</TableCell>
            <TableCell className="text-right text-[12px] font-semibold tabular-nums">{totals.lembar} lembar</TableCell>
            <TableCell className="text-right text-[12px] font-semibold tabular-nums">{decimal(totals.meter)} meter</TableCell>
            <TableCell colSpan={2} />
          </TableRow></tfoot>
        </Table>
      </CardContent></Card>
    </CardContent>

    <Dialog open={shareIndex != null} onOpenChange={open => { if (!open) setShareIndex(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">Marker bersama{shareRow ? ` — ${shareRow.color}` : ''}</DialogTitle>
        </DialogHeader>
        {shareRow && <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="share-own-pcs" className="text-sm font-medium">Pcs/gelar order ini</Label>
            <Input id="share-own-pcs" type="number" min={0} step={0.01} inputMode="decimal"
              aria-label={`Pcs/gelar order ini ${shareRow.color}`} className="h-8 w-32 text-right text-[12px]"
              disabled={locked} value={shareRow.pcsPerGelar}
              onChange={event => { if (shareIndex != null) onRowChange(shareIndex, { pcsPerGelar: event.target.value }); }} />
          </div>
          <div className="space-y-2">
            {shareRow.sharedWith.map((entry, entryIndex) => {
              const options = optionsFor(entry);
              return <div key={entryIndex} className="flex items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <Label className="text-sm font-medium">Order</Label>
                  <Select value={entry.orderId || undefined} disabled={locked}
                    onValueChange={value => updateShare(entryIndex, { orderId: value })}>
                    <SelectTrigger aria-label={`Order bersama ${shareRow.color} ${entryIndex + 1}`} className="h-8 text-[12px]">
                      <SelectValue placeholder="Pilih order" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map(order => <SelectItem key={order.id} value={order.id}>{orderLabel(order)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-sm font-medium">Pcs/gelar</Label>
                  <Input type="number" min={0} step={0.01} inputMode="decimal"
                    aria-label={`Pcs/gelar order bersama ${shareRow.color} ${entryIndex + 1}`}
                    className="h-8 w-24 text-right text-[12px]" disabled={locked} value={entry.pcsPerGelar}
                    onChange={event => updateShare(entryIndex, { pcsPerGelar: event.target.value })} />
                </div>
                <Button type="button" variant="ghost" size="default" className="h-8 px-2 text-[11px]" disabled={locked}
                  onClick={() => removeShare(entryIndex)}>Hapus</Button>
              </div>;
            })}
          </div>
          {shareError && <p role="alert" className="text-[12px] text-destructive">{shareError}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" disabled={locked || shareLoading || !hasUnusedOrder()}
              onClick={addShare}>Tambah order</Button>
            <Button type="button" size="sm" onClick={() => setShareIndex(null)}>Selesai</Button>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  </Card>;
}
