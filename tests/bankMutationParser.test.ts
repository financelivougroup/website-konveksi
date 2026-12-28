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
