import { useEffect, useState, type ChangeEventHandler, type ReactNode } from 'react';
import type { SamplingAttempt, SamplingRequestDetails, SamplingMaterialSource } from '@/types/sampling';
import { samplingAttemptVersion } from '@/lib/sampling';
import {
  SAMPLING_DATE_INVALID_MESSAGE, SAMPLING_DATE_REQUIRED_MESSAGE, SAMPLING_UNIT_OPTIONS,
  defaultSamplingUnit, normalizeSamplingDate, validateSamplingRequestDetails,
} from '@/lib/samplingFormErrors';
import * as catalog from '@/services/materialCatalog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { SamplingMediaField } from './SamplingMediaField';

/** New manual rows inherit the source's default unit; catalogue rows keep their own unit. */
function emptyMaterials(source: SamplingMaterialSource): SamplingRequestDetails['materials'] {
  return [{ materialId: '', name: '', category: '', quantity: 0, unit: defaultSamplingUnit(source) }];
}

interface Props {
  value: SamplingRequestDetails;
  disabled: boolean;
  onChange: (value: SamplingRequestDetails) => void;
  /** Product and Client controls stay owned by the page's existing guarded handlers. */
  children?: ReactNode[];
  sampleCode?: string;
  clientCode?: string;
  attempt?: Pick<SamplingAttempt, 'sequence'> | null;
  /** True once the page has been edited/submitted, so empty required fields get flagged. */
  showFieldErrors?: boolean;
  /** Photo Design Sample picker; the page owns file state, upload timing and persistence. */
  designPhotoChange?: ChangeEventHandler<HTMLInputElement>;
  designPhotoPreview?: { src: string; alt: string; onRemove?: () => void; removeLabel?: string } | null;
  designPhotoDisabled?: boolean;
  designPhotoError?: string;
}

/** Shared ordered create/edit Request fields; no frontend identifier allocator or upload simulation. */
export function SamplingRequestDetailsForm({ value, disabled, onChange, children, sampleCode, clientCode, attempt = null, showFieldErrors = false, designPhotoChange, designPhotoPreview, designPhotoDisabled = false, designPhotoError = '' }: Props) {
  // Freeze saved identities; newly added/manual rows use the exact client-entered detail.
  const [savedMaterialIds] = useState(value.materials.map(line => line.materialId).filter(Boolean));
  const [materials, setMaterials] = useState<catalog.MaterialCatalogRow[]>([]);
  const [error, setError] = useState('');
  const [changeSource, setChangeSource] = useState<SamplingRequestDetails['materialSource'] | null>(null);
  const [dateTouched, setDateTouched] = useState(false);
  useEffect(() => {
    if (value.materialSource !== 'KONVEKSI' || disabled) return;
    let alive = true;
    void catalog.list({ includeInactive: false }).then(result => {
      if (!alive) return;
      if (result.error) { setMaterials([]); setError(result.error.message); }
      else { setMaterials(result.data); setError(''); }
    });
    return () => { alive = false; };
  }, [value.materialSource, disabled]);
  function patch(next: Partial<SamplingRequestDetails>) { if (!disabled) onChange({ ...value, ...next }); }
  function source(next: SamplingRequestDetails['materialSource']) {
    if (disabled || next === value.materialSource) return;
    // The source's own default unit is not user content, so it must not block a clean switch.
    const entered = value.materials.some(line => Boolean(line.materialId || line.name || line.category || line.quantity)
      || (line.unit.trim() !== '' && line.unit !== defaultSamplingUnit(value.materialSource)));
    if (entered) setChangeSource(next);
    else patch({ materialSource: next, materials: emptyMaterials(next) });
  }
  function update(index: number, next: Partial<SamplingRequestDetails['materials'][number]>) {
    patch({ materials: value.materials.map((entry, position) => position === index ? { ...entry, ...next } : entry) });
  }
  const issues = validateSamplingRequestDetails(value);
  const flagged = (path: string) => showFieldErrors && issues.some(issue => issue.path === path);
  const dateValue = (value.requestDate ?? '').trim();
  const normalizedDate = normalizeSamplingDate(dateValue);
  const dateInvalid = !normalizedDate;
  const showDateError = dateInvalid && (showFieldErrors || dateTouched || dateValue !== '');
  const dateError = dateValue ? SAMPLING_DATE_INVALID_MESSAGE : SAMPLING_DATE_REQUIRED_MESSAGE;
  const dateHint = Boolean(normalizedDate) && normalizedDate !== dateValue;
  return <fieldset disabled={disabled} className="space-y-3">
    <div data-request-row="product-size" className="grid gap-3 sm:grid-cols-2">
      {children?.[0]}
      <div className="space-y-2"><Label htmlFor="sampling-size">Size</Label><Input id="sampling-size" required aria-invalid={flagged('size') || undefined} value={value.size} onChange={event => patch({ size: event.target.value })} /></div>
    </div>
    <div data-request-row="attempt-code" className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="sampling-attempt">Attempt</Label><Input id="sampling-attempt" readOnly value={attempt ? String(attempt.sequence) : 'Belum ada attempt'} /></div>
      <div className="space-y-2"><Label htmlFor="sampling-code">Code</Label><Input id="sampling-code" readOnly value={sampleCode || 'Belum disimpan'} /></div>
    </div>
    <Separator orientation="horizontal" />
    <div data-request-row="version-date" className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="sampling-version">Version</Label><Input id="sampling-version" readOnly value={samplingAttemptVersion(attempt)} /></div>
      <div className="space-y-2"><Label htmlFor="sampling-request-date">Tanggal</Label><Input id="sampling-request-date" required type="text" inputMode="numeric" placeholder="YYYY-MM-DD atau DD/MM/YYYY" aria-invalid={showDateError || undefined} aria-describedby={showDateError ? 'sampling-request-date-error' : dateHint ? 'sampling-request-date-hint' : undefined} value={value.requestDate} onChange={event => { setDateTouched(true); patch({ requestDate: event.target.value }); }} onBlur={() => { setDateTouched(true); const iso = normalizeSamplingDate(value.requestDate); if (iso && iso !== value.requestDate) patch({ requestDate: iso }); }} />
        {showDateError && <p id="sampling-request-date-error" role="alert" className="text-xs text-destructive">{dateError}</p>}
        {!showDateError && dateHint && <p id="sampling-request-date-hint" className="text-xs text-muted-foreground">Akan disimpan sebagai {normalizedDate}</p>}
      </div>
    </div>
    <div data-request-row="fabric-details" className="grid gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-3">
      <div className="space-y-2"><Label htmlFor="sampling-request-source">Sumber material Request</Label><Select disabled={disabled} value={value.materialSource} onValueChange={next => source(next as SamplingRequestDetails['materialSource'])}><SelectTrigger id="sampling-request-source"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CLIENT">Client</SelectItem><SelectItem value="KONVEKSI">Konveksi</SelectItem></SelectContent></Select></div>
      {changeSource && <div role="alert" className="space-y-2 rounded border p-3 text-sm"><p>Ganti sumber dan kosongkan semua material Request?</p><Button type="button" disabled={disabled} onClick={() => { if (!disabled) { patch({ materialSource: changeSource, materials: emptyMaterials(changeSource) }); setChangeSource(null); } }}>Ganti dan kosongkan</Button><Button type="button" variant="outline" disabled={disabled} onClick={() => setChangeSource(null)}>Pertahankan material</Button></div>}
      {error && value.materialSource === 'KONVEKSI' && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <div className="min-w-0 space-y-3">
      {value.materials.map((line, index) => <div key={index} className="space-y-2" aria-label={`Material Request ${index + 1}`}>
        {value.materialSource === 'KONVEKSI' ? <><Label htmlFor={`request-material-${index}`}>Material katalog aktif {index + 1}</Label><Select disabled={disabled} value={line.materialId} onValueChange={id => { const selected = materials.find(row => row.materialId === id && row.active); if (selected) update(index, { materialId: selected.materialId, name: selected.name, category: selected.category, unit: selected.unit }); }}><SelectTrigger id={`request-material-${index}`}><SelectValue placeholder="Pilih material" /></SelectTrigger><SelectContent>{materials.map(row => <SelectItem key={row.id} value={row.materialId}>{row.materialId} · {row.name}</SelectItem>)}</SelectContent></Select><p className="text-xs">{line.name || 'Belum dipilih'}</p></> : <div className="space-y-2"><Label htmlFor={`request-material-name-${index}`}>Detail Kain</Label><Input id={`request-material-name-${index}`} required aria-invalid={flagged(`materials[${index}].name`) || undefined} value={line.name} onChange={event => update(index, { name: event.target.value, materialId: sampleCode && savedMaterialIds.includes(line.materialId) ? line.materialId : event.target.value })} /></div>}
      </div>)}
      </div>
    </div>
    <div data-request-row="additional-items" className="space-y-2"><Label htmlFor="sampling-additional-items">Details Item Tambahan</Label><Textarea id="sampling-additional-items" value={value.additionalItems} onChange={event => patch({ additionalItems: event.target.value })} /></div>
    <div data-request-row="fabric-category-quantity" className="space-y-3">
      {value.materials.map((line, index) => <div key={index} className="space-y-2">
        <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor={`request-category-${index}`}>Kategori Kain{value.materials.length > 1 ? ` ${index + 1}` : ''}</Label><Input id={`request-category-${index}`} required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].category`) || undefined} value={line.category} onChange={event => update(index, { category: event.target.value })} /></div><div className="space-y-2"><Label htmlFor={`request-quantity-${index}`}>Jumlah Kain{line.unit ? ` (${line.unit})` : ''}</Label><div className="flex gap-2"><Input id={`request-quantity-${index}`} required type="number" min="0" step="any" aria-invalid={flagged(`materials[${index}].quantity`) || undefined} value={line.quantity || ''} onChange={event => update(index, { quantity: Number(event.target.value) })} /><Input id={`request-unit-${index}`} aria-label={`Satuan jumlah kain ${index + 1}`} list={`request-unit-options-${index}`} className="w-28 shrink-0" placeholder="Satuan" required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].unit`) || undefined} value={line.unit} onChange={event => update(index, { unit: event.target.value })} /><datalist id={`request-unit-options-${index}`}>{SAMPLING_UNIT_OPTIONS.map(unit => <option key={unit} value={unit} />)}</datalist></div></div></div>
        <Button type="button" variant="outline" disabled={disabled || value.materials.length === 1} onClick={() => patch({ materials: value.materials.filter((_, position) => position !== index) })}>Hapus material {index + 1}</Button>
      </div>)}
      <Button type="button" variant="outline" disabled={disabled} onClick={() => patch({ materials: [...value.materials, { materialId: '', name: '', category: '', quantity: 0, unit: defaultSamplingUnit(value.materialSource) }] })}>Tambah material Request</Button>
    </div>
    <div data-request-row="client-code" className="grid gap-3 sm:grid-cols-2">
      {children?.[1]}
      <div className="space-y-2"><Label htmlFor="sampling-client-code">Kode Client</Label><Input id="sampling-client-code" readOnly value={clientCode || 'Tidak tersedia'} /></div>
    </div>
    <div data-request-row="pic-client" className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="sampling-pic-client">PIC Client</Label><Input id="sampling-pic-client" value={value.picClient ?? ''} placeholder="Isi PIC Client secara manual" onChange={event => patch({ picClient: event.target.value })} /></div>
    </div>
    <div data-request-row="workcode-design" className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="sampling-workcode">Workcode Sample</Label><Input id="sampling-workcode" readOnly value={sampleCode ? 'Tidak tersedia · belum diterbitkan server' : 'Menunggu save server'} /></div>
      <SamplingMediaField id="sampling-design-photo" cameraId="sampling-design-camera" label="Photo Design Sample" photosOnly onChange={disabled ? undefined : designPhotoChange} preview={designPhotoPreview ?? null} disabled={disabled || designPhotoDisabled} />
    </div>
    {designPhotoError && <p role="alert" className="text-sm text-destructive">{designPhotoError}</p>}
  </fieldset>;
}
