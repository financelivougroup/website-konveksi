import { useEffect, useState } from 'react';
import { MaterialSourcingEditor } from '@/components/OrderEntry/MaterialSourcingEditor';
import { Button } from '@/components/ui/button';
import { list as listMaterials, type MaterialCatalogRow } from '@/services/materialCatalog';
import { materialSourcingPayload, sourcingRowsFromServer, type SourcingDraftRow } from '@/lib/materialSourcingDraft';
import { fetchPrepareBom, savePrepareBom, type PrepareBom } from '@/services/prepareBom';
import type { ProductionPreparation } from '@/services/productionPreparation';

interface Props {
  orderId: string;
  plans: ProductionPreparation['plans'];
  locked: boolean;
  onBusyChange: (pending: boolean) => void;
}

function draft(bom: PrepareBom) {
  return sourcingRowsFromServer(bom.rows.map(row => ({ ...row, unitPrice: null })))
    .map(row => ({ ...row, manual: true }));
}

export function AccessoryBomCard({ orderId, plans, locked, onBusyChange }: Props) {
  const [catalog, setCatalog] = useState<MaterialCatalogRow[]>([]);
  const [bom, setBom] = useState<PrepareBom | null>(null);
  const [rows, setRows] = useState<SourcingDraftRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPrepareBom(orderId).then(value => {
      if (!active) return;
      setBom(value);
      setRows(draft(value));
    }).catch(() => {
      if (active) setError('Gagal memuat BOM Prepare. Buka ulang order.');
    });
    return () => { active = false; };
  }, [orderId]);

  useEffect(() => { onBusyChange(!bom || dirty || saving); }, [bom, dirty, saving, onBusyChange]);
  const editable = !locked && bom?.editable === true && bom.orderId === orderId;
  useEffect(() => {
    if (!editable) return;
    let active = true;
    void listMaterials({ includeInactive: false }).then(result => {
      if (active && result.data) setCatalog(result.data);
    });
    return () => { active = false; };
  }, [editable]);
  const payload = materialSourcingPayload(rows, plans, undefined, catalog);

  async function save() {
    if (!editable || !bom || saving || payload.error || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      const value = await savePrepareBom(orderId, bom.revision, payload.rows);
      setBom(value);
      setRows(draft(value));
      setDirty(false);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Gagal menyimpan BOM Prepare.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <MaterialSourcingEditor title="BOM Prepare" sourcingRows={rows} watchedVariations={plans} catalog={catalog}
      sourcingEditable={editable} sourcingLoading={!bom && !error} sourcingBusy={saving}
      sourcingIssue={editable ? payload.error?.replace('material Request', 'material') ?? null : null}
      sourcingError={error} setSourcingRows={update => {
        setRows(update);
        setDirty(true);
        setSaved(false);
        setError(null);
      }}>
      {editable && <Button type="button" disabled={!dirty || saving || !!payload.error} onClick={() => void save()}>
        {saving ? 'Menyimpan…' : 'Simpan BOM'}
      </Button>}
      {saved && <p role="status" className="text-xs">BOM Prepare tersimpan.</p>}
    </MaterialSourcingEditor>
  );
}
