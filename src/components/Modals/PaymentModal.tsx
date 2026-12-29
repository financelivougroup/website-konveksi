import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { LoadError } from '@/components/LoadError';
import { RupiahInput } from '@/components/RupiahInput';
import { FileButton } from '@/components/Upload/FileField';
import { Paperclip, Plus, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import {
  createPayment,
  fetchPaymentsByInvoiceId,
  removePayment,
  updatePayment,
} from '@/services/invoicePayments';
import {
  createPaymentFileRecord,
  fetchFilesByPaymentIds,
  removePaymentFile,
  removePaymentProofObject,
  uploadPaymentProof,
} from '@/services/invoicePaymentFiles';
import { updateInvoice, updateWorkOrderInvoiceStatus } from '@/services/invoices';
import { computeFinanceValidation, computeOutstanding } from '@/lib/invoiceCompute';
import { friendlyError } from '@/lib/friendlyError';
import { SamplingMediaPreview } from '@/components/Sampling/SamplingMediaField';
import { formatCurrency, randomUuid } from '@/lib/utils';
import type { InvoicePaymentFileRow, InvoiceRow } from '@/types/pipeline';
import { useAuth } from '@/contexts/AuthContext';
import { canPermanentlyDelete } from '@/lib/permissions';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';

interface PaymentModalProps {
  open: boolean;
  invoice: InvoiceRow | null;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
  access?: AccessLevel;
}

type PaymentType = 'cash' | 'termin';

interface DraftRow {
  localId: string;
  paymentId: string | null;
  paymentDate: string;
  amount: string;
  existingProofs: InvoicePaymentFileRow[];
  removedProofIds: string[];
  newProofs: { id: string; file: File }[];
}

const newDraftRow = (): DraftRow => ({
  // Draft-only identity; getRandomValues is available on HTTP origins too.
  localId: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
  paymentId: null,
  paymentDate: new Date().toISOString().slice(0, 10),
  amount: '',
  existingProofs: [],
  removedProofIds: [],
  newProofs: [],
});

/** Kesalahan per isian; ditulis tepat di bawah isiannya. */
interface RowErrors {
  date?: string;
  amount?: string;
  proof?: string;
}

function keptProofs(row: DraftRow): InvoicePaymentFileRow[] {
  return row.existingProofs.filter((f) => !row.removedProofIds.includes(f.id));
}

function proofCount(row: DraftRow): number {
  return keptProofs(row).length + row.newProofs.length;
}

function parseAmount(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function PaymentModal({ open, invoice, onClose, onSaved, onError, onSuccess, access = 'full' }: PaymentModalProps) {
  const [paymentType, setPaymentType] = useState<PaymentType>('cash');
  const [rows, setRows] = useState<DraftRow[]>([newDraftRow()]);
  // Baris termin yang disembunyikan saat mode cash — dipulihkan bila user kembali ke termin.
  const [stashedRows, setStashedRows] = useState<DraftRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Kesalahan isian baru ditampilkan setelah user mencoba menyimpan. */
  const [attempted, setAttempted] = useState(false);
  const [confirmCash, setConfirmCash] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ paymentId: string; invoice: InvoiceRow } | null>(null);
  const { profile } = useAuth();
  const canEdit = access === 'edit' || access === 'full';
  const canDelete = canPermanentlyDelete(profile.role) && access === 'full';
  const loadRequestRef = useRef(0);

  const reload = useCallback(async (target: InvoiceRow) => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setLoadError(null);
    const { data: payments, error } = await fetchPaymentsByInvoiceId(target.id);
    if (requestId !== loadRequestRef.current) return;
    if (error) {
      setLoadError(friendlyError(error, 'Pembayaran belum bisa dimuat.'));
      setLoading(false);
      return;
    }
    const list = payments ?? [];
    const { data: files, error: filesError } = await fetchFilesByPaymentIds(list.map((p) => p.id));
    if (requestId !== loadRequestRef.current) return;
    if (filesError) {
      setLoadError(friendlyError(filesError, 'Bukti pembayaran belum bisa dimuat.'));
      setLoading(false);
      return;
    }

    const byPayment: Record<string, InvoicePaymentFileRow[]> = {};
    for (const f of files ?? []) {
      (byPayment[f.paymentId] ??= []).push(f);
    }

    const cashOnly = list.filter((p) => p.paymentType === 'cash');
    const terminOnly = list.filter((p) => p.paymentType === 'termin');
    if (list.length > 0 && (cashOnly.length > 1 || (cashOnly.length > 0 && terminOnly.length > 0))) {
      setLoadError('Pembayaran cash tercampur dengan termin. Hubungi admin untuk merapikan datanya.');
      setPaymentType('cash');
      setRows([]);
      setStashedRows([]);
      setLoading(false);
      return;
    }

    const type: PaymentType = list.length === 0 || cashOnly.length > 0 ? 'cash' : 'termin';
    setPaymentType(type);
    setRows(
      list.length === 0
        ? [newDraftRow()]
        : list.map((p) => ({
            localId: newDraftRow().localId,
            paymentId: p.id,
            paymentDate: p.paymentDate,
            amount: String(p.amount),
            existingProofs: byPayment[p.id] ?? [],
            removedProofIds: [],
            newProofs: [],
          })),
    );
    setStashedRows([]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!open || !invoice) {
      loadRequestRef.current += 1;
      setRows([newDraftRow()]);
      setStashedRows([]);
      setDeleteTarget(null);
      return;
    }
    setPaymentType('cash');
    setRows([newDraftRow()]);
    setStashedRows([]);
    setDeleteTarget(null);
    setLoadError(null);
    setAttempted(false);
    void reload(invoice);
  }, [open, invoice, reload]);

  const paymentTotal = useMemo(
    () => rows.reduce((sum, r) => sum + (parseAmount(r.amount) ?? 0), 0),
    [rows],
  );

  const validation = useMemo(() => {
    const rowErrors: Record<string, RowErrors> = {};
    const blockers: string[] = [];
    if (paymentType === 'cash' && rows.length !== 1) {
      blockers.push('Pembayaran cash harus tepat 1 baris.');
    }
    if (paymentType === 'termin' && rows.length === 0) {
      blockers.push('Minimal 1 termin.');
    }
    for (const r of rows) {
      const errors: RowErrors = {};
      if (!r.paymentDate) errors.date = 'Isi tanggal pembayaran.';
      if (parseAmount(r.amount) === null) errors.amount = 'Isi nominal lebih dari 0.';
      if (proofCount(r) === 0) errors.proof = 'Lampirkan minimal 1 bukti.';
      if (Object.keys(errors).length > 0) rowErrors[r.localId] = errors;
    }
    if (Object.keys(rowErrors).length > 0) {
      blockers.push('Lengkapi semua baris pembayaran.');
    }
    return { rowErrors, blockers };
  }, [paymentType, rows]);

  if (!invoice) return null;

  const outstanding = computeOutstanding(invoice.totalAmount, paymentTotal);
  const isOverpayment = paymentTotal > invoice.totalAmount;
  const canSave = canEdit && !loading && !submitting && !deleteTarget && !loadError;

  function updateRow(localId: string, patch: Partial<DraftRow>) {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, ...patch } : r)));
  }

  function addTerminRow() {
    setRows((prev) => [...prev, newDraftRow()]);
    setAttempted(false);
  }

  function removeRow(row: DraftRow) {
    if (!canEdit || submitting || loading || deleteTarget) return;
    if (row.paymentId) {
      if (!canDelete || !invoice) return;
      setDeleteTarget({ paymentId: row.paymentId, invoice });
      return;
    }
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((candidate) => candidate.localId !== row.localId)));
  }

  async function handleDeletedPayment(result: PermanentDeleteResult) {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target) return;
    // Canonical DB state wins over unsaved local amounts/proofs after a deletion.
    await reload(target.invoice);
    onSuccess(result.cleanupPending > 0 || result.cleanupError
      ? 'Pembayaran berhasil dihapus. Pembersihan lampiran masih tertunda.'
      : 'Pembayaran berhasil dihapus permanen.');
    // Existing parent closes this modal and refetches invoice totals/status from DB.
    onSaved();
  }

  function requestTypeChange(next: PaymentType) {
    if (next === paymentType) return;
    if (next === 'cash') {
      if (rows.slice(1).some(row => row.paymentId)) {
        onError('Hapus termin tersimpan melalui konfirmasi hapus permanen terlebih dahulu sebelum beralih ke cash.');
        return;
      }
      if (rows.length > 1) {
        setConfirmCash(true);
        return;
      }
      setPaymentType('cash');
      return;
    }
    // cash -> termin: baris pertama dipertahankan (ikut identitas & buktinya).
    setPaymentType('termin');
    if (stashedRows.length > 0) {
      setRows((prev) => [...prev, ...stashedRows]);
      setStashedRows([]);
    }
  }

  function applyCashSwitch() {
    setConfirmCash(false);
    setStashedRows(rows.slice(1));
    setRows(rows.slice(0, 1));
    setPaymentType('cash');
  }

  async function handleSave() {
    if (!canEdit || submitting || loading || deleteTarget) return;
    if (!invoice) {
      onError('Invoice tidak ditemukan.');
      return;
    }
    if (validation.blockers.length > 0) {
      setAttempted(true);
      if (Object.keys(validation.rowErrors).length === 0) onError(validation.blockers[0]);
      return;
    }
    if (!canDelete && rows.some(row => row.removedProofIds.length > 0)) {
      onError('Tidak memiliki akses hapus bukti. Buka ulang pembayaran.');
      return;
    }
    const targetInvoice: InvoiceRow = invoice;

    const snapshot = rows.map((r) => ({ ...r }));
    const invoiceId = targetInvoice.id;
    setSubmitting(true);

    const createdPaymentIds: string[] = [];
    const createdArtifacts: { fileId: string; filePath: string }[] = [];

    async function abortSave(message: string, rollback: boolean) {
      if (rollback) {
        for (const artifact of [...createdArtifacts].reverse()) {
          const { error } = await removePaymentFile(artifact.fileId);
          if (error) await removePaymentProofObject(artifact.filePath);
        }
        for (const paymentId of [...createdPaymentIds].reverse()) {
          await removePayment(paymentId, invoiceId);
        }
      }
      onError(message);
      await reload(targetInvoice);
      setSubmitting(false);
    }

    try {
      // ===== Fase 1: create row baru. Gagal di sini tidak perlu rollback. =====
      for (let i = 0; i < snapshot.length; i++) {
        const r = snapshot[i];
        if (r.paymentId) {
          continue;
        }
        const { data: created, error } = await createPayment({
          invoiceId,
          paymentType,
          terminNo: paymentType === 'cash' ? null : i + 1,
          paymentDate: r.paymentDate,
          amount: parseAmount(r.amount) ?? 0,
        });
        if (error || !created) {
          await abortSave(`Gagal simpan payment #${i + 1}: ${error?.message ?? 'unknown'}`, true);
          return;
        }
        r.paymentId = created.id;
        createdPaymentIds.push(created.id);
      }

      // ===== Fase 2: upload bukti baru. Upload gagal menghapus row baru, bukan row lama. =====
      for (const r of snapshot) {
        const paymentId = r.paymentId as string;
        for (const { id, file } of r.newProofs) {
          const upload = await uploadPaymentProof({ invoiceId, paymentId, file });
          if (upload.error) {
            await abortSave(`Upload gagal (${file.name}): ${upload.error.message}`, true);
            return;
          }
          const { data: createdFile, error: recordError } = await createPaymentFileRecord({
            paymentId,
            fileName: upload.fileName,
            filePath: upload.filePath,
            fileUrl: upload.fileUrl,
          });
          if (recordError || !createdFile) {
            const cleanup = await removePaymentProofObject(upload.filePath);
            await abortSave(
              `Gagal catat bukti (${file.name}): ${recordError?.message ?? 'unknown'}${
                cleanup.error ? ` · file Storage gagal dibersihkan: ${cleanup.error.message}` : ''
              }`,
              true,
            );
            return;
          }
          createdArtifacts.push({ fileId: createdFile.id, filePath: createdFile.filePath });
          setRows((previous) => previous.map((candidate) => (
            candidate.localId === r.localId
              ? {
                  ...candidate,
                  existingProofs: [...candidate.existingProofs, createdFile],
                  newProofs: candidate.newProofs.filter((candidateFile) => candidateFile.id !== id),
                }
              : candidate
          )));
        }
      }

      // ===== Fase 3: update row existing. Bukti baru sudah tersimpan duluan. =====
      for (let i = 0; i < snapshot.length; i++) {
        const r = snapshot[i];
        // Row baru sudah berisi nilai akhir saat dibuat; hanya row existing yang di-update.
        if (!r.paymentId || createdPaymentIds.includes(r.paymentId)) continue;
        const { error } = await updatePayment(r.paymentId, invoiceId, {
          paymentDate: r.paymentDate,
          amount: parseAmount(r.amount) ?? 0,
          paymentType,
          terminNo: paymentType === 'cash' ? null : i + 1,
        });
        if (error) {
          await abortSave(`Gagal update payment #${i + 1}: ${error.message}`, true);
          return;
        }
      }

      // ===== Fase 4: operasi destruktif terakhir. =====
      let cleanupPending = false;
      for (const r of snapshot) {
        for (const fileId of r.removedProofIds) {
          const { error, cleanupError } = await removePaymentFile(fileId);
          if (error) {
            await abortSave(`Payment tersimpan, tapi gagal hapus bukti: ${error.message}`, false);
            return;
          }
          // Metadata is already committed; pending media cleanup must not abort
          // payment/status reconciliation or imply the proof record still exists.
          if (cleanupError) cleanupPending = true;
        }
      }

      // Saved-payment deletion is exclusively the preview/confirm RPC flow above.
      // Saving or switching payment type must never implicitly remove persisted rows.

      // ===== Fase 5: refetch canonical lalu sinkronkan status. =====
      const { data: freshPayments, error: refetchError } = await fetchPaymentsByInvoiceId(invoiceId);
      if (refetchError || !freshPayments) {
        await abortSave(
          `Payment tersimpan, tapi status belum disinkronkan karena gagal load ulang: ${refetchError?.message ?? 'unknown'}`,
          false,
        );
        return;
      }
      const totalPaid = freshPayments.reduce((sum, payment) => sum + payment.amount, 0);
      const newOutstanding = computeOutstanding(targetInvoice.totalAmount, totalPaid);
      const newValidation = computeFinanceValidation({
        hasAllRequiredInvoiceFields: true,
        hasCompletePaymentDetail: totalPaid > 0,
        outstanding: newOutstanding,
      });

      const { error: updateError } = await updateInvoice(invoiceId, { financeValidation: newValidation });
      if (updateError) {
        await abortSave(`Payment tersimpan, tapi gagal update invoice: ${updateError.message}`, false);
        return;
      }

      const woStatus: 'INVOICED' | 'PARTIAL_PAID' | 'PAID' = totalPaid === 0
        ? 'INVOICED'
        : newOutstanding === 0 ? 'PAID' : 'PARTIAL_PAID';
      // Status ditulis ke SELURUH variasi Kode Produksi, bukan hanya WO wakil:
      // invoice-nya milik satu kode produksi, sedangkan `workOrderId` di baris
      // invoice cuma menunjuk satu variasi sebagai wakil.
      const { error: woError } = await updateWorkOrderInvoiceStatus(
        targetInvoice.workOrderId,
        woStatus,
        targetInvoice.productionOrderId,
      );
      if (woError) {
        await abortSave(`Payment tersimpan, tapi gagal update status WO: ${woError.message}`, false);
        return;
      }

      setRows((previous) => previous.map((candidate) => ({ ...candidate, newProofs: [] })));
      onSuccess(`Pembayaran tersimpan. Total dibayar ${formatCurrency(totalPaid)}.${cleanupPending ? ' Bukti sudah dihapus; file masih menunggu pembersihan.' : ''}`);
      onSaved();
    } catch (error) {
      await abortSave(
        `Gagal menyimpan pembayaran: ${error instanceof Error ? error.message : 'unknown'}`,
        true,
      );
      return;
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !submitting && !deleteTarget) onClose();
        }}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col p-4 sm:max-w-[680px] sm:p-6">
          <DialogHeader>
            <DialogTitle>Payment {invoice.invoiceCode}</DialogTitle>
            <DialogDescription className="text-[13px] tabular-nums">Total tagihan {formatCurrency(invoice.totalAmount)}</DialogDescription>
          </DialogHeader>

          {loading ? (
            <div role="status" className="space-y-3"><span className="sr-only">Memuat pembayaran</span><Skeleton className="h-5 w-40" /><Skeleton className="h-44 w-full rounded-lg" /></div>
          ) : loadError ? (
            <LoadError error={loadError} onRetry={() => void reload(invoice)} />
          ) : (
            <div className="-mx-4 min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-1 sm:-mx-6 sm:px-6">
              <div className="flex items-center gap-6">
                <RadioGroup
                  value={paymentType}
                  onValueChange={(v) => requestTypeChange(v as PaymentType)}
                  className="flex items-center gap-6"
                  disabled={!canEdit || submitting || deleteTarget !== null}
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="cash" id="pay-type-cash" />
                    <Label htmlFor="pay-type-cash">Cash</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="termin" id="pay-type-termin" />
                    <Label htmlFor="pay-type-termin">Termin</Label>
                  </div>
                </RadioGroup>
              </div>

              <div className="space-y-2">
                {rows.map((row, idx) => {
                  const kept = keptProofs(row);
                  const errors = (attempted && validation.rowErrors[row.localId]) || {};
                  const locked = !canEdit || submitting || deleteTarget !== null;
                  return (
                    <div key={row.localId} className="space-y-3 rounded-lg border border-border p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-foreground">
                          {paymentType === 'cash' ? 'Cash' : `Termin ${idx + 1}`}
                        </span>
                        {(row.paymentId ? canDelete : (canEdit && paymentType === 'termin' && rows.length > 1)) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-red-600 hover:bg-red-50 hover:text-red-700"
                            onClick={() => removeRow(row)}
                            disabled={submitting || deleteTarget !== null}
                          >
                            <Trash2 />{row.paymentId ? 'Hapus permanen' : 'Hapus termin'}
                          </Button>
                        )}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor={`date-${row.localId}`}>Tanggal pembayaran</Label>
                          <AppDatePicker
                            id={`date-${row.localId}`}
                            value={row.paymentDate}
                            onChange={(value) => updateRow(row.localId, { paymentDate: value })}
                            disabled={locked}
                          />
                          <FieldError>{errors.date}</FieldError>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`amount-${row.localId}`}>Nominal (Rp)</Label>
                          <RupiahInput
                            id={`amount-${row.localId}`}
                            value={row.amount}
                            onValueChange={(amount) => updateRow(row.localId, { amount })}
                            placeholder="0"
                            className="h-9 text-right text-[13px] tabular-nums"
                            aria-invalid={errors.amount ? true : undefined}
                            disabled={locked}
                          />
                          <FieldError>{errors.amount}</FieldError>
                        </div>
                      </div>

                      <div className="relative">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`proof-${row.localId}`}>Bukti pembayaran</Label>
                          <FileButton
                            id={`proof-${row.localId}`}
                            multiple
                            accept="image/*,application/pdf"
                            onPick={picked => updateRow(row.localId, {
                              newProofs: [...row.newProofs, ...picked.map(file => ({ id: randomUuid(), file }))],
                            })}
                            disabled={locked}
                          >
                            {proofCount(row) > 0 ? 'Tambah bukti' : 'Pilih bukti'}
                          </FileButton>
                        </div>

                        <ul className="space-y-2">
                          {kept.map(proof => (
                            <PaymentProof key={proof.id} proof={proof}
                              onRemove={canDelete && !locked ? () => updateRow(row.localId, {
                                removedProofIds: [...row.removedProofIds, proof.id],
                              }) : undefined} />
                          ))}
                          {row.removedProofIds.length > 0 && (
                            <li>
                              <Button type="button" variant="link" size="sm" disabled={!canDelete || locked}
                                onClick={() => updateRow(row.localId, { removedProofIds: [] })}
                                className="h-auto p-0 gap-1 text-[11px] text-slate-500">
                                <Undo2 className="w-3 h-3" /> Batalkan {row.removedProofIds.length} penghapusan bukti
                              </Button>
                            </li>
                          )}
                          {row.newProofs.map(({ id, file }) => (
                            <PaymentProof key={id} proof={file}
                              onRemove={locked ? undefined : () => updateRow(row.localId, {
                                newProofs: row.newProofs.filter(item => item.id !== id),
                              })} />
                          ))}
                        </ul>

                        <FieldError>{errors.proof}</FieldError>
                      </div>
                    </div>
                  );
                })}
              </div>

              {paymentType === 'termin' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addTerminRow}
                  disabled={!canEdit || submitting || deleteTarget !== null}
                >
                  <Plus />Tambah termin
                </Button>
              )}

              {isOverpayment && (
                <Alert>
                  <TriangleAlert />
                  <AlertTitle>Total pembayaran melebihi tagihan</AlertTitle>
                  <AlertDescription>
                    Kelebihan {formatCurrency(paymentTotal - invoice.totalAmount)}. Tetap bisa disimpan.
                  </AlertDescription>
                </Alert>
              )}

              <div className="grid grid-cols-2 gap-2 border-t border-gray-100 pt-3">
                <Stat label="Total dibayar" value={formatCurrency(paymentTotal)} />
                <Stat label="Sisa" value={formatCurrency(outstanding)} />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button size="sm" variant="outline" onClick={onClose} disabled={submitting || deleteTarget !== null}>Batal</Button>
            <Button size="sm" onClick={() => void handleSave()} disabled={!canSave}>{submitting ? 'Menyimpan…' : 'Simpan'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canDelete && open && deleteTarget && (
        <PermanentDeleteDialog
          open
          onOpenChange={next => { if (!next) setDeleteTarget(null); }}
          module="invoice_payments"
          ids={[deleteTarget.paymentId]}
          title="Hapus permanen pembayaran tersimpan?"
          onDeleted={result => { void handleDeletedPayment(result); }}
        />
      )}

      <AlertDialog open={confirmCash} onOpenChange={setConfirmCash}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ubah ke pembayaran cash?</AlertDialogTitle>
            <AlertDialogDescription>
              Hanya baris pertama yang ditampilkan dalam mode cash. {rows.length - 1} draft termin lainnya
              disimpan sementara dan akan kembali jika Anda beralih ke termin sebelum menyimpan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={applyCashSwitch}>Ubah ke Cash</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function PaymentProof({ proof, onRemove }: { proof: File | InvoicePaymentFileRow; onRemove?: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState('');
  const saved = 'fileUrl' in proof;
  const name = saved ? proof.fileName : proof.name;
  const photo = !saved && proof.type ? proof.type.startsWith('image/') : /\.(avif|bmp|gif|heic|heif|jpe?g|png|svg|webp)$/i.test(name);
  useEffect(() => {
    if (saved || !photo) return;
    const url = URL.createObjectURL(proof);
    let active = true;
    queueMicrotask(() => { if (active) setPreview(url); });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [proof, saved, photo]);
  const url = saved ? proof.fileUrl : preview;
  return (
    <li className="mt-1.5 space-y-1">
      {photo && url && <SamplingMediaPreview wholePhoto src={url} alt={`bukti ${name}`}
        onRemove={onRemove ? () => setConfirm(true) : undefined} />}
      <div className="flex items-center gap-2 text-[11px]">
        <Paperclip className="size-3 shrink-0 text-muted-foreground" />
        {saved && url ? (
          <a href={url} target="_blank" rel="noreferrer" className="truncate text-blue-600 hover:underline">{name}</a>
        ) : <span className="truncate">{name}</span>}
        {onRemove && !(photo && url) && (
          <Button type="button" variant="link" size="sm" className="h-auto shrink-0 p-0 text-[11px] text-red-500"
            onClick={() => setConfirm(true)}>Hapus</Button>
        )}
      </div>
      {onRemove && <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus bukti pembayaran?</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              {name}{saved ? ' akan dihapus saat pembayaran disimpan.' : ' akan dihapus dari pilihan.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={onRemove}>Hapus</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}
    </li>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[12px] text-muted-foreground">{label}</div>
      <div className="text-[15px] font-semibold tabular-nums text-foreground">{value}</div>
    </div>
  );
}

function FieldError({ children }: { children?: string }) {
  return children ? <p role="alert" className="mt-1.5 text-[12px] text-destructive">{children}</p> : null;
}
