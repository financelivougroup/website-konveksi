import { useId, useRef, useState } from 'react';
import type { SamplingBillingPanelProps, SamplingInvoiceDraft } from '@/types/samplingBilling';
import { buildSamplingInvoiceDraft } from '@/lib/samplingBilling';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/** Transient selection only. Parent owns real invoice persistence and exact-target readback. */
export function SamplingBillingPanel({ candidates, role, pending, error, onIssue }: SamplingBillingPanelProps) {
  const id = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [working, setWorking] = useState(false);
  const [localError, setLocalError] = useState<{ message: string; draft: SamplingInvoiceDraft } | null>(null);
  const [submitted, setSubmitted] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(false);
  const allowed = role === 'owner' || role === 'finance';
  const busy = pending || working;
  // Parent-level same-key recovery does not invoke this panel's callback again.
  // Only authoritative billing of every failed item supersedes its local error.
  const recovered = localError !== null && localError.draft.items.every(item => candidates.some(candidate =>
    candidate.attemptId === item.attemptId && candidate.requestId === item.requestId &&
    candidate.sampleCode === item.sampleCode && candidate.clientId === localError.draft.clientId && candidate.billed));
  const visibleLocalError = recovered ? '' : localError?.message;
  let draft: SamplingInvoiceDraft | undefined;
  let validation = '';
  try {
    const current = candidates.filter(candidate => selected.has(candidate.attemptId));
    if (current.length !== selected.size) throw new Error('Pilihan attempt berubah. Pilih ulang dari data terbaru.');
    if (current.some(candidate => submitted.has(candidate.attemptId))) throw new Error('Menunggu data invoice terbaru dari server.');
    draft = buildSamplingInvoiceDraft(current.map(candidate => {
      const raw = amounts[candidate.attemptId];
      return { ...candidate, amountRupiah: raw === undefined ? candidate.amountRupiah : /^\d+$/.test(raw) ? Number(raw) : NaN };
    }));
  } catch (failure) { validation = failure instanceof Error ? failure.message : 'Pilihan tagihan tidak valid.'; }

  async function issue() {
    if (!allowed || pending || inFlight.current || !draft) return;
    const payload = draft;
    inFlight.current = true;
    setWorking(true);
    setLocalError(null);
    try {
      await onIssue(payload);
      // A resolved callback is not evidence of payment or an allocated invoice number.
      setSubmitted(current => new Set([...current, ...payload.items.map(item => item.attemptId)]));
    } catch (failure) {
      setLocalError({ message: failure instanceof Error ? failure.message : 'Penerbitan invoice gagal. Silakan coba lagi.', draft: payload });
    } finally { inFlight.current = false; setWorking(false); }
  }

  return <Card aria-label="Tagihan attempt sampling" aria-busy={busy}>
    <CardHeader>
      <CardTitle>Tagihan Sampling</CardTitle>
      <CardDescription>Pilih attempt dari client yang sama, termasuk Rejected. Nominal manual per attempt; tanpa pajak atau diskon otomatis.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {(error || visibleLocalError) && <Alert variant="destructive"><AlertDescription>{[error, visibleLocalError].filter(Boolean).join(' · ')}</AlertDescription></Alert>}
      {!allowed && <p className="text-sm text-muted-foreground">Hanya Owner dan Finance dapat menerbitkan invoice.</p>}
      {busy && <p role="status" className="text-sm text-muted-foreground">Memproses penerbitan invoice…</p>}
      {candidates.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada attempt yang tersedia untuk penagihan.</p> : <Table>
        <TableHeader><TableRow><TableHead>Pilih</TableHead><TableHead>Kode sample / attempt</TableHead><TableHead>Client</TableHead><TableHead>Nominal (Rp)</TableHead><TableHead>Penagihan</TableHead></TableRow></TableHeader>
        <TableBody>{candidates.map((candidate, index) => {
          const locked = busy || !allowed || candidate.billed || submitted.has(candidate.attemptId);
          return <TableRow key={`${candidate.attemptId}:${index}`}>
            <TableCell><Checkbox aria-label={`Pilih ${candidate.attemptId}`} checked={selected.has(candidate.attemptId)} disabled={locked} onCheckedChange={checked => {
              if (locked) return;
              setSelected(current => { const next = new Set(current); if (checked === true) next.add(candidate.attemptId); else next.delete(candidate.attemptId); return next; });
            }} /></TableCell>
            <TableCell><p className="font-medium">{candidate.sampleCode}</p><p className="break-all text-xs text-muted-foreground">{candidate.attemptId}</p><p className="break-all text-xs text-muted-foreground">Request: {candidate.requestId}</p></TableCell>
            <TableCell className="break-all">{candidate.clientId}</TableCell>
            <TableCell><Input id={`${id}-${index}`} className="min-w-32" aria-label={`Nominal rupiah ${candidate.attemptId}`} inputMode="numeric" value={amounts[candidate.attemptId] ?? (Number.isSafeInteger(candidate.amountRupiah) && candidate.amountRupiah > 0 ? String(candidate.amountRupiah) : '')} disabled={locked} onChange={event => {
              if (!locked) setAmounts(current => ({ ...current, [candidate.attemptId]: event.target.value }));
            }} /></TableCell>
            <TableCell>{candidate.billed ? 'Sudah ditagih' : submitted.has(candidate.attemptId) ? 'Menunggu data server' : 'Belum ditagih'}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>}
      <p className="text-sm font-medium" aria-live="polite">Total: {draft ? `Rp ${draft.totalRupiah.toLocaleString('id-ID')}` : '—'}</p>
      {validation && <p role="status" className="text-sm text-muted-foreground">{validation}</p>}
      <p className="text-xs text-muted-foreground">Invoice yang diterbitkan tidak dapat diubah atau dibatalkan pada versi ini. Terbit belum berarti lunas. Nomor dan status invoice mengikuti hasil server; pembayaran tidak dicatat di panel ini.</p>
      <Button type="button" disabled={!allowed || busy || !draft} onClick={() => { void issue(); }}>Terbitkan invoice sampling</Button>
    </CardContent>
  </Card>;
}
