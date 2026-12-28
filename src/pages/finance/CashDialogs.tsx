import { useCallback, useState } from 'react';
import { AppSelect } from '@/components/AppSelect';
import { compressPhoto } from '@/components/TailorDesign/photos';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { acceptedFiles, validateAttachment } from '@/lib/expenseApproval';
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
} from '@/services/pettyCash';
import { Grid, Notice, Popup } from './DeskControls';
import { day, rp, stamp, useAction, useRead, valueOfResult } from './desk';

type DialogProps = { close: () => void; done: () => void };
async function attachment(file?: File) {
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
}: {
  id: string;
  kind?: CashFileKind;
  label?: string;
}) {
  const [url, setUrl] = useState('');
  const action = useAction();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={action.busy}
        onClick={() =>
          action.run(async () => {
            const data = await valueOfResult(cashFile(kind, id));
            if (!data) throw new Error('Bukti tidak tersedia.');
            setUrl(data);
          })
        }
      >
        {label}
      </Button>
      <Notice error={action.error} />
      {url && (
        <Popup title={label} close={() => setUrl('')}>
          {url.startsWith('data:application/pdf') ? (
            <iframe title={label} className="h-[60vh] w-full" src={url} />
          ) : (
            <img className="max-h-[65vh] w-full object-contain" src={url} alt={label} />
          )}
          <a download={label} href={url}>
            Unduh bukti
          </a>
        </Popup>
      )}
    </>
  );
}
export function Movements({ wallet, period, close }: { wallet: CashAccount; period: string; close: () => void }) {
  const query = useRead(useCallback(() => valueOfResult(cashMovements(wallet.id, period)), [wallet.id, period]));
  return (
    <Popup title={`Pemakaian ${wallet.name} · ${period}`} close={close}>
      <Notice {...query} />
      {query.data && (
        <Grid
          headers={['Tanggal', 'Nama barang', 'Item', 'Vendor', 'Nominal', 'Catatan']}
          rows={[...query.data].sort((a, b) => b.date.localeCompare(a.date))}
          rowKey={(x) => x.id}
          cells={(x) => [day(x.date), x.goods, x.item, x.vendor, rp(x.amount), x.note]}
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
  const [period, setPeriod] = useState(initial);
  const [selected, setSelected] = useState('');
  const [actionKey] = useState(randomUuid);
  const action = useAction();
  const choices = balances
    .filter((x) => x.accountId === wallet.id && x.period <= period && x.hasProof)
    .sort((a, b) => b.period.localeCompare(a.period));
  const balance = balances.find((x) => x.accountId === wallet.id && x.period === period);
  const basis = choices.find((x) => x.id === selected) ?? choices[0];
  const title = topup ? 'Ajukan top up' : balance ? 'Ubah saldo' : 'Tutup bulan';
  return (
    <Popup title={`${title} · ${wallet.name}`} close={close} busy={action.busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const amount = Number(data.get('amount'));
          const note = String(data.get('note'));
          const file = data.get('file');
          void action.run(async () => {
            if (topup) {
              if (!basis) return;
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
                  proof: await attachment(file instanceof File && file.name ? file : undefined),
                }),
              );
            }
            done();
          });
        }}
      >
        <fieldset disabled={action.busy} className="grid min-w-0 gap-3">
          <label>
            Bulan
            <Input
              required
              type="month"
              value={period}
              max={topup ? undefined : currentPeriod()}
              onChange={(e) => {
                setPeriod(e.target.value);
                setSelected('');
              }}
            />
          </label>
          {topup ? (
            basis ? (
              <>
                <AppSelect
                  label="Saldo acuan"
                  options={choices.map((x) => ({ value: x.id, label: `${x.period} · ${rp(x.endingBalance)}` }))}
                  value={basis.id}
                  onValueChange={setSelected}
                />
                <Proof id={basis.id} />
              </>
            ) : (
              <p>Tutup bulan dompet ini terlebih dahulu untuk menyiapkan bukti saldo.</p>
            )
          ) : (
            balance && <Proof id={balance.id} />
          )}
          <label>
            {topup ? 'Nominal' : 'Saldo akhir'} (Rp)
            <Input
              key={topup ? 'amount' : period}
              name="amount"
              type="number"
              required
              min={topup ? 1 : 0}
              defaultValue={topup ? undefined : balance?.endingBalance}
            />
          </label>
          {!topup && (
            <label>
              {balance ? 'Ganti bukti (opsional)' : 'Bukti saldo'}
              <Input key={period} name="file" type="file" accept={acceptedFiles.join(',')} required={!balance} />
            </label>
          )}
          <label>
            Catatan
            <Input key={topup ? 'note' : period} name="note" defaultValue={topup ? '' : balance?.note} />
          </label>
          <Notice error={action.error} />
          <Button type="submit" disabled={topup && !basis}>
            Simpan
          </Button>
        </fieldset>
      </form>
    </Popup>
  );
}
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
  const [file, setFile] = useState<File>();
  const [reason, setReason] = useState('');
  const [body, setBody] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const comments = useRead(useCallback(() => valueOfResult(cashTopupComments(row.id)), [row.id]));
  const advance = edit && canAdvanceTopup(row, profile);
  const reject = edit && canRejectTopup(row, profile);
  function step(rejecting: boolean) {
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
    <Popup title={`${row.requestNo} · ${wallet}`} close={close} busy={action.busy}>
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          {stage.label} · {row.period}
        </strong>
        <strong>{rp(row.amount)}</strong>
      </div>
      <p className="break-words">{row.note}</p>
      <div className="space-y-1">
        {[
          ['Diajukan', row.submittedBy, row.submittedAt],
          ['Disetujui', row.reviewedBy, row.reviewedAt],
          ['Dibayar', row.paidBy, row.paidAt],
          ['Diterima', row.receivedBy, row.receivedAt],
          ['Diverifikasi', row.validatedBy, row.validatedAt],
          ['Ditolak', row.rejectedBy, row.rejectedAt],
        ].map(
          ([label, by, at]) =>
            at && (
              <p key={label}>
                {label} · {by} · {stamp(at)}
              </p>
            ),
        )}
        {row.rejectionReason && <p>Alasan: {row.rejectionReason}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {balance && (
          <>
            {balance.period} · {rp(balance.endingBalance)}
            <Proof id={balance.id} />
          </>
        )}
        {row.hasPaymentProof && <Proof id={row.id} kind="payment" label="Bukti transfer" />}
        {row.hasReceiptProof && <Proof id={row.id} kind="receipt" label="Bukti saldo masuk" />}
      </div>
      <fieldset disabled={action.busy} className="grid min-w-0 gap-3">
        {advance && stage.proof && !rejecting && (
          <label>
            {stage.proof === 'payment' ? 'Unggah bukti transfer' : 'Unggah bukti saldo masuk'}
            <Input type="file" accept={acceptedFiles.join(',')} onChange={(e) => setFile(e.target.files?.[0])} />
          </label>
        )}
        {rejecting && (
          <Input placeholder="Alasan penolakan" value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
        <div className="flex justify-end gap-2">
          {reject && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRejecting(!rejecting);
                setFile(undefined);
              }}
            >
              {rejecting ? 'Batal' : 'Tolak'}
            </Button>
          )}
          {rejecting ? (
            <Button variant="destructive" size="sm" disabled={!reason.trim()} onClick={() => step(true)}>
              Konfirmasi tolak
            </Button>
          ) : (
            advance && (
              <Button size="sm" disabled={!!stage.proof && !file} onClick={() => step(false)}>
                {
                  {
                    SUBMITTED: 'Setujui',
                    APPROVED: 'Konfirmasi pembayaran',
                    PAID: 'Konfirmasi penerimaan',
                    RECEIVED: 'Validasi',
                    VALIDATED: '',
                    REJECTED: '',
                  }[row.status]
                }
              </Button>
            )
          )}
        </div>
        <Notice error={action.error} />
        <strong className="border-t pt-3">Diskusi</strong>
        <Notice {...comments} />
        {comments.data?.map((x) => (
          <div className="break-words" key={x.id}>
            <span className="text-muted-foreground">
              {x.author} · {stamp(x.createdAt)}
            </span>
            <p>{x.body}</p>
          </div>
        ))}
        {edit && (
          <div className="flex gap-2">
            <Input
              placeholder="Tambah komentar"
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <Button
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
      </fieldset>
    </Popup>
  );
}
