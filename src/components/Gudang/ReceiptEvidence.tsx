import { useState } from 'react';
import { HandoverPhotoField } from '@/components/Delivery/HandoverPhotoField';
import { compressPhoto } from '@/components/TailorDesign/photos';
import { Signature } from './Signature';

export function ReceiptEvidence({ change, sign, busy, processing }: {
  change: (file: File | null) => void; sign: (file: File | null) => void;
  busy: boolean; processing: (value: boolean) => void;
}) {
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  async function pick(file: File | null) {
    setError('');
    if (!file) { setPreview(''); change(null); return; }
    processing(true);
    try {
      const source = await compressPhoto(file);
      const bytes = Uint8Array.from(atob(source.split(',')[1]), c => c.charCodeAt(0));
      change(new File([bytes], 'penerimaan.jpg', { type: 'image/jpeg' }));
      setPreview(source);
    } catch (e) { setError(e instanceof Error ? e.message : 'Foto tidak terbaca.'); }
    finally { processing(false); }
  }
  return <>
    <label htmlFor="receipt-photo" className="text-sm">Foto penerimaan (opsional)</label>
    <HandoverPhotoField id="receipt-photo" selected={!!preview} disabled={busy} required={false} onChange={pick} />
    {preview && <img className="max-h-44 object-contain" src={preview} alt="Foto penerimaan" />}
    {error && <p role="alert">{error}</p>}
    <Signature change={sign} disabled={busy} />
  </>;
}
