import { useState } from 'react';
import { AppSelect } from '@/components/AppSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseMutationCsv, type MutationFile } from '@/lib/bankMutationParser';
import { candidatesFor, matchTotal } from '@/lib/bankReconciliation';
import {
  bankMutationImport,
  bankMutationMatch,
  bankMutationUnmatch,
  bankMutationIgnore,
  bankReconcileCandidates,
  type Mutation,
  type MutationImportResult,
} from '@/services/bankMutations';
import { Grid, Notice, Popup } from './DeskControls';
import { day, rp, stamp, useAction, useRead, valueOfResult } from './desk';
export function ImportDialog({ close, done }: { close: () => void; done: (summary: MutationImportResult) => void }) {
  const [file, setFile] = useState<MutationFile & { fileName: string }>();
  const action = useAction();
  return (
    <Popup title="Impor CSV" close={close} busy={action.busy}>
      <fieldset disabled={action.busy} className="grid min-w-0 gap-3">
        <label>
          Berkas BCA / BRI
          <Input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              setFile(undefined);
              if (picked)
                void action.run(async () => {
                  const parsed = parseMutationCsv(await picked.text());
                  setFile({ ...parsed, fileName: picked.name });
                });
            }}
          />
        </label>
        {file && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <AppSelect
                label="Bank"
                placeholder="Pilih bank"
                value={file.bank ?? ''}
                options={['BCA', 'BRI'].map((value) => ({ value, label: value }))}
                onValueChange={(v) => setFile({ ...file, bank: v === 'BCA' || v === 'BRI' ? v : null })}
              />
              <label>
                Nomor rekening
                <Input
                  value={file.accountNo}
                  inputMode="numeric"
                  onChange={(e) => setFile({ ...file, accountNo: e.target.value.replace(/\D/g, '') })}
                />
              </label>
            </div>
            <strong>
              {file.rows.length} mutasi · {file.rows.filter((x) => x.pending).length} PEND · {file.skipped.length}{' '}
              dilewati
            </strong>
            {!!file.skipped.length && (
              <div className="max-h-28 overflow-auto text-destructive">
                {file.skipped.map((x) => (
                  <p key={x.line}>
                    Baris {x.line}: {x.reason}
                  </p>
                ))}
              </div>
            )}
            <Grid
              headers={['Tanggal', 'Keterangan', 'Arah', 'Nominal', 'Saldo']}
              rows={file.rows
                .map((x, i) => ({ ...x, key: String(i) }))
                .sort((a, b) => (b.date ?? 'z').localeCompare(a.date ?? 'z'))}
              rowKey={(x) => x.key}
              cells={(x) => [x.pending ? 'PEND' : day(x.date), x.description, x.direction, rp(x.amount), rp(x.balance)]}
            />
            <Button
              disabled={!file.bank || !file.rows.length}
              onClick={() =>
                action.run(async () => {
                  if (file.bank)
                    done(
                      await valueOfResult<MutationImportResult>(
                        bankMutationImport({
                          bank: file.bank,
                          fileName: file.fileName,
                          accountNo: file.accountNo,
                          rows: file.rows,
                        }),
                      ),
                    );
                })
              }
            >
              Impor {file.rows.length} mutasi
            </Button>
          </>
        )}
        <Notice {...action} loading={action.busy} />
      </fieldset>
    </Popup>
  );
}
const load = () => valueOfResult(bankReconcileCandidates());
const labels = { EXPENSE: 'Expense', TOPUP: 'Top up', INVOICE_PAYMENT: 'Invoice' };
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
  function save(request: () => Promise<unknown>) {
    if (edit)
      void action.run(async () => {
        await request();
        done();
      });
  }
  return (
    <Popup
      title={`${row.bank} ${row.accountNo} · ${day(row.date)} · ${row.direction}`}
      busy={action.busy}
      close={close}
    >
      <p className="break-words">
        {row.description} {row.pending && '· PEND'}
      </p>
      <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-3 font-medium tabular-nums">
        <span>Mutasi {rp(row.amount)}</span>
        <span>Pasangan {rp(total)}</span>
        <span className={difference ? 'text-destructive' : ''}>Selisih {rp(difference)}</span>
      </div>
      <Notice error={action.error} />
      <fieldset disabled={action.busy} className="grid min-w-0 gap-3">
        {row.matches.map((x) => (
          <div key={x.id} className="flex items-center gap-2 border-b pb-2">
            <div className="min-w-0 flex-1 break-words">
              {labels[x.kind]} · {day(x.date)} · {x.title} · {x.subtitle}
              <p className="text-muted-foreground">
                {x.matchedBy} · {stamp(x.matchedAt)}
              </p>
            </div>
            {rp(x.amount)}
            {edit && (
              <Button variant="outline" size="sm" onClick={() => save(() => valueOfResult(bankMutationUnmatch(x.id)))}>
                Lepas
              </Button>
            )}
          </div>
        ))}
        {ignored && (
          <p>
            Diabaikan oleh {row.ignoredBy} · {stamp(row.ignoredAt)}
          </p>
        )}
        {!row.matches.length && edit && (
          <Button
            size="sm"
            variant="outline"
            className="justify-self-end"
            onClick={() => save(() => valueOfResult(bankMutationIgnore([row.id], !ignored)))}
          >
            {ignored ? 'Batalkan abaikan' : 'Abaikan'}
          </Button>
        )}
        {!ignored && <Candidates row={row} edit={edit} save={save} />}
      </fieldset>
    </Popup>
  );
}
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
  const filter = (x: { title: string; subtitle: string; amount: number }) =>
    `${x.title} ${x.subtitle} ${x.amount}`.toLowerCase().includes(search.trim().toLowerCase());
  return (
    <>
      <Input placeholder="Cari transaksi atau nominal" value={search} onChange={(e) => setSearch(e.target.value)} />
      {!!pending.length && (
        <div className="space-y-1 rounded-lg bg-muted p-2">
          <strong>Expense belum masuk ledger</strong>
          {pending.filter(filter).map((x) => (
            <p key={x.refId}>
              {day(x.date)} · {x.requestNo} · {x.title} · {x.stage} · {rp(x.amount)}
            </p>
          ))}
        </div>
      )}
      {[
        { title: 'Nominal sesuai', items: same },
        { title: 'Nominal berbeda', items: other },
      ].map(({ title, items }) => (
        <div key={title} className="min-w-0 space-y-2">
          <strong>{title}</strong>
          <Grid
            key={search}
            rows={items.filter(filter)}
            rowKey={(x) => x.kind + x.refId}
            headers={['Transaksi', 'Tanggal', 'Nominal', 'Sisa setelah cocok', 'Aksi']}
            cells={(x) => [
              <div className="whitespace-normal break-words sm:w-44">
                {labels[x.kind]} · {x.title}
                <p className="text-muted-foreground">{x.subtitle}</p>
              </div>,
              day(x.date),
              rp(x.amount),
              rp(matchTotal(row.amount, [...row.matches, x]).difference),
              edit && (
                <Button size="sm" onClick={() => save(() => valueOfResult(bankMutationMatch(row.id, x.kind, x.refId)))}>
                  Cocokkan
                </Button>
              ),
            ]}
          />
        </div>
      ))}
    </>
  );
}
