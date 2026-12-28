import { useCallback, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { DetailRow, FormRow } from '@/components/Expense/ExpenseRows';
import { MonthField } from '@/components/MonthField';
import { RupiahInput } from '@/components/RupiahInput';
import { compressPhoto } from '@/components/TailorDesign/photos';
import { FileField } from '@/components/Upload/FileField';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { acceptedFiles, validateAttachment } from '@/lib/expenseApproval';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { canAdvanceTopup, canRejectTopup, currentPeriod, topupStages } from '@/lib/pettyCash';
import { randomUuid } from '@/lib/utils';
import {
  cashFile,
  cashMonthClose,
  cashMovements,
  cashTopupCommentAdd,
  cashTopupComments,
  cashTopupStep,
  cashTopupSubmit,
  type CashAccount,
  type CashBalance,
  type CashFileKind,
  type CashTopup,
  type TopupStatus,
} from '@/services/pettyCash';
import { Grid, Notice, Popup } from './DeskControls';
import { day, rp, stamp, useAction, useRead, valueOfResult } from './desk';

type DialogProps = { close: () => void; done: () => void };
async function attachment(file: File | null) {
  if (!file) return null;
  // Pertahankan bukti asli yang muat. PDF tidak boleh diubah menjadi gambar.
  if (file.size > 3 * 1024 * 1024 && file.type.startsWith('image/') && acceptedFiles.includes(file.type)) {
    return { name: file.name.replace(/\.[^.]*$/, '') + '.jpg', dataUrl: await compressPhoto(file) };
  }
  validateAttachment(file);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Berkas tidak terbaca.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, dataUrl };
}
export function Proof({
  id,
  kind = 'balance',
  label = 'Bukti saldo',
  children = label,
  ...button
}: ButtonProps & { id: string; kind?: CashFileKind; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" {...button} onClick={() => setOpen(true)}>
        {children}
      </Button>
      {open && <ProofDialog id={id} kind={kind} label={label} close={() => setOpen(false)} />}
    </>
  );
}
function ProofDialog({ id, kind, label, close }: { id: string; kind: CashFileKind; label: string; close: () => void }) {
  const query = useRead(
    useCallback(async () => {
      const url = await valueOfResult(cashFile(kind, id));
      if (!url) throw new Error('Bukti tidak tersedia.');
      return url;
    }, [kind, id]),
  );
  const url = query.data;
  return (
    <Popup
      title={label}
      close={close}
      footer={
        url && (
          <Button asChild size="sm">
            <a download={label} href={url}>
              <Download />
              Unduh bukti
            </a>
          </Button>
        )
      }
    >
      <Notice {...query} />
      {url &&
        (url.startsWith('data:application/pdf') ? (
          <iframe title={label} className="h-[60vh] w-full" src={url} />
        ) : (
          <img className="max-h-[65vh] w-full object-contain" src={url} alt={label} />
        ))}
    </Popup>
  );
}
/** Tautan ke bukti yang sudah tersimpan, sama seperti lampiran di ExpenseDialog. */
function StoredProof({ id }: { id: string }) {
  return (
    <Proof
      id={id}
      variant="link"
      className="mb-1 h-auto p-0 text-[12px] font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground"
    >
      Lihat berkas tersimpan
    </Proof>
  );
}
const movementColumns = { Tanggal: 90, 'Nama barang': 150, Vendor: 110, Nominal: 132, Catatan: 108 };
export function Movements({ wallet, period, close }: { wallet: CashAccount; period: string; close: () => void }) {
  const query = useRead(useCallback(() => valueOfResult(cashMovements(wallet.id, period)), [wallet.id, period]));
  return (
    <Popup title={`Pemakaian ${wallet.name} · ${formatMonthYearFromYm(period)}`} close={close}>
      <Notice {...query} />
      {query.data && (
        <Grid
          inline
          unit="catatan"
          columns={movementColumns}
          rows={[...query.data].sort((a, b) => b.date.localeCompare(a.date))}
          cells={(x) => [
            day(x.date),
            <div className="whitespace-normal break-words">
              {x.goods || x.item || '—'}
              {x.goods && x.item && <p className="text-muted-foreground">{x.item}</p>}
            </div>,
            x.vendor || '—',
            rp(x.amount),
            x.note || '—',
          ]}
        />
      )}
    </Popup>
  );
}
export function CashForm({
  wallet,
  balances,
  initial,
  topup,
  close,
  done,
}: DialogProps & { wallet: CashAccount; balances: CashBalance[]; initial: string; topup: boolean }) {
  const saved = (period: string) =>
    topup ? undefined : balances.find((x) => x.accountId === wallet.id && x.period === period);
  const start = (period: string) => ({
    period,
    amount: String(saved(period)?.endingBalance ?? ''),
    note: saved(period)?.note ?? '',
    file: null as File | null,
  });
  const [form, setForm] = useState(() => start(initial));
  const [selected, setSelected] = useState('');
  const [tried, setTried] = useState(false);
  const [actionKey] = useState(randomUuid);
  const action = useAction();
  const { period, note, file } = form;
  const patch = (next: Partial<typeof form>) => setForm((current) => ({ ...current, ...next }));
  const choices = balances
    .filter((x) => x.accountId === wallet.id && x.period <= period && x.hasProof)
    .sort((a, b) => b.period.localeCompare(a.period));
  const basis = choices.find((x) => x.id === selected) ?? choices[0];
  const balance = saved(period);
  const amount = form.amount === '' ? null : Number(form.amount);
  const amountError = topup ? !amount && 'Isi nominal lebih dari 0.' : amount === null && 'Isi saldo akhir.';
  const fileError = !topup && !balance && !file && 'Lampirkan bukti saldo.';
  // Pesan merah baru muncul setelah mencoba menyimpan, sama seperti ExpenseDialog.
  const shown = (message: string | false) => (tried && message) || undefined;
  const title = topup ? 'Ajukan top up' : balance ? 'Ubah saldo' : 'Tutup bulan';
  function save() {
    setTried(true);
    if (amountError || fileError || amount === null || (topup && !basis)) return;
    void action.run(async () => {
      if (topup) {
        await valueOfResult(
          cashTopupSubmit({ accountId: wallet.id, actionKey, period, amount, note, balanceId: basis.id }),
        );
      } else {
        await valueOfResult(
          cashMonthClose({
            accountId: wallet.id,
            period,
            endingBalance: amount,
            note,
            expectedRevision: balance?.revision ?? null,
            proof: await attachment(file),
          }),
        );
      }
      done();
    });
  }
  return (
    <Popup
      title={`${title} · ${wallet.name}`}
      close={close}
      busy={action.busy}
      error={action.error}
      footer={
        <>
          <Button type="button" size="sm" variant="outline" disabled={action.busy} onClick={close}>
            Batal
          </Button>
          <Button
            type="submit"
            form="cash-form"
            size="sm"
            disabled={action.busy || (topup && !basis)}
            aria-busy={action.busy}
          >
            {action.busy && <Loader2 className="animate-spin" />}
            Simpan
          </Button>
        </>
      }
    >
      <form
        id="cash-form"
        noValidate
        className="divide-y divide-border/60"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <FormRow htmlFor="cash-month" label="Bulan">
          <MonthField
            id="cash-month"
            value={period}
            max={topup ? undefined : currentPeriod()}
            onChange={(next) => {
              if (topup) patch({ period: next });
              else setForm(start(next));
              setSelected('');
            }}
          />
        </FormRow>
        {topup && (
          <FormRow htmlFor="cash-basis-trigger" label="Saldo acuan">
            {basis ? (
              <>
                <StoredProof key={basis.id} id={basis.id} />
                <AppSelect
                  id="cash-basis"
                  options={choices.map((x) => ({
                    value: x.id,
                    label: `${formatMonthYearFromYm(x.period)} · ${rp(x.endingBalance)}`,
                  }))}
                  value={basis.id}
                  onValueChange={setSelected}
                  className="gap-0"
                  triggerClassName="h-9 text-[13px]"
                />
              </>
            ) : (
              <p className="text-[13px]">Tutup bulan dompet ini terlebih dahulu untuk menyiapkan bukti saldo.</p>
            )}
          </FormRow>
        )}
        <FormRow htmlFor="cash-amount" label={topup ? 'Nominal' : 'Saldo akhir'} error={shown(amountError)}>
          <RupiahInput
            id="cash-amount"
            className="tabular-nums"
            aria-invalid={Boolean(shown(amountError)) || undefined}
            value={form.amount}
            onValueChange={(next) => patch({ amount: next })}
          />
        </FormRow>
        {!topup && (
          <FormRow htmlFor="cash-proof" label="Bukti saldo" error={shown(fileError)}>
            {balance && !file && <StoredProof id={balance.id} />}
            <FileField
              key={period}
              id="cash-proof"
              file={file}
              onChange={(next) => patch({ file: next })}
              accept={acceptedFiles.join(',')}
            />
          </FormRow>
        )}
        <FormRow htmlFor="cash-note" label="Catatan">
          <Input id="cash-note" value={note} onChange={(e) => patch({ note: e.target.value })} />
        </FormRow>
      </form>
    </Popup>
  );
}
const advanceNames: Partial<Record<TopupStatus, string>> = {
  SUBMITTED: 'Setujui',
  APPROVED: 'Konfirmasi pembayaran',
  PAID: 'Konfirmasi penerimaan',
  RECEIVED: 'Validasi',
};
export function TopupDetail({
  row,
  balance,
  wallet,
  edit,
  close,
  done,
  commented,
}: DialogProps & { row: CashTopup; balance?: CashBalance; wallet: string; edit: boolean; commented: () => void }) {
  const { profile } = useAuth();
  const stage = topupStages[row.status];
  const action = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [body, setBody] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const comments = useRead(useCallback(() => valueOfResult(cashTopupComments(row.id)), [row.id]));
  const advance = edit && canAdvanceTopup(row, profile);
  const reject = edit && canRejectTopup(row, profile);
  function step() {
    if (rejecting ? !reject : !advance) return;
    void action.run(async () => {
      await valueOfResult(
        cashTopupStep({
          id: row.id,
          expectedRevision: row.revision,
          expectedStatus: row.status,
          action: rejecting ? 'reject' : 'advance',
          reason: rejecting ? reason : null,
          proof: rejecting ? null : await attachment(file),
        }),
      );
      done();
    });
  }
  return (
    <Popup
      title={`${row.requestNo} · ${wallet}`}
      close={close}
      busy={action.busy}
      error={action.error}
      footer={
        (advance || reject) && (
          <>
            {reject && !rejecting && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mr-auto"
                disabled={action.busy}
                onClick={() => {
                  setRejecting(true);
                  setFile(null);
                }}
              >
                Tolak
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={action.busy}
              onClick={() => (rejecting ? setRejecting(false) : close())}
            >
              Batal
            </Button>
            {(rejecting || advance) && (
              <Button
                type="button"
                variant={rejecting ? 'destructive' : 'default'}
                size="sm"
                disabled={action.busy || (rejecting ? !reason.trim() : !!stage.proof && !file)}
                aria-busy={action.busy}
                onClick={step}
              >
                {action.busy && <Loader2 className="animate-spin" />}
                {rejecting ? 'Konfirmasi tolak' : advanceNames[row.status]}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="divide-y divide-border/60">
        <DetailRow label="Status">{stage.label}</DetailRow>
        {row.rejectionReason && <DetailRow label="Alasan penolakan">{row.rejectionReason}</DetailRow>}
        <DetailRow label="Bulan">{formatMonthYearFromYm(row.period)}</DetailRow>
        <DetailRow label="Nominal" strong>
          {rp(row.amount)}
        </DetailRow>
        <DetailRow label="Catatan">{row.note}</DetailRow>
        {balance && (
          <DetailRow label="Saldo acuan">
            {formatMonthYearFromYm(balance.period)} · {rp(balance.endingBalance)}
          </DetailRow>
        )}
        {[
          { label: 'Diajukan', by: row.submittedBy, at: row.submittedAt },
          { label: 'Disetujui', by: row.reviewedBy, at: row.reviewedAt },
          { label: 'Dibayar', by: row.paidBy, at: row.paidAt },
          { label: 'Diterima', by: row.receivedBy, at: row.receivedAt },
          { label: 'Diverifikasi', by: row.validatedBy, at: row.validatedAt },
          { label: 'Ditolak', by: row.rejectedBy, at: row.rejectedAt },
        ].map(
          ({ label, by, at }) =>
            at && (
              <DetailRow key={label} label={label}>
                {by} · {stamp(at)}
              </DetailRow>
            ),
        )}
        {(balance || row.hasPaymentProof || row.hasReceiptProof) && (
          <DetailRow label="Bukti">
            <div className="flex flex-wrap gap-2">
              {balance && <Proof id={balance.id} />}
              {row.hasPaymentProof && <Proof id={row.id} kind="payment" label="Bukti transfer" />}
              {row.hasReceiptProof && <Proof id={row.id} kind="receipt" label="Bukti saldo masuk" />}
            </div>
          </DetailRow>
        )}
        {advance && stage.proof && !rejecting && (
          <FormRow
            htmlFor="topup-proof"
            label={stage.proof === 'payment' ? 'Unggah bukti transfer' : 'Unggah bukti saldo masuk'}
          >
            <FileField id="topup-proof" file={file} onChange={setFile} accept={acceptedFiles.join(',')} />
          </FormRow>
        )}
        {rejecting && (
          <FormRow htmlFor="topup-reason" label="Alasan penolakan">
            <Textarea id="topup-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormRow>
        )}
      </div>
      <section className="space-y-3 border-t pt-4 text-[13px]">
        <h3 className="font-semibold">Diskusi</h3>
        <Notice {...comments} />
        {comments.data?.map((x) => (
          <div className="break-words" key={x.id}>
            <p className="text-[12px] text-muted-foreground">
              {x.author} · {stamp(x.createdAt)}
            </p>
            <p>{x.body}</p>
          </div>
        ))}
        {edit && (
          <div className="flex items-center gap-2">
            <Input
              aria-label="Tambah komentar"
              placeholder="Tambah komentar"
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              className="text-xs"
              disabled={!body.trim()}
              onClick={() =>
                action.run(async () => {
                  await valueOfResult(cashTopupCommentAdd(row.id, body));
                  setBody('');
                  comments.reload();
                  commented();
                })
              }
            >
              Kirim
            </Button>
          </div>
        )}
      </section>
    </Popup>
  );
}
