import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { qrLabels } from '@/services/qrLabelAdmin';
import { QR_AVATARS, type QrAvatar, type QrTailor } from '@/services/qrLabels';
import { QrPrintButton, QrPrintableLabel } from '@/components/Production/QrPrintableLabel';
import { ContactAvatar } from './ContactAvatar';
import '@/components/Production/qrAdminLight.css';

export default function QrTailorAdmin({ tailorId }: { tailorId?: number }) {
  if (tailorId === undefined) return <Card data-qr-admin-light className="space-y-2 p-3" aria-label="Label Penjahit">
    <h3 className="text-sm font-semibold">Label Penjahit</h3>
    <p role="status" className="text-xs text-muted-foreground">Penerbitan dan cetak label penjahit belum tersedia.</p>
    <Button type="button" variant="outline" size="sm" disabled>Terbitkan QR penjahit</Button>
  </Card>;
  return <QrTailorAdminConnected tailorId={tailorId} />;
}

function QrTailorAdminConnected({ tailorId }: { tailorId: number }) {
  const [identity, setIdentity] = useState<QrTailor | null>(null);
  const [avatar, setAvatar] = useState<QrAvatar | ''>('');
  const [quantity, setQuantity] = useState('100');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);

  function report(error: unknown) {
    setError(`Label QR tidak tersedia: ${error instanceof Error ? error.message : 'QR_UNKNOWN_ERROR'}`);
    setIdentity(null);
  }

  useEffect(() => {
    let canceled = false;
    void qrLabels.readTailor(tailorId).then(result => {
      if (!canceled) { setIdentity(result); setAvatar(result.avatarKey ?? ''); }
    }, error => { if (!canceled) report(error); });
    return () => { canceled = true; };
  }, [tailorId]);

  async function run(operation: () => Promise<QrTailor>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setError('');
    try {
      const result = await operation();
      setIdentity(result);
      setAvatar(result.avatarKey ?? '');
    } catch (error) { report(error); }
    finally { inFlight.current = false; setWorking(false); }
  }

  const count = Number(quantity);
  const validCount = /^\d+$/.test(quantity) && count >= 1 && count <= 1000;
  const item = identity?.token && identity.tailorCode ? { kind: 'tailor' as const, title: identity.name, code: identity.tailorCode, token: identity.token } : null;
  const dirty = avatar !== (identity?.avatarKey ?? '');

  return <Card data-qr-admin-light className="space-y-3 p-3" aria-label="Label Penjahit">
    <h3 className="text-sm font-semibold">Label Penjahit</h3>
    {error && <div className="space-y-2"><p role="alert" className="text-xs text-destructive">{error}</p><Button type="button" size="sm" variant="outline" onClick={() => void run(() => qrLabels.readTailor(tailorId))}>Muat ulang label</Button></div>}
    {(!identity && !error || working) && <p role="status" className="text-xs text-muted-foreground">Memeriksa label penjahit…</p>}
    {identity && <>
      <div className="grid gap-1.5">
        <Label htmlFor="qr-tailor-code" className="text-xs">Kode penjahit</Label>
        <Input id="qr-tailor-code" readOnly value={identity.tailorCode ?? ''} placeholder="Dibuat otomatis saat avatar disimpan" className="h-9 bg-white text-slate-950" />
      </div>
      <div className="space-y-2">
        <Label id="qr-tailor-avatar" className="text-xs">Avatar</Label>
        <RadioGroup value={avatar} disabled={working} onValueChange={value => setAvatar(value as QrAvatar)} aria-labelledby="qr-tailor-avatar" className="grid-cols-4 gap-2">
          {QR_AVATARS.map((name, index) => <Label key={name} htmlFor={`qr-tailor-avatar-${name}`} className="flex cursor-pointer flex-col items-center gap-1 rounded-md border p-1.5 text-[11px] capitalize">
            <ContactAvatar name={name} avatar={index} className="size-8" /><RadioGroupItem id={`qr-tailor-avatar-${name}`} value={name} />{name}
          </Label>)}
        </RadioGroup>
        <Button type="button" variant="outline" size="sm" disabled={!dirty || !avatar || working} onClick={() => { if (avatar) void run(() => qrLabels.saveTailorAvatar(tailorId, avatar)); }}>Simpan avatar</Button>
      </div>
      {!item && identity.tailorCode && <Button type="button" variant="outline" size="sm" disabled={working || dirty} onClick={() => void run(() => qrLabels.issueTailor(tailorId))}>Terbitkan QR penjahit</Button>}
      {item && <>
        <p className="text-xs text-muted-foreground">Label dibuat {new Date(identity.issuedAt!).toLocaleString('id-ID')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-24 flex-1 space-y-1.5"><Label htmlFor="qr-tailor-quantity" className="text-xs">Jumlah stiker</Label><Input id="qr-tailor-quantity" type="number" min={1} max={1000} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} className="h-9" /></div>
          <QrPrintButton disabled={!validCount || working || dirty} onError={report} prepare={async () => {
            const latest = await qrLabels.readTailor(tailorId);
            if (latest.token !== item.token || latest.tailorCode !== item.code || latest.avatarKey !== identity.avatarKey) throw new Error('QR_TAILOR_CHANGED');
            return Array.from({ length: count }, () => ({ ...item, title: latest.name }));
          }}>Cetak stiker QR</QrPrintButton>
        </div>
        <div className="max-w-48"><QrPrintableLabel item={item} /></div>
      </>}
    </>}
  </Card>;
}
