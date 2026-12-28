# Kas Kecil, Import Mutasi Bank, dan Rekonsiliasi

Status: aturan dan kontrak server diputuskan 2026-12-26. Pengguna menyetujui implementasi langsung mengikuti app Finance tanpa Figma. Migrasi lokal: `20261226043018_finance_desk_cash_bank_reconciliation.sql`.

Permintaan: tiga fitur yang sudah ada di app Finance (grup Cash & Bank) dibuat juga di Konveksi, di grup sidebar Keuangan sesudah Expense.

| Modul | Label | Isi |
|---|---|---|
| `kas-kecil` | Kas Kecil | Saldo dompet, tutup bulan, top up bertahap |
| `mutasi-bank` | Import Mutasi Bank | Impor CSV BCA/BRI dan daftar mutasi |
| `rekonsiliasi` | Rekonsiliasi | Mencocokkan mutasi bank dengan transaksi |

## Akses

- Hanya peran dasar `owner` dan `finance`. Peran lain selalu ditolak di server, apa pun aturan modulnya.
- Finance mengikuti Atur Akses: `none` ditolak, `view` hanya membaca. Owner selalu penuh.
- Satu penjaga dipakai semua RPC: `public.finance_desk_require(p_module text, p_write boolean) returns uuid`. Ia memeriksa sesi, peran dasar, lalu `dashboard_access_require`, dan mengembalikan id pelaku. Penolakan memakai `DASHBOARD_ACCESS_DENIED` (42501), sama seperti modul lain.
- `dashboard_access_levels()` ditambah tiga modul. Ambil definisi terakhir dari database, jangan dari berkas migrasi lama.
- Semua tabel baru: RLS aktif, tanpa kebijakan dan tanpa hak untuk `anon`/`authenticated`/`service_role`. Baca dan tulis hanya lewat RPC `SECURITY DEFINER`.

## Kas Kecil

Dompet adalah sumber dana yang diisi dulu baru dipakai. Pemakaiannya sudah tercatat di Expense lewat `flow_transaction`.

| id | name | flow |
|---|---|---|
| `deposit-cash` | Deposit Cash | `DEPOSIT CASH` |
| `saldo-shopee` | ShopeePay | `SALDO SHOPEE` |
| `saldo-lalamove` | Lalamove | `SALDO LALAMOVE` |

### Hitungan per bulan

- Terpakai = jumlah `expense_entries.total_payment` dengan flow dompet itu, menurut bulan `entry_date`.
- Top up = jumlah top up berstatus `PAID`, `RECEIVED`, atau `VALIDATED`, menurut `period`.
- Saldo awal = saldo akhir yang dicatat pada bulan sebelumnya. Bila bulan sebelumnya belum ditutup, saldo awal **tidak diketahui** (`null`, tampil `—`), bukan 0.
- Saldo menurut data = saldo awal + top up − terpakai; `null` bila saldo awal tidak diketahui.
- Selisih = saldo dicatat − saldo menurut data; `null` bila salah satunya tidak ada.
- Saldo di kartu dompet = saldo dicatat bulan terbaru bila ada, selain itu saldo menurut data, selain itu `—`.
- Top up bukan pengeluaran. Jangan pernah masuk `expense_entries` atau Profit & Loss.

### Tutup bulan

Finance atau Owner mencatat saldo akhir hasil hitung nyata beserta buktinya. Bukti wajib saat pertama kali; saat mengubah, bukti kosong berarti memakai yang lama. Bulan depan tidak bisa ditutup.

### Top up

`SUBMITTED` → `APPROVED` → `PAID` → `RECEIVED` → `VALIDATED`, atau `REJECTED`.

| Status | Kolom papan | Langkah berikutnya | Yang boleh | Bukti |
|---|---|---|---|---|
| `SUBMITTED` | Review Approval | `APPROVED` | Owner | — |
| `APPROVED` | Awaiting Payment | `PAID` | Owner | bukti transfer, wajib |
| `PAID` | Receive Confirmation | `RECEIVED` | pengaju atau Finance | bukti saldo masuk, wajib |
| `RECEIVED` | Data Verification | `VALIDATED` | Finance | — |
| `VALIDATED` | Selesai | — | — | — |

- Pengajuan wajib menunjuk satu saldo akhir bulan dari dompet yang sama, dengan bulan ≤ bulan top up. Bukti saldonya dipakai sebagai dasar persetujuan, tidak diunggah ulang.
- Maju satu langkah per aksi. `expectedStatus` dan `expectedRevision` wajib cocok, jadi klik ganda atau tab lama ditolak `STALE_STATE`.
- Menolak wajib beralasan. `SUBMITTED`/`APPROVED`: Owner. `PAID`: Owner, pengaju, atau Finance (uang ternyata tidak masuk). `RECEIVED`: Finance.
- Bulan yang sudah dikunci Owner (`bulan_status`) menahan hal yang mengubah angka bulan itu saja: tutup/ubah saldo, langkah ke `PAID`, dan penolakan sesudah `PAID`. Pakai kode galat penguncian yang sudah ada.
- Nomor: `KK-YYYY-NNNN`, dibuat server di bawah advisory lock, seperti `expense_approvals.request_no`.

## Import Mutasi Bank

- Berkas CSV BCA atau BRI dibaca di browser, ditampilkan ringkasannya, baru disimpan setelah pengguna menekan Impor.
- Identitas satu mutasi: bank, nomor rekening, tanggal, keterangan, nominal, arah, **dan urutan ke-n** untuk baris yang sama persis di berkas itu. Impor ulang tidak menggandakan; dua transfer kembar di hari yang sama tetap dua mutasi.
- Nomor rekening wajib terisi sebelum Impor, karena ikut menentukan mutasi mana yang kembar.
- Impor pertama menentukan Tanggal Import dan PIC Import; dicap server, tidak pernah ditimpa.
- Baris `PEND` (belum dibukukan bank) disimpan bertanggal hari impor (Asia/Jakarta) dengan `pending = true`. Penanda aslinya tetap di `raw`.
  - Saat versi yang sudah dibukukan datang (bank, rekening, keterangan, nominal, arah sama; tanggal berselisih ≤ 7 hari), baris `PEND` itu **diperbarui** menjadi tanggal bukunya. Id dan pasangan rekonsiliasinya tetap. Tidak ada baris baru.
  - `PEND` yang sudah punya kembaran (pending atau sudah dibukukan, ≤ 7 hari) dihitung duplikat.
- Semua kolom asal disimpan di `raw`.

## Rekonsiliasi

- Uang keluar (`DEBIT`) dicocokkan dengan Expense atau top up yang sudah dibayar. Uang masuk (`CREDIT`) dicocokkan dengan pembayaran invoice.
- Expense dari dompet kas kecil tidak ditawarkan: uangnya tidak keluar dari bank. Yang ditawarkan adalah top up-nya.
- Satu transaksi paling banyak punya satu mutasi. Satu mutasi boleh punya beberapa transaksi.
- Nominal boleh berbeda (biaya admin sering menjadi baris sendiri), tetapi selisihnya selalu ditampilkan. Tidak ada yang dicocokkan otomatis.
- Mutasi yang tidak punya transaksi di Konveksi (biaya admin, bunga, pajak, transaksi usaha lain di rekening yang sama) bisa ditandai Abaikan dan dibatalkan. Mutasi yang sudah dicocokkan tidak bisa diabaikan.
- Status: `RECONCILED` bila punya pasangan, `IGNORED` bila ditandai, selain itu `UNMATCHED`.
- Transaksi yang sudah direkonsiliasi tidak bisa dihapus atau diubah nominalnya; top up-nya tidak bisa ditolak. Galat `RECONCILED_LOCKED`. Lepas pasangannya dulu.
- Rekonsiliasi tidak menulis apa pun ke Expense, invoice, atau top up, dan tidak ditahan kunci bulan.

## Tabel

```text
cash_accounts          id text pk, name, flow unique, sort int, active bool
cash_month_balances    id uuid pk, account_id, period 'YYYY-MM', ending_balance bigint >= 0, proof jsonb, note,
                       revision int, recorded_by uuid, recorded_by_name, recorded_at; unique(account_id, period)
cash_topups            id uuid pk, request_no unique, action_key uuid unique, account_id, period, amount bigint > 0, note,
                       status, revision int, balance_id -> cash_month_balances,
                       submitted_by/_name/_at, reviewed_by/_name/_at, paid_by/_name/_at, payment_proof jsonb,
                       received_by/_name/_at, receipt_proof jsonb, validated_by/_name/_at,
                       rejected_by/_name/_at, rejection_reason
cash_topup_comments    id uuid pk, topup_id cascade, body 1..2000, author uuid, author_name, created_at
bank_mutation_imports  id uuid pk, bank, account_no, file_name, total, inserted, duplicate, settled, imported_by/_name/_at
bank_mutations         id uuid pk, import_id, fingerprint unique, bank 'BCA'|'BRI', account_no '', date, pending bool,
                       description, branch, amount numeric(16,2) > 0, direction 'DEBIT'|'CREDIT', balance numeric(16,2),
                       raw jsonb, source_file, imported_by/_name/_at, ignored_by/_name/_at
bank_mutation_matches  id uuid pk, mutation_id restrict, expense_id bigint unique, topup_id uuid unique,
                       invoice_payment_id uuid unique, tepat satu terisi, matched_by/_name/_at
```

Bukti (`proof`) berbentuk `{ "name", "dataUrl" }` dan diperiksa `expense_check_attachment`, sama seperti Expense. Daftar tidak pernah mengirim `dataUrl`.

Activity Log memakai `control_capture` pada `cash_month_balances`, `cash_topups`, `bank_mutation_imports`, dan `bank_mutation_matches`. Tidak pada `bank_mutations`: satu impor akan menulis ribuan baris.

## Kontrak RPC

Kunci JSON persis seperti di bawah. Kunci masukan yang tidak dikenal ditolak `INVALID_INPUT: <kunci>`. Nominal berupa angka JSON. Tanggal `YYYY-MM-DD`, waktu ISO.

```text
cash_overview() -> {
  accounts: [{ id, name, flow }],
  balances: [{ id, accountId, period, endingBalance, note, hasProof, revision, recordedBy, recordedAt }],
  topups:   [{ id, requestNo, accountId, period, amount, note, status, revision, balanceId,
               submittedById, submittedBy, submittedAt, reviewedBy, reviewedAt, paidBy, paidAt, hasPaymentProof,
               receivedBy, receivedAt, hasReceiptProof, validatedBy, validatedAt,
               rejectedBy, rejectedAt, rejectionReason, commentCount }],
  spend:    [{ accountId, period, total, count }]
}
cash_movements(p_account text, p_period text) -> [{ id, date, item, goods, vendor, note, amount }]
cash_month_close({ accountId, period, endingBalance, note, proof|null, expectedRevision|null }) -> satu balances
cash_topup_submit({ actionKey, accountId, period, amount, note, balanceId }) -> satu topups
cash_topup_step({ id, expectedStatus, expectedRevision, action: 'advance'|'reject', reason|null, proof|null }) -> satu topups
cash_file(p_kind 'balance'|'payment'|'receipt', p_id uuid) -> dataUrl text | null
cash_topup_comments(p_topup uuid) -> [{ id, body, author, createdAt }]              terlama dulu
cash_topup_comment_add(p_topup uuid, p_body text) -> satu komentar

bank_mutation_import({ bank, accountNo, fileName, rows: [{ date|null, pending, description, branch|null, amount,
                       direction, balance|null, raw }] }) -> { total, inserted, duplicate, settled }     maks. 5000 baris
bank_mutation_list({ from|null, to|null }) -> { items: [Mutasi], truncated }          terbaru dulu, maks. 5000
  Mutasi = { id, bank, accountNo, date, pending, description, branch, amount, direction, balance, sourceFile,
             importedBy, importedAt, status, ignoredBy, ignoredAt,
             matches: [{ id, kind, refId, date, title, subtitle, amount, matchedBy, matchedAt }] }
bank_reconcile_candidates() -> {
  items:   [{ kind: 'EXPENSE'|'TOPUP'|'INVOICE_PAYMENT', refId text, direction, date, title, subtitle, amount }],
  pending: [{ refId, requestNo, stage, date, title, subtitle, amount }]
}
bank_mutation_match(p_mutation uuid, p_kind text, p_ref text) -> Mutasi
bank_mutation_unmatch(p_match uuid) -> Mutasi
bank_mutation_ignore(p_ids uuid[], p_ignored boolean) -> jumlah int
```

- `items` hanya yang belum punya pasangan, terbaru dulu. `EXPENSE`: `title` = Nama Barang (atau Item), `subtitle` = Vendor/Karyawan · Flow. `TOPUP`: `title` = nama dompet, `subtitle` = nomor · bulan, tanggal = tanggal dibayar. `INVOICE_PAYMENT`: `title` = kode invoice, `subtitle` = client.
- `pending` adalah pengajuan Expense yang belum masuk ledger (`REVIEW`, `PAYMENT`, `RECEIVE`, `FINANCE`). Hanya keterangan, tidak bisa dicocokkan.
- Hak: impor = tulis `mutasi-bank`; daftar = baca `mutasi-bank` atau `rekonsiliasi`; kandidat = baca `rekonsiliasi`; cocokkan, lepas, abaikan = tulis `rekonsiliasi`; semua `cash_*` = `kas-kecil`.
- Galat: `INVALID_INPUT: <bidang>`, `NOT_FOUND`, `STALE_STATE`, `FORBIDDEN: <langkah>`, `PROOF_REQUIRED`, `REASON_REQUIRED`, `ALREADY_MATCHED`, `DIRECTION_MISMATCH`, `NOT_RECONCILABLE`, `MUTATION_IGNORED`, `MUTATION_MATCHED`, `RECONCILED_LOCKED`.

## Pembacaan CSV

Acuan: parser app Finance, dengan tiga perbaikan yang wajib punya tes.

1. `"1,500,000.00"` dan `"1.500.000,00"` harus terbaca 1.500.000. Di parser acuan keduanya menjadi 150.000.000.
2. Dua baris kembar dalam satu berkas harus menjadi dua mutasi.
3. Tanggal tanpa tahun (`31/12`) memakai tahun dari baris Periode; tanpa Periode, tahun berjalan, dan mundur setahun bila jatuhnya di masa depan.

Baris yang tidak terbaca dilaporkan beserta nomornya, tidak pernah hilang diam-diam. Baris ringkasan (Saldo Awal, Kredit, Debet, Saldo Akhir) memang dilewati.

Koma tanpa tanda kutip bisa menggeser nominal dan arah, jadi letak kolom harus terbukti. Baris ini dilewati dengan alasan, tidak ditebak:

- Jumlah selnya tidak sama dengan kepala. Sel kosong berlebih hanya diterima bila semua baris data memilikinya.
- BRI: saldo awal + kredit − debet tidak sama dengan saldo akhir, sampai sen.
- Tanggalnya baru masuk akal bila hari dan bulan ditukar, dilihat dari Periode, tanggal efektif, atau baris di atas dan bawahnya.
- Tanggal tanpa tahun, sedangkan baris Periode ada tetapi tidak terbaca.

Seluruh berkas ditolak bila memakai mata uang selain rupiah, atau berisi lebih dari satu bank, lebih dari satu rekening, atau tabel yang tidak dikenali.

Nomor rekening yang tersamar, bernotasi ilmiah, berdesimal, atau rekening BRI yang kurang dari 15 angka dikosongkan supaya diisi pengguna. Keterangan kosong menjadi `Tanpa keterangan`.

Yang tidak bisa dibuktikan dari isinya: berkas tanpa Periode yang semua tanggalnya bulan/hari dan tidak ada yang lebih dari 12.
