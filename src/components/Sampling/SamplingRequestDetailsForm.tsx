import { useEffect, useState, type ReactNode } from 'react';
import type { SamplingAttempt, SamplingRequestDetails, SamplingMaterialSource } from '@/types/sampling';
import { samplingAttemptNumber, samplingProductCode } from '@/lib/sampling';
import {
  SAMPLING_UNIT_OPTIONS, defaultSamplingUnit, validateSamplingRequestDetails,
} from '@/lib/samplingFormErrors';
import { AppDatePicker } from '@/components/AppDatePicker';
import * as catalog from '@/services/materialCatalog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import './samplingSettings.css';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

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
  compactCreate?: boolean;
  sampleCode?: string;
  clientCode?: string;
  attempt?: Pick<SamplingAttempt, 'sequence' | 'sampleCode' | 'designVersion'> | null;
  /** True once the page has been edited/submitted, so empty required fields get flagged. */
  showFieldErrors?: boolean;
  previewVersion?: number;
  /** Existing design revisions reuse the registered/prior photo and hide the uploader. */
  designRevision?: boolean;
  designPhotoName?: string;
  onDesignPhotoChange?: (file: File | null) => void;
}

function CompactFieldLabel({ htmlFor, hint, children }: { htmlFor: string; hint: string; children: ReactNode }) {
  return <div className="flex min-h-9 min-w-0 flex-col justify-between gap-0.5">
    <Label htmlFor={htmlFor} className="text-sm font-semibold leading-[18px]">{children}</Label>
    <span className="block text-xs leading-4 text-muted-foreground">{hint}</span>
  </div>;
}

function unitLabel(unit: string) {
  return unit ? ` (${unit.charAt(0).toUpperCase()}${unit.slice(1)})` : '';
}

/** Shared ordered create/edit Request fields; no frontend identifier allocator or upload simulation. */
export function SamplingRequestDetailsForm({ value, disabled, onChange, children, compactCreate = false, sampleCode, clientCode, attempt = null, showFieldErrors = false, previewVersion, designRevision = false, designPhotoName, onDesignPhotoChange }: Props) {
  // Freeze saved identities; newly added/manual rows use the exact client-entered detail.
  const [savedMaterialIds] = useState(value.materials.map(line => line.materialId).filter(Boolean));
  const [materials, setMaterials] = useState<catalog.MaterialCatalogRow[]>([]);
  const [error, setError] = useState('');
  const [changeSource, setChangeSource] = useState<SamplingRequestDetails['materialSource'] | null>(null);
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
  const catalogEmpty = value.materialSource === 'KONVEKSI' && !error && materials.length === 0;
  const flagged = (path: string) => showFieldErrors && issues.some(issue => issue.path === path);
  if (compactCreate) {
    return <fieldset disabled={disabled} className="sampling-settings mx-auto w-full min-w-0 max-w-[650px] text-sm">
      <h3 className="text-sm font-semibold">Data Client</h3>
      <div data-request-row="client" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-client" hint="Pemilik request sample">Client *</CompactFieldLabel>
        <div className="min-w-0">{children?.[1]}</div>
      </div>
      <div data-request-row="pic-client" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-pic-client" hint="Penanggung jawab request">PIC Client</CompactFieldLabel>
        <Input id="sampling-pic-client" value={value.picClient ?? ''} onChange={event => patch({ picClient: event.target.value })} />
      </div>
      <div data-request-row="request-date" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-request-date" hint="Kapan sample diminta">Tanggal Request</CompactFieldLabel>
        <div className="min-w-0">
          <AppDatePicker id="sampling-request-date" required disabled={disabled} value={value.requestDate} onChange={next => patch({ requestDate: next })} />
        </div>
      </div>
      <h3 className="pt-6 text-sm font-semibold">Informasi Produk</h3>
      <div data-request-row="product-size" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-size" hint="Ukuran sample yang diminta">Size</CompactFieldLabel>
        <Input id="sampling-size" required aria-invalid={flagged('size') || undefined} value={value.size} onChange={event => patch({ size: event.target.value })} />
      </div>
      {!designRevision && onDesignPhotoChange && <div data-request-row="design-photo" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-design-photo" hint="Foto desain baru (JPG/PNG/WebP, maks. 20 MB)">Foto Desain</CompactFieldLabel>
        <div className="min-w-0 space-y-2">
          <Input id="sampling-design-photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={event => { const file = event.target.files?.[0] ?? null; onDesignPhotoChange(file); event.target.value = ''; }} />
          {designPhotoName && <div className="flex items-center justify-between gap-2 text-xs"><span className="min-w-0 break-all text-muted-foreground">{designPhotoName}</span><Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onDesignPhotoChange(null)}>Hapus foto</Button></div>}
        </div>
      </div>}
      <div data-request-row="version" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-version" hint="Versi desain aktif">Version</CompactFieldLabel>
        <Input id="sampling-version" readOnly value={String(attempt ? attempt.designVersion ?? '—' : previewVersion ?? 1)} />
      </div>
      <div data-request-row="attempt" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-attempt" hint="Attempt sample saat ini">Attempt</CompactFieldLabel>
        <Input id="sampling-attempt" readOnly value={attempt ? samplingAttemptNumber(attempt, sampleCode) : 'Belum ada attempt'} />
      </div>
      <div data-request-row="code" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-code" hint="Kode sample tersimpan">Code</CompactFieldLabel>
        <Input id="sampling-code" readOnly value={sampleCode ? samplingProductCode(sampleCode) : 'Belum disimpan'} />
      </div>
      <div data-request-row="workcode" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-workcode" hint="Kode kerja sample">Workcode Sample</CompactFieldLabel>
        <Input id="sampling-workcode" readOnly value={sampleCode || 'Menunggu save server'} />
      </div>
      <h3 className="pt-6 text-sm font-semibold">Material</h3>
      <div data-request-row="material-source" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-request-source" hint="Asal material sample">Sumber Material Request</CompactFieldLabel>
        <div className="min-w-0">
          <Select disabled={disabled} value={value.materialSource} onValueChange={next => source(next as SamplingRequestDetails['materialSource'])}><SelectTrigger id="sampling-request-source"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CLIENT">Client</SelectItem><SelectItem value="KONVEKSI">Konveksi</SelectItem></SelectContent></Select>
          {changeSource && <div role="alert" className="mt-2 space-y-2 rounded border p-3 text-sm"><p>Ganti sumber dan kosongkan semua material Request?</p><Button type="button" disabled={disabled} onClick={() => { if (!disabled) { patch({ materialSource: changeSource, materials: emptyMaterials(changeSource) }); setChangeSource(null); } }}>Ganti dan kosongkan</Button><Button type="button" variant="outline" disabled={disabled} onClick={() => setChangeSource(null)}>Pertahankan material</Button></div>}
          {error && value.materialSource === 'KONVEKSI' && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
          {catalogEmpty && <p role="status" className="mt-1 text-xs text-muted-foreground">Katalog material Konveksi belum berisi material aktif. Tambahkan material di Master Data → Register Material.</p>}
        </div>
      </div>
      {value.materials.map((line, index) => <div key={index} aria-label={`Material Request ${index + 1}`}>
        <div data-request-row={`material-category-${index}`} className="sampling-row sampling-compact-row">
          <CompactFieldLabel htmlFor={`request-category-${index}`} hint="Kategori kain">Kategori Kain{value.materials.length > 1 ? ` ${index + 1}` : ''}</CompactFieldLabel>
          <Input id={`request-category-${index}`} required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].category`) || undefined} value={line.category} onChange={event => update(index, { category: event.target.value })} />
        </div>
        {value.materialSource === 'KONVEKSI'
          ? <div data-request-row={`material-detail-${index}`} className="sampling-row sampling-compact-row">
              <CompactFieldLabel htmlFor={`request-material-${index}`} hint="Material dari katalog aktif">Detail Kain</CompactFieldLabel>
              <div className="min-w-0 space-y-1">
                <Select disabled={disabled} value={line.materialId} onValueChange={id => { const selected = materials.find(row => row.materialId === id && row.active); if (selected) update(index, { materialId: selected.materialId, name: selected.name, category: selected.category, unit: selected.unit }); }}><SelectTrigger id={`request-material-${index}`}><SelectValue placeholder="Pilih material" /></SelectTrigger><SelectContent>{materials.map(row => <SelectItem key={row.id} value={row.materialId}>{row.materialId} · {row.name}</SelectItem>)}</SelectContent></Select>
                <p className="text-xs">{line.name || 'Belum dipilih'}</p>
              </div>
            </div>
          : <div data-request-row={`material-detail-${index}`} className="sampling-row sampling-compact-row">
              <CompactFieldLabel htmlFor={`request-material-name-${index}`} hint="Nama atau detail kain">Detail Kain</CompactFieldLabel>
              <Input id={`request-material-name-${index}`} required aria-invalid={flagged(`materials[${index}].name`) || undefined} value={line.name} onChange={event => update(index, { name: event.target.value, materialId: sampleCode && savedMaterialIds.includes(line.materialId) ? line.materialId : event.target.value })} />
            </div>}
        <div data-request-row={`material-quantity-${index}`} className="sampling-row sampling-compact-row">
          <CompactFieldLabel htmlFor={`request-quantity-${index}`} hint="Total kebutuhan kain">Jumlah Kain{unitLabel(line.unit)}</CompactFieldLabel>
          <div className="flex min-w-0 gap-2">
            <Input id={`request-quantity-${index}`} required type="number" min="0" step="any" aria-invalid={flagged(`materials[${index}].quantity`) || undefined} value={line.quantity || ''} onChange={event => update(index, { quantity: Number(event.target.value) })} />
            <Input id={`request-unit-${index}`} aria-label={`Satuan jumlah kain ${index + 1}`} list={`request-unit-options-${index}`} className="w-24 shrink-0" placeholder="Satuan" required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].unit`) || undefined} value={line.unit} onChange={event => update(index, { unit: event.target.value })} />
            <datalist id={`request-unit-options-${index}`}>{SAMPLING_UNIT_OPTIONS.map(unit => <option key={unit} value={unit} />)}</datalist>
          </div>
        </div>
        <div className="sampling-actions"><Button type="button" variant="outline" disabled={disabled || value.materials.length === 1} onClick={() => patch({ materials: value.materials.filter((_, position) => position !== index) })}>Hapus material {index + 1}</Button></div>
      </div>)}
      <div className="sampling-actions"><Button type="button" variant="outline" disabled={disabled} onClick={() => patch({ materials: [...value.materials, { materialId: '', name: '', category: '', quantity: 0, unit: defaultSamplingUnit(value.materialSource) }] })}>Tambah material Request</Button></div>
      <div data-request-row="additional-items" className="sampling-row sampling-compact-row">
        <CompactFieldLabel htmlFor="sampling-additional-items" hint="Item tambahan di luar kain">Details Item Tambahan</CompactFieldLabel>
        <Textarea id="sampling-additional-items" value={value.additionalItems} onChange={event => patch({ additionalItems: event.target.value })} />
      </div>

    </fieldset>;
  }
  return <fieldset disabled={disabled} className="sampling-settings mx-auto w-full min-w-0 max-w-[650px] text-sm">
    <h3 className="text-sm font-semibold">Detail Request</h3>
    <div data-request-row="product-size">
      {!compactCreate && <div className="sampling-slot">{children?.[0]}</div>}
      <div className="sampling-row"><Label htmlFor="sampling-size">Size</Label><Input id="sampling-size" required aria-invalid={flagged('size') || undefined} value={value.size} onChange={event => patch({ size: event.target.value })} /></div>
    </div>
    <div data-request-row="attempt-code">
      <div className="sampling-row"><Label htmlFor="sampling-attempt">Attempt</Label><Input id="sampling-attempt" readOnly value={attempt ? samplingAttemptNumber(attempt, sampleCode) : 'Belum ada attempt'} /></div>
      <div className="sampling-row"><Label htmlFor="sampling-code">Code</Label><Input id="sampling-code" readOnly value={sampleCode ? samplingProductCode(sampleCode) : 'Belum disimpan'} /></div>
    </div>
    <div data-request-row="version-date">
      <div className="sampling-row"><Label htmlFor="sampling-version">Version</Label><Input id="sampling-version" readOnly value={String(attempt ? attempt.designVersion ?? '—' : previewVersion ?? (compactCreate ? 1 : '—'))} /></div>
      <div className="sampling-row"><Label htmlFor="sampling-request-date">Tanggal</Label><AppDatePicker id="sampling-request-date" required disabled={disabled} value={value.requestDate} onChange={next => patch({ requestDate: next })} /></div>
    </div>
    <h3 className="pt-7 text-sm font-semibold">Material</h3>
    <div data-request-row="fabric-details">
      <div className="min-w-0">
      <div className="sampling-row"><Label htmlFor="sampling-request-source">Sumber material Request</Label><Select disabled={disabled} value={value.materialSource} onValueChange={next => source(next as SamplingRequestDetails['materialSource'])}><SelectTrigger id="sampling-request-source"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CLIENT">Client</SelectItem><SelectItem value="KONVEKSI">Konveksi</SelectItem></SelectContent></Select></div>
      {changeSource && <div role="alert" className="space-y-2 rounded border p-3 text-sm"><p>Ganti sumber dan kosongkan semua material Request?</p><Button type="button" disabled={disabled} onClick={() => { if (!disabled) { patch({ materialSource: changeSource, materials: emptyMaterials(changeSource) }); setChangeSource(null); } }}>Ganti dan kosongkan</Button><Button type="button" variant="outline" disabled={disabled} onClick={() => setChangeSource(null)}>Pertahankan material</Button></div>}
      {error && value.materialSource === 'KONVEKSI' && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {catalogEmpty && <p role="status" className="text-xs text-muted-foreground">Katalog material Konveksi belum berisi material aktif. Tambahkan material di Master Data → Register Material.</p>}
      </div>
      <div className="min-w-0">
      {value.materials.map((line, index) => <div key={index} className={value.materialSource === 'KONVEKSI' ? 'sampling-row' : undefined} aria-label={`Material Request ${index + 1}`}>
        {value.materialSource === 'KONVEKSI' ? <><Label htmlFor={`request-material-${index}`}>Material katalog aktif {index + 1}</Label><Select disabled={disabled} value={line.materialId} onValueChange={id => { const selected = materials.find(row => row.materialId === id && row.active); if (selected) update(index, { materialId: selected.materialId, name: selected.name, category: selected.category, unit: selected.unit }); }}><SelectTrigger id={`request-material-${index}`}><SelectValue placeholder="Pilih material" /></SelectTrigger><SelectContent>{materials.map(row => <SelectItem key={row.id} value={row.materialId}>{row.materialId} · {row.name}</SelectItem>)}</SelectContent></Select><p className="text-xs">{line.name || 'Belum dipilih'}</p></> : <div className="sampling-row"><Label htmlFor={`request-material-name-${index}`}>Detail Kain</Label><Input id={`request-material-name-${index}`} required aria-invalid={flagged(`materials[${index}].name`) || undefined} value={line.name} onChange={event => update(index, { name: event.target.value, materialId: sampleCode && savedMaterialIds.includes(line.materialId) ? line.materialId : event.target.value })} /></div>}
      </div>)}
      </div>
    </div>
    <div data-request-row="additional-items" className="sampling-row"><Label htmlFor="sampling-additional-items">Details Item Tambahan</Label><Textarea id="sampling-additional-items" value={value.additionalItems} onChange={event => patch({ additionalItems: event.target.value })} /></div>
    <div data-request-row="fabric-category-quantity">
      {value.materials.map((line, index) => <div key={index}>
        <div className="sampling-row"><Label htmlFor={`request-category-${index}`}>Kategori Kain{value.materials.length > 1 ? ` ${index + 1}` : ''}</Label><Input id={`request-category-${index}`} required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].category`) || undefined} value={line.category} onChange={event => update(index, { category: event.target.value })} /></div>
        <div className="sampling-row"><Label htmlFor={`request-quantity-${index}`}>Jumlah Kain{line.unit ? ` (${line.unit})` : ''}</Label><div className="flex gap-2"><Input id={`request-quantity-${index}`} required type="number" min="0" step="any" aria-invalid={flagged(`materials[${index}].quantity`) || undefined} value={line.quantity || ''} onChange={event => update(index, { quantity: Number(event.target.value) })} /><Input id={`request-unit-${index}`} aria-label={`Satuan jumlah kain ${index + 1}`} list={`request-unit-options-${index}`} className="w-24 shrink-0" placeholder="Satuan" required readOnly={value.materialSource === 'KONVEKSI'} aria-invalid={flagged(`materials[${index}].unit`) || undefined} value={line.unit} onChange={event => update(index, { unit: event.target.value })} /><datalist id={`request-unit-options-${index}`}>{SAMPLING_UNIT_OPTIONS.map(unit => <option key={unit} value={unit} />)}</datalist></div></div>
        <div className="sampling-actions"><Button type="button" variant="outline" disabled={disabled || value.materials.length === 1} onClick={() => patch({ materials: value.materials.filter((_, position) => position !== index) })}>Hapus material {index + 1}</Button></div>
      </div>)}
      <div className="sampling-actions"><Button type="button" variant="outline" disabled={disabled} onClick={() => patch({ materials: [...value.materials, { materialId: '', name: '', category: '', quantity: 0, unit: defaultSamplingUnit(value.materialSource) }] })}>Tambah material Request</Button></div>
    </div>
    <h3 className="pt-7 text-sm font-semibold">Client</h3>
    <div data-request-row="client-code">
      <div className="sampling-slot">{children?.[1]}</div>
      <div className="sampling-row"><Label htmlFor="sampling-client-code">Kode Client</Label><Input id="sampling-client-code" readOnly value={clientCode || 'Tidak tersedia'} /></div>
    </div>
    <div data-request-row="pic-client">
      <div className="sampling-row"><Label htmlFor="sampling-pic-client">PIC Client</Label><Input id="sampling-pic-client" value={value.picClient ?? ''} onChange={event => patch({ picClient: event.target.value })} /></div>
    </div>
    <h3 className="pt-7 text-sm font-semibold">Identitas Sample</h3>
    <div data-request-row="workcode-design">
      <div className="sampling-row"><Label htmlFor="sampling-workcode">Workcode Sample</Label><Input id="sampling-workcode" readOnly value={sampleCode || 'Menunggu save server'} /></div>
    </div>
  </fieldset>;
}