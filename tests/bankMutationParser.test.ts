import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMutationCsv } from '../src/lib/bankMutationParser.ts';

// Semua isi di berkas ini buatan. Rekening, nama, dan nominalnya tidak ada yang nyata.
const today = '2026-12-26';
const read = (lines: string[], options = {}) => parseMutationCsv(lines.join('\n'), { today, ...options });
const table = (header: string, ...rows: string[]) => read([header, ...rows]);
const bca = (periode: string | null, ...rows: string[]) => read([
  "No. Rekening,=,'0000000001", 'Nama,=,TOKO CONTOH', ...(periode ? [`Periode,=,${periode}`] : []), 'Mata Uang,=,IDR', '',
  'Tanggal,Keterangan,Cabang,Jumlah,,Saldo', ...rows,
]);
const dates = (file: ReturnType<typeof read>) => file.rows.map(row => row.date);

test('ekspor BCA: kepala, PEND, ringkasan, dan semua kolom asal', () => {
  const file = bca('01/12/2026 - 26/12/2026',
    "'01/12/2026,TRSF   CONTOH SATU,'0000,1500000.00,DB,8500000.00",
    "'02/12/2026,SETORAN CONTOH,'0998,250000.50,CR,8750000.50",
    "'PEND,BIAYA CONTOH,'0000,6500.00,DB,8744000.50",
    'Saldo Awal,=,10000000.00', 'Kredit,=,250000.50', 'Debet,=,1506500.00', 'Saldo Akhir,=,8744000.50');
  assert.equal(file.bank, 'BCA');
  assert.equal(file.accountNo, '0000000001');
  assert.deepEqual(file.skipped, []);
  assert.deepEqual(file.rows, [
    { date: '2026-12-01', pending: false, description: 'TRSF CONTOH SATU', branch: '0000', amount: 1500000, direction: 'DEBIT', balance: 8500000,
      raw: { Tanggal: '01/12/2026', Keterangan: 'TRSF   CONTOH SATU', Cabang: '0000', Jumlah: '1500000.00', 'Kolom 5': 'DB', Saldo: '8500000.00' } },
    { date: '2026-12-02', pending: false, description: 'SETORAN CONTOH', branch: '0998', amount: 250000.5, direction: 'CREDIT', balance: 8750000.5,
      raw: { Tanggal: '02/12/2026', Keterangan: 'SETORAN CONTOH', Cabang: '0998', Jumlah: '250000.50', 'Kolom 5': 'CR', Saldo: '8750000.50' } },
    { date: null, pending: true, description: 'BIAYA CONTOH', branch: '0000', amount: 6500, direction: 'DEBIT', balance: 8744000.5,
      raw: { Tanggal: 'PEND', Keterangan: 'BIAYA CONTOH', Cabang: '0000', Jumlah: '6500.00', 'Kolom 5': 'DB', Saldo: '8744000.50' } },
  ]);
});

// Parser acuan membaca '1,500,000.00' dan '1.500.000,00' sebagai 150.000.000.
for (const [text, amount] of [
  ['1500000.00', 1500000], ['1,500,000.00', 1500000], ['1.500.000,00', 1500000], ['1.500.000', 1500000], ['1,500,000', 1500000],
  ['1500000', 1500000], ['1500000,50', 1500000.5], ['1500000.5', 1500000.5], ['1.500', 1500], ['1,500', 1500], ['950', 950], ['12.345.678,90', 12345678.9],
  ['Rp1.500.000', 1500000], ['Rp 1.500.000,00', 1500000], ['Rp. 1,500,000.00', 1500000], ['IDR 1500000', 1500000], ['Rp1.500.000,-', 1500000],
] as const) {
  test(`nominal ${text} terbaca ${amount}`, () => {
    const umum = table('Tanggal,Keterangan,Debet,Kredit,Saldo', `01/12/2026,CONTOH,"${text}",,"${text}"`);
    assert.deepEqual(umum.rows.map(row => [row.amount, row.balance]), [[amount, amount]]);
    assert.deepEqual(bca(null, `'01/12/2026,CONTOH,'0000,"${text}",CR,"${text}"`).rows.map(row => [row.amount, row.balance]), [[amount, amount]]);
  });
}

test('nominal yang meragukan dilaporkan, tidak ditebak', () => {
  for (const text of ['1500.000', '1,50,000.00', '1.500,000', '1.500.00', '1,500.000,00', '1.5E+06', '000', '-1500000', '1500000-', '(1.500.000)', '1500000 USD', 'abc']) {
    const file = table('Tanggal,Keterangan,Debet,Kredit,Saldo', `01/12/2026,CONTOH,"${text}",0,0`);
    assert.deepEqual([file.rows, file.skipped], [[], [{ line: 2, reason: `Nominal tidak terbaca: ${text}` }]], text);
  }
  const file = table('Tanggal,Keterangan,Debet,Kredit,Saldo', '01/12/2026,KEDUANYA,5000,7000,0', '01/12/2026,KOSONG,0.00,-,0');
  assert.deepEqual(file.skipped, [{ line: 2, reason: 'Debet dan Kredit sama-sama terisi' }, { line: 3, reason: 'Nominal kosong' }]);
  // Ribuan tanpa tanda kutip memecah kolom: 1,500,000 tidak boleh terbaca 1, dan 500,000 tidak boleh terbaca 500.
  assert.deepEqual(table('Tanggal,Keterangan,Debet,Kredit,Saldo', '01/12/2026,PECAH,1,500,000,0,9000', '01/12/2026,PECAH,,500,000', '01/12/2026,PECAH,500,000'), {
    bank: null, accountNo: '', rows: [], skipped: [
      { line: 2, reason: 'Jumlah kolom tidak sesuai' }, { line: 3, reason: 'Saldo tidak terbaca: 000' }, { line: 4, reason: 'Nominal tidak terbaca: 000' },
    ],
  });
});

test('saldo nol tetap nol, saldo kosong tetap kosong, dan saldo boleh minus', () => {
  const file = table('Tanggal,Keterangan,Debet,Kredit,Saldo', ...['0.00', '.00', '', '-', '-1.500,00', '"1,500.00 DB"', '"1,500.00 CR"']
    .map(saldo => `01/12/2026,CONTOH,1000,0,${saldo.includes(',') && !saldo.startsWith('"') ? `"${saldo}"` : saldo}`));
  assert.deepEqual(file.rows.map(row => row.balance), [0, 0, null, null, -1500, -1500, 1500]);
});

test('dua baris kembar tetap dua mutasi', () => {
  const row = "'01/12/2026,TRSF CONTOH KEMBAR,'0000,50000.00,DB,100000.00";
  const file = bca(null, row, row);
  assert.equal(file.rows.length, 2);
  assert.deepEqual(file.rows[0], file.rows[1]);
});

test('tanggal lengkap: garis miring, strip, tahun dua angka, dan jam', () => {
  const file = table('Tanggal,Keterangan,Debit,Kredit,Saldo', ...['05/12/2026', '5/12/26', '05-12-2026', '05/12/2026 10:15:33', '2026-12-05', '05/12 10.15']
    .map(day => `${day},CONTOH,1000,0,0`));
  assert.deepEqual(dates(file), Array(6).fill('2026-12-05'));
});

test('tanggal mustahil atau rusak masuk skipped dengan nomor baris berkas asli', () => {
  const file = bca('01/02/2026 - 28/02/2026', "'31/02/2026,CONTOH,'0000,1000.00,DB,0.00", '', "'10/13/2026,CONTOH,'0000,1000.00,DB,0.00",
    "'28/02/2026,CONTOH,'0000,1000.00,DB,0.00", "',PERIODE SEWA CONTOH,'0000,1000.00,DB,0.00", "'29/02,CONTOH,'0000,1000.00,DB,0.00",
    "'28/02/0026,CONTOH,'0000,1000.00,DB,0.00");
  assert.deepEqual(dates(file), ['2026-02-28']);
  assert.deepEqual(file.skipped, [
    { line: 7, reason: 'Tanggal tidak terbaca: 31/02/2026' }, { line: 9, reason: 'Tanggal tidak terbaca: 10/13/2026' },
    { line: 11, reason: 'Tanggal tidak terbaca: kosong' }, { line: 12, reason: 'Tanggal tidak terbaca: 29/02' },
    { line: 13, reason: 'Tanggal tidak terbaca: 28/02/0026' },
  ]);
});

test('tanggal tanpa tahun mengikuti Periode, termasuk yang melewati pergantian tahun', () => {
  const row = (day: string) => `'${day},CONTOH,'0000,1000.00,DB,0.00`;
  assert.deepEqual(dates(bca('01/12/2025 - 31/12/2025', row('31/12'))), ['2025-12-31']);
  assert.deepEqual(dates(bca('15/12/2025 - 14/01/2026', row('31/12'), row('02/01'))), ['2025-12-31', '2026-01-02']);
  assert.deepEqual(dates(bca('15/12/25 s/d 14/01/26', row('31/12'), row('02/01'))), ['2025-12-31', '2026-01-02']);
  assert.deepEqual(dates(bca('Desember 2025', row('31/12'))), ['2025-12-31']);
  // Periode lebih dari setahun memberi dua kemungkinan tahun.
  assert.deepEqual(bca('01/11/2025 - 31/12/2026', row('05/12')).skipped, [{ line: 7, reason: 'Tanggal tidak terbaca: 05/12' }]);
});

test('tanpa Periode memakai tahun berjalan dan mundur setahun bila jatuh di masa depan', () => {
  const rows = ['26/12', '27/12', '01/01'].map(day => `${day},CONTOH,1000,0,0`);
  assert.deepEqual(dates(read(['Tanggal,Keterangan,Debet,Kredit,Saldo', ...rows])), ['2026-12-26', '2025-12-27', '2026-01-01']);
  assert.deepEqual(dates(read(['Tanggal,Keterangan,Debet,Kredit,Saldo', ...rows], { today: '2027-01-05' })), ['2026-12-26', '2026-12-27', '2027-01-01']);
});

test('nominal dan DB/CR dalam satu sel', () => {
  const file = table('Tanggal Transaksi,Keterangan,Cabang,Jumlah,Saldo',
    '01/12/2026,CONTOH KELUAR,0000,"1,500,000.00 DB","8,500,000.00"', '02/12/2026,CONTOH MASUK,0000,"250,000.00CR","8,750,000.00"');
  assert.deepEqual(file.skipped, []);
  assert.deepEqual(file.rows.map(row => [row.amount, row.direction, row.balance]), [[1500000, 'DEBIT', 8500000], [250000, 'CREDIT', 8750000]]);
});

test('titik koma, BOM, CRLF, tanda kutip, dan tanda petik', () => {
  const file = parseMutationCsv('\uFEFF' + [
    '"No. Rekening";"\'0000000002"', '"Tgl. Transaksi";"Uraian Transaksi";"Teller";"Debet (Rp)";"Kredit (Rp)";"Saldo (Rp)"',
    '"\'01/12/2026";"BAYAR ""CONTOH""; LUNAS";"00001";"1.500.000,00";"0,00";"8.500.000,00"',
    '\'02/12/2026;PIPA 5" CONTOH;00001;0,00;"2.000.000,00";10.500.000,00', '',
  ].join('\r\n'), { today });
  assert.equal(file.accountNo, '0000000002');
  assert.deepEqual(file.skipped, []);
  assert.deepEqual(file.rows.map(row => [row.date, row.description, row.amount, row.direction, row.balance, row.raw.Teller]), [
    ['2026-12-01', 'BAYAR "CONTOH"; LUNAS', 1500000, 'DEBIT', 8500000, '00001'],
    ['2026-12-02', 'PIPA 5" CONTOH', 2000000, 'CREDIT', 10500000, '00001'],
  ]);
});

test('BRI atau umum memakai kolom Debit/Debet dan Kredit; bank ditanyakan bila tidak yakin', () => {
  const rows = ['No,Tanggal,Keterangan,Debit,Kredit,Saldo', '1,01/12/2026,TARIK CONTOH,500.000,0,9.500.000', '2,02/12/2026,SETOR DARI BCA,0,3.000.000,12.500.000'];
  const file = read(rows);
  assert.equal(file.bank, null, 'nama bank di keterangan adalah lawan transaksi, bukan pemilik berkas');
  assert.equal(file.accountNo, '');
  assert.deepEqual(file.rows.map(row => [row.amount, row.direction, row.branch]), [[500000, 'DEBIT', null], [3000000, 'CREDIT', null]]);
  assert.equal(read(rows, { bank: 'BRI' }).bank, 'BRI');
  assert.equal(read(['Mutasi Rekening Bank BRI', ...rows]).bank, 'BRI');
  assert.equal(read(['No. Rekening BCA : 0000000004', ...rows]).bank, 'BCA');
  assert.equal(read(['Nama,BRI JAYA CONTOH', ...rows]).bank, null);
  assert.equal(read(['Laporan BCA dan BRI', ...rows]).bank, null);
});

test('baris ringkasan dilewati, tetapi mutasi berketerangan mirip tetap masuk', () => {
  const file = table('Tanggal,Keterangan,Debet,Kredit,Saldo', '01/12/2026,SALDO AWAL,0,10.000.000,10.000.000', ',Saldo Awal,0,0,10.000.000',
    '02/12/2026,SALDO AWAL KONVEKSI CONTOH,0,75000,0', '03/12/2026,KREDIT,0,80000,0', 'Total Debet,,0,,', ',TOTAL,0,155.000,', 'Mutasi Kredit : 155.000', 'Saldo Akhir,=,10.155.000');
  assert.deepEqual(file.rows.map(row => row.amount), [75000, 80000]);
  assert.deepEqual(file.skipped, []);
});

test('kutip yang tidak ditutup tidak menelan baris berikutnya', () => {
  const file = bca(null, '\'01/12/2026,"CONTOH RUSAK,\'0000,1000.00,DB,0.00', "'02/12/2026,CONTOH DUA,'0000,2000.00,DB,0.00",
    '\'03/12/2026,"CONTOH, TIGA",\'0000,3000.00,DB,0.00', '\'04/12/2026,"CONTOH\nEMPAT",\'0000,4000.00,DB,0.00', '\'05/12/2026,"RUSAK LAGI,\'0000,5000.00,DB,0.00');
  assert.deepEqual(file.rows.map(row => [row.description, row.amount]), [['CONTOH DUA', 2000], ['CONTOH, TIGA', 3000], ['CONTOH EMPAT', 4000]]);
  assert.deepEqual(file.skipped, [{ line: 6, reason: 'Tanda kutip tidak ditutup' }, { line: 11, reason: 'Tanda kutip tidak ditutup' }]);
  // Dua baris rusak berurutan saling menutup kutip; keduanya tetap harus dilaporkan.
  const pair = bca(null, '\'01/12/2026,"RUSAK SATU,\'0000,1000.00,DB,0.00', '\'02/12/2026,"RUSAK DUA,\'0000,2000.00,DB,0.00', "'03/12/2026,CONTOH,'0000,3000.00,DB,0.00");
  assert.deepEqual([pair.rows.map(row => row.amount), pair.skipped.map(row => row.line)], [[3000], [6, 7]]);
  assert.deepEqual(bca(null, "'01/12/2026,UJI,'0000,rusak,DB,0.00", '\'02/12/2026,"RUSAK,\'0000,1000.00,DB,0.00').skipped.map(row => row.line), [6, 7]);
});

test('kolom DB/CR bernama, dan kolom Jenis yang bukan DB/CR tidak menutupi kolom tanpa nama', () => {
  assert.deepEqual(table('Tanggal,Keterangan,Nominal,D/K,Saldo Akhir', '01/12/2026,CONTOH,1000,D,5000', '01/12/2026,CONTOH,2000,k,7000').rows
    .map(row => [row.amount, row.direction, row.balance]), [[1000, 'DEBIT', 5000], [2000, 'CREDIT', 7000]]);
  assert.deepEqual(table('Tanggal,Jenis,Keterangan,Jumlah,,Saldo', '01/12/2026,Transfer,CONTOH,1000,DB,5000').rows.map(row => row.direction), ['DEBIT']);
});

test('nomor rekening per baris dibaca, tetapi notasi ilmiah dari Excel tidak dipakai', () => {
  const header = 'NOREK;TGL_TRAN;DESK_TRAN;MUTASI_DEBET;MUTASI_KREDIT;SALDO_AKHIR_MUTASI';
  const rekening = (nomor: string) => table(header, `${nomor};01/12/2026;CONTOH;1000,00;0,00;5000,00`).accountNo;
  assert.equal(rekening('000000000000003'), '000000000000003');
  assert.equal(rekening('0000-00-000003-30-0'), '000000000003300');
  assert.equal(rekening('1,23E+12'), '');
});

test('nilai di luar kapasitas angka bank tidak dibulatkan atau dikirim sebagai Infinity', () => {
  const file = table('Tanggal,Keterangan,Debet,Kredit,Saldo',
    '01/12/2026,CONTOH,100000000000000,0,0', `02/12/2026,CONTOH,100,0,${'9'.repeat(400)}`);
  assert.deepEqual(file.rows, []);
  assert.deepEqual(file.skipped.map(row => row.line), [2, 3]);
});

test('arah yang tidak jelas dilaporkan', () => {
  const file = bca(null, "'01/12/2026,CONTOH,'0000,1000.00,,0.00", "'01/12/2026,CONTOH,'0000,1000.00,XX,0.00", '\'01/12/2026,CONTOH,\'0000,1000.00 DB,CR,0.00');
  assert.deepEqual(file.skipped.map(row => row.reason), Array(3).fill('Arah DB/CR tidak jelas'));
});

test('berkas yang tidak bisa diimpor memberi pesan singkat', () => {
  const header = 'Tanggal,Keterangan,Debet,Kredit,Saldo', row = '01/12/2026,CONTOH,1000,0,0';
  for (const text of ['', ' \r\n ', '\uFEFF']) assert.throws(() => parseMutationCsv(text), { message: 'Berkas kosong.' });
  for (const text of ['PK\u0003\u0004 bukan csv', 'Kode,Produk,Qty\nA,CONTOH,2', 'Tanggal,Nominal\n01/12/2026,1000']) {
    assert.throws(() => parseMutationCsv(text), { message: 'Berkas ini bukan CSV mutasi bank.' });
  }
  assert.throws(() => read([header, 'Saldo Awal,=,0']), { message: 'Tidak ada mutasi di berkas ini.' });
  assert.equal(read([header, ...Array(5000).fill(row)]).rows.length, 5000);
  assert.throws(() => read([header, ...Array(5001).fill(row)]), { message: 'Maksimal 5.000 mutasi sekali impor. Pilih periode yang lebih pendek.' });
  assert.throws(() => read(['No. Rekening,0000000001', header, row, 'No. Rekening,0000000002', header, row]), { message: 'Berkas berisi lebih dari satu rekening.' });
});

function checkStatement(file: ReturnType<typeof read>, bank: 'BCA' | 'BRI', accountNo: string, opening: number, closing: number,
  expected: [string | null, 'CREDIT' | 'DEBIT', number][]) {
  assert.deepEqual(file.skipped, []);
  assert.equal(file.bank, bank);
  assert.equal(file.accountNo, accountNo);
  assert.deepEqual(file.rows.map(row => [row.date, row.direction, row.amount]), expected);
  let balance = opening;
  for (const row of file.rows) {
    balance += row.direction === 'CREDIT' ? row.amount : -row.amount;
    assert.equal(row.balance, balance);
  }
  assert.equal(balance, closing);
}

// https://github.com/kankburhan/go-bankset/blob/main/banks/bca/bca_test.go
test('KlikBCA Bisnis: sel berkutip, arah menyatu dengan jumlah dan hitungan mutasi di kaki tabel', () => {
  const file = read([
    '"Informasi Rekening - Mutasi Rekening"," "," "," "," ",', '',
    '"No. rekening : 0000000541"', '"Nama : USAHA FIKTIF"', '"Periode : 16/09/2025 - 17/09/2025"', '"Kode Mata Uang : Rp"',
    '"Tanggal Transaksi","Keterangan","Cabang","Jumlah","Saldo"',
    '"16/09/2025","PELUNASAN, CONTOH","0114","1,273,489.25 CR","7,145,879.25"',
    '"17/09/2025","BAYAR KAIN UJI","0225","512,680.00 DB","6,633,199.25"',
    '"Saldo Awal : 5,872,390.00"', '"Mutasi Debet : 512,680.00","1"', '"Mutasi Kredit : 1,273,489.25","1"', '"Saldo Akhir : 6,633,199.25"',
  ]);
  checkStatement(file, 'BCA', '0000000541', 5872390, 6633199.25, [['2025-09-16', 'CREDIT', 1273489.25], ['2025-09-17', 'DEBIT', 512680]]);
  assert.equal(file.rows[0].raw.Jumlah, '1,273,489.25 CR');
});

// https://github.com/kankburhan/go-bankset/blob/main/banks/bca/personal.go
test('KlikBCA Individu Inggris: Starting Balance sampai Ending Balance adalah ringkasan', () => {
  const file = read([
    "Account No.,=,'0000000542", 'Name,=,TOKO FIKTIF', 'Currency,=,IDR', '', 'Date,Description,Branch,Amount,,Balance',
    "'22/11/2026,TRSF CONTOH,'0451,418251.50,CR,2849435.75",
    'Starting Balance,=,2431184.25', 'Credit,=,418251.50', 'Debet,=,', 'Ending Balance,=,2849435.75',
  ]);
  checkStatement(file, 'BCA', '0000000542', 2431184.25, 2849435.75, [['2026-11-22', 'CREDIT', 418251.50]]);
  assert.equal(file.rows[0].raw['Kolom 5'], 'CR');
});

// https://github.com/studiomicro/montra/blob/main/src/lib/shared/statements/bca-csv.ts (KlikBCA / myBCA)
// https://github.com/AldyLoing/Rapikas/blob/main/tests/csv.test.ts
test('KlikBCA Individu Indonesia: koma tanpa kutip hanya menyambung keterangan', () => {
  const file = read([
    "No. Rekening,=,'0000000543", 'Nama,=,PABRIK FIKTIF', 'Mata Uang,=,IDR', '', 'Tanggal,Keterangan,Cabang,Jumlah,,Saldo',
    "'19/07/2026,SETOR CONTOH, LOT A, B,'0145,33291.50,CR,7526412.25",
    "'20/07/2026,BAYAR  KAIN,MERAH,'0410,981241.50,DB,6545170.75",
    'Saldo Awal,=,7493120.75', 'Kredit,=,33291.50', 'Debet,=,981241.50', 'Saldo Akhir,=,6545170.75',
  ]);
  checkStatement(file, 'BCA', '0000000543', 7493120.75, 6545170.75, [['2026-07-19', 'CREDIT', 33291.50], ['2026-07-20', 'DEBIT', 981241.50]]);
  assert.equal(file.rows[0].description, 'SETOR CONTOH, LOT A, B');
  assert.equal(file.rows[1].branch, '0410');
  assert.equal(file.rows[1].raw.Keterangan, 'BAYAR  KAIN,MERAH');
});

test('KlikBCA Individu: hanya pulihkan keterangan jika ujung baris tidak meragukan', () => {
  const file = table('Date,Description,Branch,Amount,,Balance',
    "'17/09/2026,LOT, HIJAU,'0810,9823.50,DB,91321.50",
    "'31/09/2026,LOT, A,'0810,9823.50,DB,91321.50",
    "'17/09/2026,LOT, B,xyz,9823.50,DB,91321.50",
    "'17/09/2026,LOT,'0810,9,823.50,DB,91321.50",
    "'17/09/2026,LOT,'0810,9823,50,DB,91321.50",
    "'17/09/2026,LOT, C,'0810,9823.50,DR,91321.50",
    "'17/09/2026,LOT, D,'0810,9823.50,DB,",
    "'17/09/2026,LOT, E,'0810,9823.50,DB,tidak-ada",
    "'17/09/2026,LOT, F,'0810,9823.50 DB,CR,91321.50");
  assert.deepEqual(file.rows.map(row => row.description), ['LOT, HIJAU']);
  assert.deepEqual(file.skipped.map(row => row.line), [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(file.skipped.every(row => row.reason));
  assert.equal(table('Date,Description,Branch,Amount,DB/CR,Balance', '17/09/2026,LOT, A,0810,9823.50,DB,91321.50').skipped.length, 1);
});

// https://www.k-net.co.id/assets/excel/BCA%20CSV.csv
test('KlikBCA Bisnis yang dibungkus Excel dalam satu sel per baris: PEND dan tanda kutip ganda', () => {
  const file = parseMutationCsv('\uFEFF' + [
    '"Informasi Rekening - Mutasi Rekening,"" "","" "","" "","" "","', '',
    'No. rekening : 0000000544', 'Nama : KIOS FIKTIF', 'Periode : 12/03/2026 - 13/03/2026', 'Kode Mata Uang : Rp',
    '"Tanggal Transaksi,""Keterangan"",""Cabang"",""Jumlah"",""Saldo"""',
    '"PEND,""LOT, HIJAU"",""0401"",""438,967.00 CR"",""8,703,677.00"""',
    '"PEND,""LABEL UJI"",""0072"",""26,228.00 DB"",""8,677,449.00"""',
    'Saldo Awal : 8,264,710.00', '"Mutasi Debet : 26,228.00,""1"""', '"Mutasi Kredit : 438,967.00,""1"""', 'Saldo Akhir : 8,677,449.00',
  ].join('\r\n'), { today });
  checkStatement(file, 'BCA', '0000000544', 8264710, 8677449, [[null, 'CREDIT', 438967], [null, 'DEBIT', 26228]]);
  assert.ok(file.rows.every(row => row.pending && row.raw['Tanggal Transaksi'] === 'PEND'));
  assert.equal(file.rows[0].description, 'LOT, HIJAU');
  assert.throws(() => read(['"Tanggal,""Keterangan"",""Debet"",""Kredit"""', '"PEND,""UJI"",""4179"",""0"""']), /bukan CSV/);
});

// https://github.com/CRYPTPIKS/Kasku/blob/main/tests/fixtures/mutasi.ts (19 kolom CSV e-Statement BRImo)
const briHeader = '"ID","NOREK","TGL_TRAN","TGL_EFEKTIF","JAM_TRAN","SEQ","DESK_TRAN","SALDO_AWAL_MUTASI","MUTASI_DEBET","MUTASI_KREDIT","SALDO_AKHIR_MUTASI","GLSIGN","TRUSER","KODE_TRAN","KODE_TRAN_TELLER","TRREMK","TLBDS1","TLBDS2","REMARK_CUSTOM"';

test('BRI: tanggal transaksi bukan tanggal efektif, nol .00 dan saldo akhir bukan saldo awal', () => {
  const file = table(briHeader,
    '"1","000000000000545","2026-07-21 18:23:54","2026-07-22 00:00:00","182354","2931","SETOR CONTOH","928371.25",".00","218641.50","1147012.75","Cr","98","5","3123","CATATAN A","","","Setor, kios fiktif"',
    '"2","000000000000545","2026-07-23 09:16:44","2026-07-23 00:00:00","091644","2932","BIAYA UJI","1147012.75","73108.25",".00","1073904.50","Db","98","6","3124","CATATAN B","","",""');
  checkStatement(file, 'BRI', '000000000000545', 928371.25, 1073904.50, [['2026-07-21', 'CREDIT', 218641.50], ['2026-07-23', 'DEBIT', 73108.25]]);
  assert.equal(file.rows[0].description, 'SETOR CONTOH');
  assert.equal(file.rows[0].raw.REMARK_CUSTOM, 'Setor, kios fiktif');
  assert.equal(file.rows[1].raw.SALDO_AWAL_MUTASI, '1147012.75');
  assert.equal(Object.keys(file.rows[0].raw).length, 19);
});

// https://github.com/ImamWahyudiz/Bank-statement-converter/blob/main/src/js/bri-parser.js
// Varian pemisah untuk uji kompatibilitas: https://github.com/ImamWahyudiz/Bank-statement-converter/blob/main/src/js/csv-utils.js
test('BRI: judul khas, jam satu digit dan REMARK_CUSTOM untuk keterangan kosong', () => {
  for (const sep of [';', '\t', '|']) {
    const text = [
      'NOREK;TGL_TRAN;TGL_EFEKTIF;JAM_TRAN;SEQ;KODE_TRAN;DESK_TRAN;SALDO_AWAL_MUTASI;MUTASI_DEBET;MUTASI_KREDIT;SALDO_AKHIR_MUTASI;REMARK_CUSTOM',
      '000000000000546;18-04-26 4:09;18-04-26;040900;31;07;;534.210,25;0,00;4.233,75;538.444,00;PESANAN UJI, A',
      '000000000000546;19/04/2026;20/04/2026;105920;32;04;ONGKIR UJI;538.444,00;15.215,00;0,00;523.229,00;',
    ].join('\r\n').replaceAll(';', sep);
    const file = parseMutationCsv('\uFEFF' + text, { today });
    checkStatement(file, 'BRI', '000000000000546', 534210.25, 523229, [['2026-04-18', 'CREDIT', 4233.75], ['2026-04-19', 'DEBIT', 15215]]);
    assert.deepEqual(file.rows.map(row => row.description), ['PESANAN UJI, A', 'ONGKIR UJI']);
  }
});

// Tanggal BRI: https://apps.odoo.com/apps/modules/18.0/lm_bank_statement_import_id (susunan kolom ilustratif)
test('BRI: DD-Mon-YYYY dengan nama bulan Indonesia dan Inggris, tetap periksa kalender', () => {
  const header = 'Tanggal;Tgl Valuta;Branch;Uraian;Debet;Kredit;Saldo';
  const file = read([
    'Bank BRI', 'No. Rekening : 000000000000547', header,
    '18-Mei-2026;19-Mei-2026;0070;KAIN UJI;0;24.827,50;837.439,00',
    '27-Agt-2026;28-Agt-2026;0060;MESIN UJI;9.874,75;0;827.564,25',
    '01-OKT-2026;01-OKT-2026;0050;KANCING UJI;0;17.321,00;844.885,25',
    '21-des-2026;21-des-2026;0040;LOGISTIK UJI;4.137,00;0;840.748,25',
  ]);
  checkStatement(file, 'BRI', '000000000000547', 812611.50, 840748.25, [
    ['2026-05-18', 'CREDIT', 24827.50], ['2026-08-27', 'DEBIT', 9874.75], ['2026-10-01', 'CREDIT', 17321], ['2026-12-21', 'DEBIT', 4137],
  ]);
  const invalid = table(header, ...['29-Feb-2025', '12-XYZ-2026', '17-Aug-2026', '16-Oct-2026', '22-Dec-2026'].map(d => `${d};;;CONTOH;0;4243;5912`));
  assert.deepEqual(dates(invalid), ['2026-08-17', '2026-10-16', '2026-12-22']);
  assert.deepEqual(invalid.skipped.map(row => row.line), [2, 3]);
});

test('BRI: tanda GLSIGN yang bertentangan dan nominal ganda tetap dilaporkan per baris', () => {
  const file = table('NOREK|TGL_TRAN|DESK_TRAN|MUTASI_DEBET|MUTASI_KREDIT|SALDO_AKHIR_MUTASI|GLSIGN',
    '000000000000548|2026-03-22|UJI A|33215.50|.00|45210.75|Cr',
    '000000000000548|2026-03-23|UJI B|.00|41287.50|86498.25|Db',
    '000000000000548|2026-03-24|UJI C|9822.50|12375.00|89050.75|Db',
    '000000000000548|2026-03-25|UJI D|5216.00|.00|83834.75|Db');
  assert.deepEqual(file.rows.map(row => row.description), ['UJI D']);
  assert.deepEqual(file.skipped, [
    { line: 2, reason: 'Arah DB/CR tidak jelas' }, { line: 3, reason: 'Arah DB/CR tidak jelas' }, { line: 4, reason: 'Debet dan Kredit sama-sama terisi' },
  ]);
});

// https://github.com/akhdaniel/retail10/blob/master/BCA.CSV
test('KlikBCA Individu: DD/MM, nominal ribuan berkutip dan sel kosong setelah metadata', () => {
  const file = read([
    'No. Rekening,=,0000000549,,,', 'Nama,=,UJI FIKTIF,,,', 'Mata Uang,=,IDR,,,', ',,,,,', 'Tanggal,Keterangan,Cabang, Jumlah ,, Saldo ',
    `'14/09,CONTOH,'0015,"665,132",CR,"1,012,325"`, `'15/09,UJI,'0028,"92,571",DB,"919,754"`,
    'Saldo Awal,=,"347,193",,,', 'Kredit,=,"665,132",,,', 'Debet,=,"92,571",,,', 'Saldo Akhir,=,"919,754",,,',
  ]);
  checkStatement(file, 'BCA', '0000000549', 347193, 919754, [['2026-09-14', 'CREDIT', 665132], ['2026-09-15', 'DEBIT', 92571]]);
});

// Alias dari https://github.com/ImamWahyudiz/Bank-statement-converter/blob/main/src/js/bri-parser.js
test('BRI: gunakan TGL_EFEKTIF hanya jika tidak ada kolom TGL_TRAN', () => {
  const file = table('NOREK|TGL_EFEKTIF|TRREMK|MUTASI_DEBET|MUTASI_KREDIT|SALDO_AKHIR_MUTASI',
    '000000000000550|2026/7/22|CONTOH A|0.00|92749.50|377440.75',
    '000000000000550|2026/7/23|CONTOH B|5278.25|0.00|372162.50');
  checkStatement(file, 'BRI', '000000000000550', 284691.25, 372162.50, [['2026-07-22', 'CREDIT', 92749.50], ['2026-07-23', 'DEBIT', 5278.25]]);
  assert.equal(file.rows[1].description, 'CONTOH B');
  const invalid = table('TGL_EFEKTIF|TGL_TRAN|REMARK_CUSTOM|MUTASI_DEBET|MUTASI_KREDIT',
    '2026/7/22|2026/7/31|UJI A|0.00|92749.50', '2026/7/22|2026/7/32|UJI B|5278.25|0.00');
  assert.deepEqual(dates(invalid), ['2026-07-31']);
  assert.deepEqual(invalid.skipped, [{ line: 3, reason: 'Tanggal tidak terbaca: 2026/7/32' }]);
});

test('nama pemilik dan keterangan transaksi bukan nama bank atau label ringkasan', () => {
  const file = read([
    "Account No.,=,'0000000551", 'Name,=,BRI CONTOH', 'Currency,=,IDR', '', 'Date,Description,Branch,Amount,,Balance',
    "'21/01/2026,ENDING BALANCE LOT 7,'0205,8173.50,CR,115428.50",
    "'22/01/2026,SALDO AWAL, 345,'0205,6532.25,DB,108896.25",
  ]);
  assert.equal(file.bank, 'BCA');
  assert.deepEqual(file.rows.map(row => row.description), ['ENDING BALANCE LOT 7', 'SALDO AWAL, 345']);
  assert.deepEqual(file.skipped, []);
});

test('KlikBCA: baris yang bertanggal bukan kepala atau ringkasan meski keterangannya mirip', () => {
  const file = bca(null,
    "'14/09,LOT,Tanggal,Keterangan,Cabang,Jumlah,'0444,6381.50,CR,7253.75",
    "'15/09,SALDO AKHIR,'0256,3821.25,DB,3432.50");
  assert.deepEqual(file.rows.map(row => row.description), ['LOT,Tanggal,Keterangan,Cabang,Jumlah', 'SALDO AKHIR']);
  assert.deepEqual(file.skipped, []);
});

test('dua penanda arah yang bertentangan tidak boleh memilih salah satunya', () => {
  const mixed = table('Tanggal,Keterangan,Jumlah,,DB/CR,Saldo', '22/07/2026,UJI,4321.00,CR,DB,12392.00');
  const split = table('Tanggal,Keterangan,Debit,Kredit,DB/CR,Saldo', '22/07/2026,UJI,4321.00,0,CR,12392.00');
  for (const file of [mixed, split]) {
    assert.deepEqual(file.rows, []);
    assert.deepEqual(file.skipped, [{ line: 2, reason: 'Arah DB/CR tidak jelas' }]);
  }
});

// https://github.com/itsmaul/Selena-App/tree/main/ML/data — penanda hari tanpa transaksi.
test('BRI: abaikan penanda tanpa transaksi hanya bila kedua nominal nol dan saldo tetap', () => {
  const file = table(briHeader,
    '"1","000000000000552","2026-08-19 00:00:00","2026-08-19 00:00:00","","","Transaksi tidak ditemukan","65321.75",".00",".00","65321.75","","","","","","","",""',
    '"2","000000000000552","2026-08-20 00:00:00","2026-08-20 00:00:00","","","Transaksi tidak ditemukan","65321.75",".00",".00","99685.50","","","","","","","",""',
    '"3","000000000000552","2026-08-21 11:30:55","2026-08-21 11:30:55","113055","1241","Transaksi tidak ditemukan","99685.50",".00","5132.25","104817.75","Cr","72","7","2811","","","",""');
  assert.deepEqual(file.rows.map(row => row.amount), [5132.25]);
  assert.deepEqual(file.skipped, [{ line: 3, reason: 'Nominal kosong' }]);
});

test('KlikBCA: angka di akhir keterangan bukan cabang bila cabang ditandai tanda petik', () => {
  const file = bca(null, "'16/07/2026,PESANAN, 2026,'0741,8423.50,CR,123217.25");
  assert.deepEqual(file.rows.map(row => [row.description, row.branch, row.amount]), [['PESANAN, 2026', '0741', 8423.50]]);
  // Cabang hilang, lalu nominal hilang: 2026 bukan cabang dan 8741 bukan nominal.
  assert.deepEqual(bca(null, "'16/07/2026,PESANAN, 2026,8423.50,CR,123217.25", "'17/07/2026,UJI,'0741,1000.00,CR,124217.25").skipped, [{ line: 6, reason: 'Jumlah kolom tidak sesuai' }]);
  assert.deepEqual(bca(null, "'16/07/2026,PESANAN, 2026,'8741,CR,123217.25").rows, []);
});

test('BRI: pasangan TGL_TRAN dan DESK_TRAN juga khas bila Debet dan Kredit tidak berawalan MUTASI', () => {
  const file = table('NOREK;TGL_TRAN;DESK_TRAN;Debet;Kredit;Saldo',
    '000000000000553;25-10-2026;SALDO AKHIR;0;92749.50;377440.75', '000000000000553;26-10-2026;UJI B;5278.25;0;372162.50');
  checkStatement(file, 'BRI', '000000000000553', 284691.25, 372162.50, [['2026-10-25', 'CREDIT', 92749.50], ['2026-10-26', 'DEBIT', 5278.25]]);
  assert.equal(table('Tanggal;Uraian;Mutasi Debet;Mutasi Kredit;Saldo', '25-10-2026;UJI C;0;92749.50;377440.75').bank, null);
});

const reasons = (file: ReturnType<typeof read>) => file.skipped.map(row => row.reason);
const klik = 'Tanggal,Keterangan,Cabang,Jumlah,,Saldo';
const briOpening = 'NOREK,TGL_TRAN,DESK_TRAN,SALDO_AWAL_MUTASI,MUTASI_DEBET,MUTASI_KREDIT,SALDO_AKHIR_MUTASI,REMARK_CUSTOM';
const briPlain = briOpening.replace(',SALDO_AWAL_MUTASI', '');

// Aturan saldo ini cocok untuk semua 612 baris https://github.com/itsmaul/Selena-App/tree/main/ML/data
test('BRI: saldo awal, nominal, dan saldo akhir satu baris harus cocok sampai sen', () => {
  const row = (rest: string) => `000000000000554,2026-12-05,${rest}`;
  const file = table(briOpening, row('SETOR UJI,0.10,.00,0.20,0.30,'), row('TARIK UJI,-50.00,25.50,.00,-75.50,'),
    row('KOMA RIBUAN,1000.00,.00,1,500.00,2500.00,'), row('TRSF,KAIN,25000.00,0,3500.00,28500.00,'), row('TRSF,REF,0,3500.00,0,-3500.00,'),
    row('SELISIH SATU SEN,1000.00,.00,250.00,1250.01,'), row('SALDO AWAL KOSONG,,.00,250.00,1250.00,'));
  assert.deepEqual(file.rows.map(({ direction, amount, balance }) => [direction, amount, balance]), [['CREDIT', 0.2, 0.3], ['DEBIT', 25.5, -75.5]]);
  assert.deepEqual(file.skipped, [4, 5, 6, 7, 8].map(line => ({ line, reason: 'Saldo awal, nominal, dan saldo akhir tidak cocok' })));
});

test('jumlah sel harus sama dengan kepala; sel kosong berlebih hanya bila semua baris memilikinya', () => {
  const wrong = 'Jumlah kolom tidak sesuai';
  const full = (day: number, end = '') => `000000000000555,2026-12-0${day},UJI,1000.00,.00,1500.00,2500.00,${end}`;
  assert.deepEqual(reasons(table(briOpening, full(5, ','), full(6))), [wrong]);
  // Baris pertama kehilangan sel, dan arah baris ketiga akan terbalik bila sel kosongnya diabaikan.
  const plain = table(briPlain, '000000000000555,2026-12-05,UJI,.00,1500.00,2500.00', '000000000000555,2026-12-06,UJI,700.00,.00,1800.00,', '000000000000555,2026-12-07,TRSF,,3500.00,0,12000.00,');
  assert.deepEqual([plain.rows.map(row => row.amount), plain.skipped], [[700], [{ line: 2, reason: wrong }, { line: 4, reason: wrong }]]);

  const umum = 'Tanggal,Keterangan,Debet,Kredit,Saldo';
  for (const habit of [
    table(briOpening, full(5, ','), full(6, ',')),
    table(klik, "'05/12/2026,A,'0000,9000.00,CR,10000.00,", "'06/12/2026,B,'0000,1000.00,DB,9000.00,"),
    table('"Tanggal Transaksi","Keterangan","Cabang","Jumlah","Saldo"', '"05/12/2026","A","0000","9,000.00 CR","10,000.00",', '"06/12/2026","B","0000","1,000.00 DB","9,000.00",'),
    table(umum, '05/12/2026,A,0,9000,10000,', '06/12/2026,B,1000,0,9000,'),
  ]) assert.deepEqual([habit.rows.length, habit.skipped], [2, []]);
  // Semua baris bergeser sama rata, jadi hanya saldo yang bisa membuktikannya.
  for (const shifted of [
    table(umum, '05/12/2026,A,,1,500.00,', '06/12/2026,B,,2,700.00,'), table(umum, '05/12/2026,A,,1,500.00,'),
    table(briPlain, '000000000000555,2026-12-05,A,.00,1,500.00,9500.00,', '000000000000555,2026-12-06,B,.00,1,501.00,11001.00,'),
  ]) assert.deepEqual([shifted.rows, new Set(reasons(shifted))], [[], new Set([wrong])]);
  // Excel menambah sel kosong pada kepala juga; keterangan TRSF, tanpa kutip akan membalik arah baris kedua.
  const excel = table(`${umum},,`, '05/12/2026,A,1000,0,9000,,', '06/12/2026,TRSF,,1000,0,8000,');
  assert.deepEqual([excel.rows.length, excel.skipped], [1, [{ line: 3, reason: wrong }]]);
  assert.equal(table('Tanggal Transaksi,Keterangan,Cabang,Jumlah,Saldo,,', '05/12/2026,A,0000,"1,000.00 DB","9,000.00",,').bank, 'BCA');
});

test('tanggal di luar Periode dilewati hanya bila hari dan bulannya mungkin tertukar', () => {
  const row = (day: string) => `'${day},CONTOH,'0000,1000.00,DB,0.00`;
  const file = bca('01/01/2025 - 31/01/2025', row('09/01/2025'), row('01/11/2025'), row('01/11'), row('05/03/2025'), row('13/02/2025'));
  assert.deepEqual(dates(file), ['2025-01-09', '2025-03-05', '2025-02-13']);
  assert.deepEqual(file.skipped, [{ line: 8, reason: 'Hari dan bulan mungkin tertukar: 01/11/2025' }, { line: 9, reason: 'Hari dan bulan mungkin tertukar: 01/11' }]);
  // Nama bulan tidak bisa tertukar.
  assert.deepEqual(dates(read(['Periode : 01/01/2025 - 31/01/2025', 'Tanggal,Keterangan,Debet,Kredit,Saldo', '01-Nov-2025,CONTOH,1000,0,0'])), ['2025-11-01']);
});

test('Periode yang ada tetapi tidak terbaca membuat tanggal tanpa tahun dilewati, bukan ditebak', () => {
  for (const periode of ['2025-12-01 - 2025-12-31', '2025-12-01/2025-12-31', '12/01/2025 - 12/31/2025', 'tidak ada']) {
    const file = bca(periode, "'05/12,CONTOH,'0000,1000.00,DB,0.00", "'06/12/2025,CONTOH,'0000,1000.00,DB,0.00");
    assert.deepEqual([dates(file), file.skipped], [['2025-12-06'], [{ line: 7, reason: 'Tahun tidak pasti, Periode tidak terbaca: 05/12' }]], periode);
  }
  // Tahun yang paling dekat dengan Periode, juga bila awal Periode tidak bertahun.
  assert.deepEqual(dates(bca('01/01/2026 - 31/01/2026', "'31/12,CONTOH,'0000,1000.00,DB,0.00")), ['2025-12-31']);
  assert.deepEqual(dates(bca('20/12 - 14/01/2026', "'25/12,CONTOH,'0000,1000.00,DB,0.00", "'05/01,CONTOH,'0000,1000.00,DB,0.00")), ['2025-12-25', '2026-01-05']);
});

test('tanpa Periode, hari dan bulan yang tertukar terlihat dari tanggal lain di tabel', () => {
  const days = (...list: string[]) => table(klik, ...list.map(day => `'${day},CONTOH,'0000,1000.00,DB,0.00`));
  const lines = (...list: string[]) => days(...list).skipped.map(row => row.line);
  // Satu tanggal seperti 12/25 membuktikan berkasnya bulan/hari, misalnya disimpan ulang dari Excel.
  assert.deepEqual(lines('12/05/2026', '12/07/2026', '12/25/2026'), [2, 3, 4]);
  assert.deepEqual(lines('05/12/2026', '07/12/2026', '25/12/2026', '12/28/2026'), [5], 'ada bukti hari/bulan, jadi hanya satu baris yang rusak');
  assert.deepEqual(lines('03/11/2026', '11/04/2026', '09/11/2026'), [3], 'di luar tanggal tetangganya');
  assert.deepEqual(lines('11/03/2026', '04/11/2026', '09/11/2026'), [2], 'baris pertama');
  assert.deepEqual(lines('03/12/2026', '04/12/2026', '12/05/2026'), [4], 'baris terakhir');
  assert.deepEqual(lines('06/05/2026', '05/06/2026', '07/07/2026', '09/11/2026'), [], 'jarang bertransaksi, tetapi tetap berurutan');
  assert.deepEqual(lines('26/02/2026', '28/02/2026', '02/01/2026', '05/01/2026'), [], 'dua bulan yang digabung terbalik');
  const effective = table(briHeader, briFull(1, '2026-07-02', 'UJI', ['1000.00', '.00', '500.00', '1500.00'], '').join(',').replace('2026-07-02 09', '2026-02-07 09'));
  assert.deepEqual([effective.rows.length, effective.skipped.length], [0, 1], 'jauh dari TGL_EFEKTIF');
  // Excel bisa menulis TGL_EFEKTIF sebagai bulan/hari, jadi bentuk itu bukan bukti.
  assert.deepEqual(dates(table(briHeader, briFull(1, '2026-07-02', 'UJI', ['1000.00', '.00', '500.00', '1500.00'], '').join(',').replace('2026-07-02 00:00:00', '7/2/2026 0:00'))), ['2026-07-02']);
  // 11/12 baru terjadi sesudah hari ini, jadi berkasnya bulan/hari dan 11/05 ikut diragukan.
  assert.deepEqual(read([klik, "'11/05/2026,UJI,'0000,1000.00,DB,0.00", "'11/12/2026,UJI,'0000,1000.00,DB,0.00"], { today: '2026-11-15' }).skipped.map(row => row.line), [2, 3]);
});

test('nomor rekening yang kehilangan angka dikosongkan, tidak pernah dipotong', () => {
  const rekening = (...numbers: string[]) => table(briOpening, ...numbers.map(number => `${number},2026-12-05,UJI,1000.00,.00,1500.00,2500.00,`));
  for (const number of ['00000000XXXX554', '00000000X554', '0000 0000 XXXX 554', '0000000....554', '***********0554', '1.234E+12', '000000000000554.00', '10000000000554']) {
    const file = rekening(number, number);
    assert.deepEqual([file.accountNo, file.rows.length], ['', 2], number);
  }
  for (const pair of [['00000000XXXX554', '00000000XXXX555'], ['000000000000554', '1.234E+12'], ['000000000000554', '000000000000555']]) {
    assert.throws(() => rekening(...pair), { message: 'Berkas berisi lebih dari satu rekening.' });
  }
  for (const line of ['No. Rekening : 0000000554 (IDR)', '"No. Rekening : 0000000554, TOKO CONTOH"', 'No. Rekening Tahapan Xpresi : 0000 0005 54']) {
    assert.equal(read([line, klik, "'05/12/2026,UJI,'0000,1000.00,DB,0.00"]).accountNo, '0000000554', line);
  }
});

test('rekening selain Rupiah ditolak', () => {
  const row = "'05/12/2026,UJI,'0000,1000.00,DB,0.00";
  for (const line of ['Mata Uang,=,IDR', 'Mata Uang : Rupiah', '"Kode Mata Uang : Rp"', 'Currency : Indonesian Rupiah', 'Currency,=,']) assert.equal(read([line, klik, row]).rows.length, 1, line);
  for (const file of [
    ['Currency,=,USD', klik, row], ['"Kode Mata Uang : USD"', klik, row], [klik, row, 'Mata Uang,=,USD', klik, row],
    ['Tanggal,Keterangan,Debet (USD),Kredit (USD),Saldo (USD)', '05/12/2026,UJI,1000,0,0'], ['Tanggal,Keterangan,Mata Uang,Debet,Kredit,Saldo', '05/12/2026,UJI,USD,1000,0,0'],
  ]) assert.throws(() => read(file), { message: 'Rekening ini memakai USD. Hanya mutasi Rupiah yang bisa diimpor.' });
});

test('satu berkas hanya untuk satu bank', () => {
  const umum = 'Tanggal,Keterangan,Debet,Kredit,Saldo', satu = '05/12/2026,UJI,1000,0,9000', dua = '06/12/2026,UJI,0,500,9500';
  const klikRow = "'05/12/2026,UJI,'0000,1000.00,DB,0.00", briRow = '000000000000556,2026-12-05,UJI,1000.00,.00,1500.00,2500.00,';
  for (const file of [
    [klik, klikRow, briOpening, briRow], [briOpening, briRow, klik, klikRow], [briOpening.replaceAll(',', ';'), briRow.replaceAll(',', ';'), klik, klikRow],
    [klik, klikRow, 'Bank BRI', umum, satu], ['Bank BRI', umum, satu, 'Bank BCA', umum, dua], [klik, klikRow, umum, satu],
  ]) assert.throws(() => read(file), { message: 'Berkas berisi lebih dari satu bank.' });
  assert.throws(() => read([umum, satu, umum.replaceAll(',', ';'), dua.replaceAll(',', ';')]), { message: 'Berkas berisi dua tabel dengan pemisah kolom berbeda.' });
  assert.throws(() => read([umum, satu, 'Tanggal,Uraian,Masuk,Keluar,Sisa', dua]), { message: 'Berkas berisi tabel lain yang tidak dikenali.' });
  // Kepala yang tercetak lagi di halaman berikutnya tetap tabel yang sama.
  const pages = read(['Bank BRI', umum, satu, umum, dua]);
  assert.deepEqual([pages.bank, pages.rows.length, pages.skipped], ['BRI', 2, []]);
});

test('keterangan kosong diberi nama supaya server tidak menolak seluruh berkas', () => {
  for (const file of [table(klik, "'05/12/2026, ,'0000,1000.00,DB,0.00"), table(briOpening, '000000000000557,2026-12-05,,1000.00,.00,1500.00,2500.00,')]) {
    assert.deepEqual([file.rows.map(row => row.description), file.skipped], [['Tanpa keterangan'], []]);
  }
});

test('mutasi yang kehilangan tanggal dilaporkan, bukan dianggap ringkasan atau kepala', () => {
  const file = table(klik, "KREDIT,'0000,1000.00,CR,5000.00", ",TOTAL BELANJA,'0000,1000.00,DB,4000.00", "LOT,Tanggal,Keterangan,Cabang,Jumlah,'0000,1000.00,DB,3000.00",
    "'05/12/2026,UJI,'0000,1000.00,DB,2000.00", 'Kredit,=,1000.00', 'Total : 3');
  assert.deepEqual([file.rows.length, file.skipped.map(row => row.line)], [1, [2, 3, 4]]);
});

test('kutip rusak sebelum kepala tidak menelan tabel, dan berkas terlalu besar cepat ditolak', () => {
  const row = "'05/12/2026,UJI,'0000,1000.00,DB,0.00";
  assert.deepEqual(read(['"Nama : TOKO CONTOH', klik, row, '"Saldo Akhir : 0.00"']).skipped, [{ line: 1, reason: 'Tanda kutip tidak ditutup' }]);
  assert.deepEqual(read(['"Alamat : JALAN CONTOH', 'KOTA CONTOH"', klik, row]).skipped, []);
  assert.throws(() => read([klik, ...Array(10_001).fill(row.replace('1000.00', 'rusak'))]), { message: /^Maksimal 5\.000 mutasi/ });
});

// Uji tahan rusak: tiap berkas sah dirusak satu per satu. Hasilnya harus sama dengan aslinya atau masuk skipped.
type Sheet = { before: string[]; rows: string[][]; after: string[]; text: number; dates: number[] };
const quoted = (...cells: string[]) => cells.map(cell => `"${cell}"`);
const briFull = (id: number, day: string, text: string, amounts: string[], remark: string) => quoted(`${id}`, '000000000000560', `${day} 09:15:2${id}`, `${day} 00:00:00`, `09152${id}`,
  `410${id}`, text, ...amounts, amounts[1] === '.00' ? 'Cr' : 'Db', '88', '5', `32${id}1`, text, '', '', remark);
const sheets: Record<string, Sheet> = {
  'KlikBCA Individu Indonesia': {
    before: ["No. Rekening,=,'0000000560", 'Nama,=,TOKO FIKTIF', 'Mata Uang,=,IDR', '', klik], text: 1, dates: [0],
    rows: [["'01/12/2026", 'SETOR UJI', "'0145", '33291.50', 'CR', '7526412.25'], ["'03/12/2026", 'BAYAR KAIN, MERAH', "'8410", '981241.50', 'DB', '6545170.75'],
      ["'07/12/2026", 'KREDIT', "'8123", '9200.00', 'CR', '6554370.75'], ["'PEND", 'BIAYA UJI', "'5460", '250.00', 'DB', '6554120.75'], ["'18/12/2026", 'TOTAL, LOT 7', "'0000", '642.00', 'CR', '6554762.75']],
    after: ['Saldo Awal,=,7493120.75', 'Kredit,=,43133.50', 'Debet,=,981491.50', 'Saldo Akhir,=,6554762.75'],
  },
  'KlikBCA Individu Inggris': {
    before: ["Account No.,=,'0000000561", 'Name,=,TOKO FIKTIF', 'Currency,=,IDR', '', 'Date,Description,Branch,Amount,,Balance'], text: 1, dates: [0],
    rows: [["'02/11", 'TRSF UJI', "'0451", '"418,251"', 'CR', '"2,849,435"'], ["'05/11", 'CREDIT', "'7310", '"1,200"', 'CR', '"2,850,635"'], ["'19/11", 'KARTU UJI, B', "'0998", '815', 'DB', '"2,849,820"']],
    after: ['Starting Balance,=,"2,431,184"', 'Credit,=,"419,451"', 'Debet,=,815', 'Ending Balance,=,"2,849,820"'],
  },
  'KlikBCA Bisnis': {
    before: ['"No. rekening : 0000000562"', '"Nama : USAHA FIKTIF"', '"Periode : 01/09/2025 - 30/09/2025"', '"Kode Mata Uang : Rp"', '"Tanggal Transaksi","Keterangan","Cabang","Jumlah","Saldo"'], text: 1, dates: [0],
    rows: [quoted('02/09/2025', 'PELUNASAN, CONTOH', '0114', '1,273,489.25 CR', '7,145,879.25'), quoted('05/09/2025', 'PIPA 5"" UJI', '8225', '512,680.00 DB', '6,633,199.25'),
      quoted('PEND', 'LOT 7', '7225', '250.00 DB', '6,632,949.25')],
    after: ['"Saldo Awal : 5,872,390.00"', '"Mutasi Debet : 512,930.00","2"', '"Mutasi Kredit : 1,273,489.25","1"', '"Saldo Akhir : 6,632,949.25"'],
  },
  'BRI lengkap': {
    before: [briHeader], text: 6, dates: [2, 3], after: [],
    rows: [briFull(1, '2026-07-02', 'SETOR UJI', ['928371.25', '.00', '218641.50', '1147012.75'], 'Setor, kios'), briFull(2, '2026-07-05', 'BIAYA UJI', ['1147012.75', '3108.25', '.00', '1143904.50'], ''),
      briFull(3, '2026-07-09', 'BELI, KAIN', ['1143904.50', '1000.00', '.00', '1142904.50'], 'Beli kain'), briFull(4, '2026-07-21', 'MASUK', ['1142904.50', '.00', '640.00', '1143544.50'], '')],
  },
  'BRI tanpa saldo awal': {
    before: [briPlain], text: 2, dates: [1], after: [],
    rows: [['000000000000563', '2026-07-02', 'SETOR UJI', '.00', '"1,500.00"', '"2,500.00"', ''], ['000000000000563', '2026-07-05', 'KAIN', '700.00', '.00', '"1,800.00"', 'Kain'],
      ['000000000000563', '2026-07-09', 'BENANG', '.00', '900.00', '"2,700.00"', ''], ['000000000000563', '2026-07-16', 'KANCING', '300.00', '0', '"2,400.00"', '']],
  },
};
const swapDay = (cell: string) => cell.replace(/(\d{4}-)(\d\d)-(\d\d)/, '$1$3-$2').replace(/(\d\d)\/(\d\d)/, '$2/$1');
const only = (cells: string[], at: number, change: (cell: string) => string[]) => cells.flatMap((cell, index) => (index === at ? change(cell) : [cell]));
const damages: Record<string, (cells: string[], sheet: Sheet) => string[][]> = {
  'tanda kutip hilang': cells => {
    const line = cells.join('\0');
    return [line.replaceAll('"', '').split('\0'), ...cells.map((_, at) => only(cells, at, cell => [cell.replace(/^"|"$/g, '')])),
      ...[...line].flatMap((char, at) => (char === '"' ? [(line.slice(0, at) + line.slice(at + 1)).split('\0')] : []))];
  },
  'koma di keterangan': (cells, { text }) => [1, 4, cells[text].length - 1].map(at => only(cells, text, cell => [`${cell.slice(0, at)},${cell.slice(at)}`])),
  'satu sel hilang': cells => cells.map((_, at) => only(cells, at, () => [])),
  'satu sel ganda': cells => cells.map((_, at) => only(cells, at, cell => [cell, cell])),
  'hari dan bulan tertukar': (cells, { dates: at }) => [cells.map((cell, index) => (index === at[0] ? swapDay(cell) : cell)), cells.map((cell, index) => (at.includes(index) ? swapDay(cell) : cell))],
};
for (const [name, sheet] of Object.entries(sheets)) {
  const open = (rows: string[][]) => read([...sheet.before, ...rows.map(cells => cells.join(',')), ...sheet.after]);
  // Koma yang disisipkan memang menjadi bagian keterangan, jadi koma tidak ikut dibandingkan.
  const plain = (row: unknown) => JSON.stringify(row).replaceAll(',', '');
  test(`tahan rusak: ${name}`, () => {
    const good = open(sheet.rows);
    assert.deepEqual([good.rows.length, good.skipped], [sheet.rows.length, []]);
    const check = (rows: string[][], what: string) => {
      const file = open(rows), lost = new Set(file.skipped.map(row => row.line - sheet.before.length - 1));
      assert.deepEqual(file.rows.map(plain), good.rows.filter((_, index) => !lost.has(index)).map(plain), what);
      if (file.rows.length) assert.equal(file.accountNo, good.accountNo, what);
    };
    for (const [damage, change] of Object.entries(damages)) {
      const variants = sheet.rows.map(cells => change(cells, sheet));
      variants.forEach((list, row) => list.forEach(broken => check(sheet.rows.map((cells, index) => (index === row ? broken : cells)), `${damage}, baris ${row + 1}: ${broken.join(',')}`)));
      variants[0].forEach((_, at) => check(variants.map((list, row) => list[at] ?? sheet.rows[row]), `${damage}, semua baris`));
    }
  });
}
