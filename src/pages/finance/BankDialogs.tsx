import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppSelect } from '@/components/AppSelect';
import { DetailRow, FormRow } from '@/components/Expense/ExpenseRows';
import { toOptions } from '@/components/selectOptions';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseMutationCsv, type MutationFile } from '@/lib/bankMutationParser';
import { candidatesFor, matchTotal } from '@/lib/bankReconciliation';
import { stageNames } from '@/lib/expenseApproval';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import {
  bankMutationImport,
  bankMutationMatch,
  bankMutationUnmatch,
  bankMutationIgnore,
  bankReconcileCandidates,
  type MatchKind,
  type Mutation,
  type MutationImportResult,
} from '@/services/bankMutations';
import { Grid, Notice, Popup, SearchField } from './DeskControls';
import { day, directionNames, ROW_BUTTON, rp, stamp, useAction, useRead, valueOfResult } from './desk';

const previewColumns = { Tanggal: 90, Keterangan: 158, Arah: 70, Nominal: 132, Saldo: 140 };
export function ImportDialog({ close, done }: { close: () => void; done: (summary: MutationImportResult) => void }) {
  const [picked, setPicked] = useState<File | null>(null);
  const [file, setFile] = useState<MutationFile>();
  const [tried, setTried] = useState(false);
  const action = useAction();
  const total = file?.rows.length.toLocaleString('id-ID');
  const pending = file?.rows.filter((x) => x.pending).length;
  function pick(next: File | null) {
    setPicked(next);
    setFile(undefined);
    setTried(false);
    void action.run(async () => {
      if (next) setFile(parseMutationCsv(await next.text()));
    });
  }
  function save() {
    setTried(true);
    // Rekening ikut menentukan mutasi mana yang kembar, jadi tidak boleh kosong.
    if (!picked || !file?.bank || !file.accountNo) return;
    const { bank, accountNo, rows } = file;
    void action.run(async () => {
      done(
        await valueOfResult<MutationImportResult>(
          bankMutationImport({ bank, accountNo, rows, fileName: picked.name }),
        ),
      );
    });
  }
  return (
    <Popup
      title="Impor CSV"
      close={close}
      busy={action.busy}
      error={action.error}
      footer={
        <>
          <Button type="button" size="sm" variant="outline" disabled={action.busy} onClick={close}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={action.busy || !file?.rows.length}
            aria-busy={action.busy}
            onClick={save}
          >
            {action.busy && <Loader2 className="animate-spin" />}
            {file ? `Impor ${total} mutasi` : 'Impor'}
          </Button>
        </>
      }
    >
      <div className="divide-y divide-border/60">
        <FormRow htmlFor="mutation-file" label="Berkas BCA / BRI">
          <FileField id="mutation-file" file={picked} onChange={pick} accept=".csv,text/csv" />
        </FormRow>
        {file && (
          <>
            <FormRow htmlFor="mutation-bank-trigger" label="Bank" error={tried && !file.bank ? 'Pilih bank.' : undefined}>
              <AppSelect
                id="mutation-bank"
                placeholder="Pilih bank"
                showPlaceholderOption={false}
                value={file.bank ?? ''}
                options={toOptions(['BCA', 'BRI'])}
                onValueChange={(v) => setFile({ ...file, bank: v === 'BCA' || v === 'BRI' ? v : null })}
                className="gap-0"
                triggerClassName="h-9 text-[13px]"
              />
            </FormRow>
            <FormRow
              htmlFor="mutation-account"
              label="Nomor rekening"
              error={tried && !file.accountNo ? 'Isi nomor rekening.' : undefined}
            >
              <Input
                id="mutation-account"
                className="tabular-nums"
                value={file.accountNo}
                aria-invalid={(tried && !file.accountNo) || undefined}
                inputMode="numeric"
                onChange={(e) => setFile({ ...file, accountNo: e.target.value.replace(/\D/g, '') })}
              />
            </FormRow>
          </>
        )}
      </div>
      {file && (
        <div className="space-y-2 pt-2">
          <p className="text-[13px] font-semibold tabular-nums">
            {[
              file.rows.length && `${total} mutasi`,
              pending && `${pending} PEND`,
              file.skipped.length && `${file.skipped.length} baris tidak terbaca`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {!!file.skipped.length && (
            <div className="max-h-28 overflow-y-auto text-[12px] text-destructive">
              {file.skipped.map((x) => (
                <p key={x.line}>
                  Baris {x.line}: {x.reason}
                </p>
              ))}
            </div>
          )}
          <Grid
            inline
            unit="mutasi"
            columns={previewColumns}
            rows={[...file.rows].sort((a, b) => (b.date ?? 'z').localeCompare(a.date ?? 'z'))}
            cells={(x) => [
              x.pending ? 'PEND' : day(x.date),
              x.description,
              directionNames[x.direction],
              rp(x.amount),
              rp(x.balance),
            ]}
          />
        </div>
      )}
    </Popup>
  );
}

const load = () => valueOfResult(bankReconcileCandidates());
const labels = { EXPENSE: 'Expense', TOPUP: 'Top up', INVOICE_PAYMENT: 'Invoice' };
interface Transaction {
  kind: MatchKind;
  date: string;
  title: string;
  subtitle: string;
}
/** Baris kedua sebuah transaksi. Keterangan top up dari server berakhir dengan bulan `YYYY-MM`. */
const detail = (x: Transaction) =>
  [day(x.date), x.kind === 'TOPUP' ? x.subtitle.replace(/\d{4}-\d{2}$/, formatMonthYearFromYm) : x.subtitle]
    .filter(Boolean)
    .join(' · ');
function TransactionText({ of }: { of: Transaction }) {
  return (
    <div className="min-w-0 whitespace-normal break-words">
      {labels[of.kind]} · {of.title}
      <p className="text-muted-foreground">{detail(of)}</p>
    </div>
  );
}
export function ReconcileDialog({
  row,
  edit,
  close,
  done,
}: {
  row: Mutation;
  edit: boolean;
  close: () => void;
  done: () => void;
}) {
  const action = useAction();
  const { total, difference } = matchTotal(row.amount, row.matches);
  const ignored = row.status === 'IGNORED';
  const matched = row.matches.length > 0;
  function save(request: () => Promise<unknown>) {
    if (edit)
      void action.run(async () => {
        await request();
        done();
      });
  }
  return (
    <Popup
      title={`${row.bank} ${row.accountNo} · ${day(row.date)} · ${directionNames[row.direction]}`}
      busy={action.busy}
      error={action.error}
      close={close}
      footer={
        (edit || matched) && (
          <>
            {matched ? (
              <span className="mr-auto text-[13px] tabular-nums">
                Selisih <strong className={difference ? 'text-destructive' : undefined}>{rp(difference)}</strong>
              </span>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mr-auto"
                disabled={action.busy}
                onClick={() => save(() => valueOfResult(bankMutationIgnore([row.id], !ignored)))}
              >
                {ignored ? 'Batalkan abaikan' : 'Abaikan'}
              </Button>
            )}
            {edit && (
              <Button type="button" size="sm" variant="outline" disabled={action.busy} onClick={close}>
                Batal
              </Button>
            )}
          </>
        )
      }
    >
      <div className="divide-y divide-border/60">
        <DetailRow label="Keterangan">
          {row.description}
          {row.pending && ' · PEND'}
        </DetailRow>
        <DetailRow label="Nominal" strong>
          {rp(row.amount)}
        </DetailRow>
        {ignored && (
          <DetailRow label="Diabaikan">
            {row.ignoredBy} · {stamp(row.ignoredAt)}
          </DetailRow>
        )}
        {matched && (
          <DetailRow label="Pasangan" strong>
            {rp(total)}
          </DetailRow>
        )}
      </div>
      {matched && (
        <ul className="mt-1 divide-y divide-border/60 rounded-lg border px-3 text-[12px]">
          {row.matches.map((x) => (
            <li key={x.id} className="flex items-center gap-3 py-2 max-sm:flex-wrap max-sm:gap-y-1">
              <div className="min-w-0 flex-1 max-sm:basis-full">
                <TransactionText of={x} />
                <p className="text-muted-foreground">
                  {x.matchedBy} · {stamp(x.matchedAt)}
                </p>
              </div>
              <span className="shrink-0 tabular-nums max-sm:mr-auto">{rp(x.amount)}</span>
              {edit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={ROW_BUTTON}
                  onClick={() => save(() => valueOfResult(bankMutationUnmatch(x.id)))}
                >
                  Lepas
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!ignored && <Candidates row={row} edit={edit} save={save} />}
    </Popup>
  );
}
const candidateColumns = { Transaksi: 216, Nominal: 132, 'Sisa setelah cocok': 142 };
const matchColumns = { ...candidateColumns, Aksi: 100 };
function Candidates({
  row,
  edit,
  save,
}: {
  row: Mutation;
  edit: boolean;
  save: (request: () => Promise<unknown>) => void;
}) {
  const query = useRead(load);
  const [search, setSearch] = useState('');
  if (!query.data) return <Notice {...query} />;
  const { same, other, pending } = candidatesFor(row, query.data);
  const found = (amount: number, ...text: string[]) =>
    [...text, amount, rp(amount)].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const requests = pending.filter((x) => found(x.amount, x.requestNo, x.title, x.subtitle));
  const groups = [
    { title: 'Nominal sesuai', items: same },
    { title: 'Nominal berbeda', items: other },
  ]
    .map(({ title, items }) => ({ title, rows: items.filter((x) => found(x.amount, x.title, detail(x))) }))
    .filter(({ rows }) => rows.length);
  return (
    <div className="space-y-4 pt-4">
      <SearchField placeholder="Cari transaksi atau nominal" value={search} onChange={setSearch} />
      {!!requests.length && (
        <div className="space-y-1 rounded-lg bg-muted p-3 text-[12px]">
          <h3 className="text-[13px] font-semibold">Pengajuan Expense belum selesai</h3>
          {requests.map((x) => (
            <p key={x.refId} className="break-words">
              {day(x.date)} · {x.requestNo} · {x.title} · {stageNames[x.stage]} · {rp(x.amount)}
            </p>
          ))}
        </div>
      )}
      {!groups.length && <p className="py-6 text-center text-[13px] text-muted-foreground">Tidak ada data</p>}
      {groups.map(({ title, rows }) => (
        <section key={title} className="min-w-0 space-y-2">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          <Grid
            inline
            unit="transaksi"
            resetKey={search}
            columns={edit ? matchColumns : candidateColumns}
            rows={rows}
            cells={(x) => [
              <TransactionText of={x} />,
              rp(x.amount),
              rp(matchTotal(row.amount, [...row.matches, x]).difference),
              ...(edit
                ? [
                    <Button
                      type="button"
                      size="sm"
                      className={ROW_BUTTON}
                      onClick={() => save(() => valueOfResult(bankMutationMatch(row.id, x.kind, x.refId)))}
                    >
                      Cocokkan
                    </Button>,
                  ]
                : []),
            ]}
          />
        </section>
      ))}
    </div>
  );
}
