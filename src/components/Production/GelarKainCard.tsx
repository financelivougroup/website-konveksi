import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { gelarNumber, gelarRowTotal, gelarTotals, type GelarDraftRow } from '@/lib/markerGelar';
import type { RegisterPenjahitRow } from '@/services/registerPenjahit';

const decimal = (value: number) => value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedLabel = (date: string) => {
  const parsed = date ? new Date(`${date}T00:00:00`) : null;
  return parsed && !Number.isNaN(parsed.getTime())
    ? parsed.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';
};

interface Props {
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
 * PANJANG 1 GELAR · JUMLAH GELAR · TOTAL PANJANG · SISA KAIN · NOTES · TTD,
 * dengan footer total lembar + total meter.
 *
 * Total panjang dan footer dihitung dari input, bukan disimpan: server hanya
 * menyimpan panjang/jumlah, jadi angka turunan tidak bisa berbeda dari
 * datanya.
 */
export function GelarKainCard({ rows, picId, date, people, locked, onRowChange, onPicChange, onDateChange }: Props) {
  const totals = gelarTotals(rows.map(row => ({
    panjangPerGelar: gelarNumber(row.panjangPerGelar),
    jumlahGelar: gelarNumber(row.jumlahGelar),
  })));
  const ttd = signedLabel(date);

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
        <Table className={`${BOM_TABLE} min-w-[980px]`}>
          <TableHeader><TableRow>
            <TableHead className="w-10">No</TableHead>
            <TableHead>Workcode kain</TableHead>
            <TableHead>Warna kain</TableHead>
            <TableHead className="!text-right">Panjang 1 gelar (meter)</TableHead>
            <TableHead className="!text-right">Jumlah gelar (lembar)</TableHead>
            <TableHead className="!text-right">Total panjang</TableHead>
            <TableHead className="!text-right">Sisa kain (meter)</TableHead>
            <TableHead>Notes</TableHead>
            <TableHead>Ttd</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((row, index) => {
              const total = gelarRowTotal({ panjangPerGelar: gelarNumber(row.panjangPerGelar), jumlahGelar: gelarNumber(row.jumlahGelar) });
              return <TableRow key={row.color}>
                <TableCell className="tabular-nums text-[12px] text-muted-foreground">{index + 1}</TableCell>
                <TableCell><Input aria-label={`Workcode kain ${row.color}`} disabled={locked} value={row.workCode}
                  onChange={event => onRowChange(index, { workCode: event.target.value })} /></TableCell>
                <TableCell className="whitespace-nowrap text-[12px] font-medium">{row.color}</TableCell>
                <TableCell><Input aria-label={`Panjang 1 gelar ${row.color} (meter)`} type="number" min={0} step={0.01} inputMode="decimal"
                  disabled={locked} value={row.panjangPerGelar}
                  onChange={event => onRowChange(index, { panjangPerGelar: event.target.value })} /></TableCell>
                <TableCell><Input aria-label={`Jumlah gelar ${row.color} (lembar)`} type="number" min={0} step={1} inputMode="numeric"
                  disabled={locked} value={row.jumlahGelar}
                  onChange={event => onRowChange(index, { jumlahGelar: event.target.value })} /></TableCell>
                <TableCell className="text-right tabular-nums text-[12px]">{total == null ? '—' : decimal(total)}</TableCell>
                <TableCell><Input aria-label={`Sisa kain ${row.color} (meter)`} type="number" min={0} step={0.01} inputMode="decimal"
                  disabled={locked} value={row.sisaKain}
                  onChange={event => onRowChange(index, { sisaKain: event.target.value })} /></TableCell>
                <TableCell><Input aria-label={`Notes gelar ${row.color}`} disabled={locked} value={row.notes}
                  onChange={event => onRowChange(index, { notes: event.target.value })} /></TableCell>
                <TableCell className="whitespace-nowrap text-[12px]">{ttd}</TableCell>
              </TableRow>;
            })}
            {rows.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-[12px] text-slate-500">Belum ada warna dari rencana variasi.</TableCell></TableRow>}
          </TableBody>
          <tfoot><TableRow>
            <TableCell colSpan={4} className="text-[12px] font-semibold">Total</TableCell>
            <TableCell className="text-right text-[12px] font-semibold tabular-nums">{totals.lembar} lembar</TableCell>
            <TableCell className="text-right text-[12px] font-semibold tabular-nums">{decimal(totals.meter)} meter</TableCell>
            <TableCell colSpan={3} />
          </TableRow></tfoot>
        </Table>
      </CardContent></Card>
    </CardContent>
  </Card>;
}
