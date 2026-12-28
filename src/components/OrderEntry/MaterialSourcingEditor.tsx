import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { Section } from '@/components/OrderEntry/Section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent } from '@/components/ui/card';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { materialRequirement, totalMaterialPlan, productionSizes, sizedRequirement } from '@/lib/materialRequirement';
import { materialScope, type MaterialHint, catalogPriceText, newSourcingRow, rateForSize, removeSourcingRow, updateSourcingRow, type SourcingDraftRow } from '@/lib/materialSourcingDraft';
import type { MaterialProvidedBy } from '@/services/productionOrders';

interface Props {
  title: string;
  sourcingRows: SourcingDraftRow[];
  setSourcingRows: Dispatch<SetStateAction<SourcingDraftRow[]>>;
  sourcingEditable: boolean;
  sourcingBusy: boolean;
  sourcingLoading: boolean;
  sourcingIssue: string | null;
  sourcingError: string | null;
  catalog?: readonly MaterialHint[];
  catalogPrices?: ReadonlyMap<string, number | null>;
  watchedVariations: Parameters<typeof productionSizes>[0];
  children?: ReactNode;
}

export function MaterialSourcingEditor({ title, sourcingRows, setSourcingRows, sourcingEditable,
  sourcingBusy, sourcingLoading, sourcingIssue, sourcingError, catalogPrices = new Map(), catalog, watchedVariations, children }: Props) {
  return (
    <Section
      title={title}
      action={sourcingEditable ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-[11px]"
          disabled={sourcingBusy}
          onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
        >
          <Plus className="h-3.5 w-3.5" /> Tambah material lain
        </Button>
      ) : null}
    >
      <div className="space-y-3">
        {sourcingLoading ? (
          <p className="text-[12px] text-slate-500">
            <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Memuat material…
          </p>
        ) : (
          <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
            <datalist id="shipment-units">
              {['pax', 'roll', 'pcs', 'pack', 'm', 'yard', 'kg', 'lembar'].map(unit => <option key={unit} value={unit} />)}
            </datalist>
            <Table className={`${BOM_TABLE} min-w-[940px] table-fixed [&_td]:px-2 [&_th]:px-2 [&_td]:[overflow-wrap:anywhere]`}>
              <TableHeader><TableRow>
                <TableHead>Material</TableHead>
                <TableHead className="w-[13%]">Kategori</TableHead>
                <TableHead className="w-[150px] !text-right">Qty/pcs</TableHead>
                <TableHead className="w-[13%] !text-right">Kebutuhan</TableHead>
                <TableHead className="w-[128px]">Penyedia</TableHead>
                <TableHead className="w-[12%] !text-right">Qty Kirim</TableHead>
                <TableHead className="w-[112px]">Satuan Kirim</TableHead>
                {sourcingEditable && <TableHead className="w-12 !text-right">Aksi</TableHead>}
              </TableRow></TableHeader>
              <TableBody>
                {sourcingRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={sourcingEditable ? 8 : 7} className="text-[12px] text-slate-500">
                      {sourcingEditable ? (
                        <span className="flex flex-wrap items-center justify-center gap-2">
                          Belum ada material pada BOM order ini.
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2.5 text-[11px]"
                            disabled={sourcingBusy}
                            onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
                          >
                            <Plus className="h-3.5 w-3.5" /> Tambah material
                          </Button>
                        </span>
                      ) : (
                        <span className="block text-center">Belum ada material pada BOM order ini.</span>
                      )}
                    </TableCell>
                  </TableRow>
                )}
                {sourcingRows.map((row, index) => {
                  const isClient = row.providedBy === 'CLIENT';
                  const clientLabel = <span className="bg-blue-100 text-blue-800">Client</span>;
                  const konveksiLabel = <span className="bg-green-100 text-green-800">Konveksi</span>;
                  const rowLabel = index + 1;
                  const scope = materialScope(row, watchedVariations, catalog);
                  const sizes = productionSizes(scope.plans);
                  const materialPlan = totalMaterialPlan(scope.plans);
                  const rates = sizes.map(size => ({ size, qtyPerPiece: rateForSize(row, size) }));
                  const needed = row.sizeRates
                    ? sizedRequirement(rates, scope.plans)
                    : materialRequirement(row.qtyPerPiece, materialPlan);
                  return (
                    <TableRow key={row.key}>
                      <TableCell>
                        {sourcingEditable ? (
                          <Input
                            aria-label={`Material ${rowLabel}`}
                            value={row.materialId}
                            disabled={sourcingBusy}
                            placeholder="ID material"
                            className="h-8 text-[13px]"
                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { materialId: event.target.value }))}
                          />
                        ) : (row.materialId || '—')}
                        {(scope.colors.length > 1 || scope.color != null) && (sourcingEditable ? (
                          <Select value={scope.invalid ? '' : scope.color === null ? 'all' : `color:${scope.color}`}
                            disabled={sourcingBusy} onValueChange={value => {
                              if (value) setSourcingRows(rows => updateSourcingRow(rows, row.key, {
                                variationColor: value === 'all' ? null : value.slice('color:'.length),
                              }));
                            }}>
                            <SelectTrigger className="mt-1 h-8 w-full text-xs" aria-label={`Warna variasi material ${rowLabel}`}
                              aria-invalid={scope.invalid}><SelectValue placeholder="Pilih warna" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">Semua warna</SelectItem>
                              {scope.colors.map(color => <SelectItem key={color} value={`color:${color}`}>{color}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ) : <div>{scope.color ?? 'Semua warna'}</div>)}
                      </TableCell>
                      <TableCell className="text-[12px] text-slate-600">
                        {sourcingEditable ? (
                          <Input
                            aria-label={`Kategori material ${rowLabel}`}
                            value={row.category}
                            disabled={sourcingBusy}
                            placeholder="fabric / accessories"
                            className="h-8 text-[12px]"
                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { category: event.target.value }))}
                          />
                        ) : (row.category || '—')}
                      </TableCell>
                      <TableCell className="text-right">
                        {sourcingEditable && <Select value={row.sizeRates ? 'sized' : 'shared'} disabled={sourcingBusy}
                          onValueChange={mode => setSourcingRows(rows => updateSourcingRow(rows, row.key, {
                            sizeRates: mode === 'sized' ? [] : undefined,
                          }))}>
                          <SelectTrigger className="mb-1 h-8 text-xs" aria-label={`Berlaku untuk material ${rowLabel}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="shared">Semua size</SelectItem>
                            <SelectItem value="sized">Per size</SelectItem>
                          </SelectContent>
                        </Select>}
                        {row.sizeRates ? <div className="space-y-1">
                          {rates.map(({ size, qtyPerPiece }) => <label key={size} className="flex items-center justify-between gap-1">
                            <span>{size}</span>
                            {sourcingEditable ? <Input inputMode="decimal" aria-label={`Qty per pcs material ${rowLabel} size ${size}`}
                              value={qtyPerPiece} placeholder="—" disabled={sourcingBusy}
                              className="min-w-0 flex-1 px-2 text-right text-xs tabular-nums md:text-xs"
                              onChange={event => {
                                const next = event.target.value;
                                setSourcingRows(rows => rows.map(item => item.key !== row.key ? item : {
                                  ...item, sizeRates: [...(item.sizeRates ?? []).filter(rate => rate.size !== size), { size, qtyPerPiece: next }],
                                }));
                              }} /> : <span>{qtyPerPiece || '—'}</span>}
                          </label>)}
                        </div> : sourcingEditable ? (
                          <Input
                            aria-label={`Qty per pcs material ${rowLabel}`}
                            inputMode="decimal"
                            value={row.qtyPerPiece}
                            placeholder="—"
                            disabled={sourcingBusy}
                            className="px-2 text-right text-xs tabular-nums md:text-xs"
                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { qtyPerPiece: event.target.value }))}
                          />
                        ) : (row.qtyPerPiece || '—')}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div className="flex items-center justify-end gap-1">
                          <span>{needed}</span>
                          {sourcingEditable ? (
                            <Input aria-label={`Satuan BOM material ${rowLabel}`} placeholder="Unit"
                              className="max-w-14 px-1 text-xs md:text-xs" value={row.unit} disabled={sourcingBusy}
                              onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { unit: event.target.value }))} />
                          ) : <span>{row.unit}</span>}
                        </div>
                      </TableCell>
                      <TableCell>
                        {sourcingEditable ? (
                          <Select
                            value={row.providedBy}
                            disabled={sourcingBusy}
                            onValueChange={(value) => setSourcingRows(rows => updateSourcingRow(rows, row.key, {
                              providedBy: value as MaterialProvidedBy,
                              // Harga milik konveksi; pindah ke client mengosongkannya.
                              ...(value === 'CLIENT' ? { unitPrice: '' } : {}),
                              // Qty Kirim hanya untuk material yang dikirim client.
                              ...(value === 'KONVEKSI' ? {
                                shippedQty: '', shippedUnit: '',
                                unitPrice: row.unitPrice || catalogPriceText(catalogPrices, row.materialId),
                              } : {}),
                            }))}
                          >
                            <SelectTrigger aria-label={`Disediakan oleh material ${rowLabel}`} className="h-8 text-[12px]" aria-required>
                              <SelectValue placeholder="Pilih penyedia" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="CLIENT">{clientLabel}</SelectItem>
                              <SelectItem value="KONVEKSI">{konveksiLabel}</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (isClient ? clientLabel : row.providedBy === 'KONVEKSI' ? konveksiLabel : '—')}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {sourcingEditable ? (
                          <Input aria-label={`Qty Kirim material ${rowLabel}`} inputMode="decimal"
                            className="px-2 text-right text-xs tabular-nums md:text-xs" value={isClient ? row.shippedQty : ''}
                            disabled={sourcingBusy || !isClient} placeholder="—"
                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { shippedQty: event.target.value }))} />
                        ) : (isClient ? (row.shippedQty || '—') : '—')}
                      </TableCell>
                      <TableCell>
                        {sourcingEditable ? (
                          <Input aria-label={`Satuan Kirim material ${rowLabel}`} list="shipment-units" maxLength={50}
                            className="px-2 text-xs md:text-xs" value={isClient ? row.shippedUnit : ''} disabled={sourcingBusy || !isClient} placeholder="—"
                            onChange={event => setSourcingRows(rows => updateSourcingRow(rows, row.key, { shippedUnit: event.target.value }))} />
                        ) : (isClient ? (row.shippedUnit || '—') : '—')}
                      </TableCell>
                      {sourcingEditable && (
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            disabled={sourcingBusy}
                            aria-label={`Hapus material ${rowLabel}`}
                            onClick={() => setSourcingRows(rows => removeSourcingRow(rows, row.key))}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent></Card>
        )}
        {sourcingEditable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-full text-[12px]"
            disabled={sourcingBusy}
            onClick={() => setSourcingRows(rows => [...rows, newSourcingRow()])}
          >
            <Plus className="h-3.5 w-3.5" /> Tambah material lain
          </Button>
        )}
        {children}
        {(sourcingIssue || sourcingError) && <p role="alert" className="text-[12px] text-rose-600">{sourcingIssue || sourcingError}</p>}
      </div>
    </Section>
  );
}
